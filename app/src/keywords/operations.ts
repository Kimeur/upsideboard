import { HttpError } from "wasp/server";
import { trackRankings as rankJob, type TrackRankings } from "wasp/server/jobs";
import type { ExploreKeyword, GetRankings, LookupKeyword } from "wasp/server/operations";
import { clientFor, PROVIDER_ASC } from "../connectors/ascService";
import * as lookupModule from "./lookup";
import * as ranksModule from "./ranks";

// The ported modules are untyped JavaScript (// @ts-nocheck): TypeScript would type their parameters from the defaults.
const { Busy, competition, EXPLORE_COUNTRIES, explore, hints, noteTop, topHistory } = lookupModule as any;

// A page lookup waits at most 15 s for its turn in the shared iTunes queue, and an account has at most 4 lookups
// waiting at once, so one account cannot hold up everyone else (or the daily job) with a long line.
const MAX_WAIT_MS = 15_000;
const inFlight = new Map<string, number>();
async function queued<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const n = inFlight.get(userId) ?? 0;
  if (n >= 4) throw new HttpError(429, "rate");
  inFlight.set(userId, n + 1);
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Busy) throw new HttpError(503, "busy");
    throw e;
  } finally {
    const left = (inFlight.get(userId) ?? 1) - 1;
    if (left > 0) inFlight.set(userId, left);
    else inFlight.delete(userId);
  }
}
const { ranksView, runRanks } = ranksModule as any;

// The rank record of a connection and the first tens of the terms looked up by hand live in RawReport,
// kind "ranks", so they go with the connection.
const KIND = "ranks";
const HISTORY = "history";
const EXPLORED = "explored";

function requireUser(context: { user?: { id: string } | null }) {
  if (!context.user) throw new HttpError(401);
  return context.user;
}

// At most 120 lookups a minute per account (one search on the page makes four, cached answers count too):
// enough for a person typing, a ceiling for a script gone wrong.
const calls = new Map<string, number[]>();
function allowed(userId: string): boolean {
  const now = Date.now();
  const list = (calls.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (list.length >= 120) {
    calls.set(userId, list);
    return false;
  }
  list.push(now);
  calls.set(userId, list);
  if (calls.size > 5000) for (const [k, v] of calls) if (!v.some((t) => now - t < 60_000)) calls.delete(k);
  return true;
}

type Ctx = { user?: { id: string } | null; entities: any };

async function connectionsOf(context: Ctx) {
  const user = requireUser(context);
  return context.entities.StoreConnection.findMany({
    where: { userId: user.id, provider: PROVIDER_ASC },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  }) as Promise<{ id: string }[]>;
}
async function readJson(context: Ctx, connectionId: string, key: string): Promise<any> {
  const r = await context.entities.RawReport.findUnique({
    where: { connectionId_kind_key: { connectionId, kind: KIND, key } },
    select: { text: true },
  });
  if (!r) return null;
  try {
    return JSON.parse(r.text);
  } catch {
    return null;
  }
}

// The account's own App Store ids (to mark its apps in the results), from the facts of its connections.
// Kept 5 minutes per account: the facts are large and change every few hours.
const ownIds = new Map<string, { at: number; ids: string[] }>();
async function ourApps(context: Ctx): Promise<string[]> {
  const user = requireUser(context);
  const hit = ownIds.get(user.id);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.ids;
  const rows = await context.entities.ConnectionFacts.findMany({
    where: { connection: { userId: user.id } },
    select: { data: true },
  });
  const ids = [...new Set(rows.flatMap((r: any) => (Array.isArray(r.data?.apps) ? r.data.apps.map((a: any) => String(a.id)) : [])))] as string[];
  ownIds.set(user.id, { at: Date.now(), ids });
  if (ownIds.size > 5000) ownIds.clear();
  return ids;
}

// The dashboard's tracked positions (stats' ranks.json), merged over the account's connections. null: nothing measured yet.
export const getRankings: GetRankings<void, any> = async (_args, context) => {
  let out: any = null;
  for (const c of await connectionsOf(context)) {
    const view = ranksView(await readJson(context, c.id, HISTORY));
    if (!view) continue;
    if (!out) out = view;
    else {
      out.rows.push(...view.rows);
      Object.assign(out.listings, view.listings);
      if ((view.lastDay ?? "") > (out.lastDay ?? "")) out.lastDay = view.lastDay;
    }
  }
  return out;
};

const term = (q: unknown) => String(q ?? "").trim().toLowerCase().replace(/\s+/g, " ");

// Leaves today's first ten of a looked-up term in the account's first connection (the term history reads them back).
async function remember(context: Ctx, t: string, country: string, top: any[]) {
  const first = (await connectionsOf(context))[0];
  if (!first) return;
  try {
    const store = noteTop(await readJson(context, first.id, EXPLORED), t, country, top);
    const text = JSON.stringify(store);
    await context.entities.RawReport.upsert({
      where: { connectionId_kind_key: { connectionId: first.id, kind: KIND, key: EXPLORED } },
      create: { connectionId: first.id, kind: KIND, key: EXPLORED, text },
      update: { text, fetchedAt: new Date() },
    });
  } catch (e) {
    console.error(`keywords: explored tops: ${e instanceof Error ? e.message : String(e)}`);
  }
}

type LookupArgs = { what?: string; q?: string; country?: string; app?: string };

// The live lookups behind the Keywords view's search bar (stats' /api/kw/<what>).
// Popularity, related searches and Apple's ideas need Apple Ads, which is not connected yet: they say so.
export const lookupKeyword: LookupKeyword<LookupArgs, any> = async (args, context) => {
  requireUser(context);
  const what = String(args?.what ?? "");
  const t = term(args?.q);
  const country = String(args?.country ?? "US").toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new HttpError(400, "country");
  if (what !== "ideas" && (t.length < 2 || t.length > 60)) throw new HttpError(400, "term");
  if (["related", "popular", "ideas"].includes(what)) return { unavailable: "ads" };
  if (what === "history") {
    let tracked: any = null;
    for (const c of await connectionsOf(context)) {
      const h = await readJson(context, c.id, HISTORY);
      if (h?.tops) tracked = { tops: { ...tracked?.tops, ...h.tops }, names: { ...tracked?.names, ...h.topNames } };
    }
    const first = (await connectionsOf(context))[0];
    return topHistory(t, country, tracked, first ? await readJson(context, first.id, EXPLORED) : null);
  }
  if (!allowed(context.user!.id)) throw new HttpError(429, "rate");
  try {
    if (what === "hints") return await hints(t, country);
    if (what === "competition") {
      const ids = await ourApps(context);
      const r: any = await queued(context.user!.id, () => competition(t, country, ids, { maxWait: MAX_WAIT_MS }));
      await remember(context, t, country, r.top);
      return r;
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error(`keywords: ${what}: ${e instanceof Error ? e.message : String(e)}`);
    throw new HttpError(502, "apple");
  }
  throw new HttpError(404, "unknown");
};

// The Explorer view (stats' /api/explore): one term in one storefront, no app chosen.
export const exploreKeyword: ExploreKeyword<{ q?: string; country?: string }, any> = async (args, context) => {
  requireUser(context);
  const t = term(args?.q);
  const country = String(args?.country ?? "US").toUpperCase();
  if (!EXPLORE_COUNTRIES.includes(country)) throw new HttpError(400, "country");
  if (t.length < 2 || t.length > 60) throw new HttpError(400, "term");
  if (!allowed(context.user!.id)) throw new HttpError(429, "rate");
  const ids = await ourApps(context);
  const r: any = await queued(context.user!.id, () => explore(t, country, { ourIds: ids, maxWait: MAX_WAIT_MS }));
  if (r.competitionRaw) {
    await remember(context, t, country, r.competitionRaw.top);
    delete r.competitionRaw;
  }
  return r;
};

type JobArgs = { connectionId?: string };

// Every hour: one job per connection. A connection already measured today ends at once; one cut short (a deploy,
// iTunes saying "slow down") goes on where it stopped.
export const trackRankings: TrackRankings<JobArgs, void> = async (args, context) => {
  const { StoreConnection, RawReport } = context.entities;
  if (!args?.connectionId) {
    const all = await StoreConnection.findMany({ where: { provider: PROVIDER_ASC, status: { not: "broken" } }, select: { id: true } });
    for (const c of all) await rankJob.submit({ connectionId: c.id });
    return;
  }
  const c = await StoreConnection.findFirst({ where: { id: args.connectionId, provider: PROVIDER_ASC } });
  if (!c) return;
  const where = { connectionId_kind_key: { connectionId: c.id, kind: KIND, key: HISTORY } };
  const row = await RawReport.findUnique({ where, select: { text: true } });
  let history: any = null;
  try {
    history = row ? JSON.parse(row.text) : null;
  } catch {
    history = null;
  }
  const log = (m: string) => console.log(`ranks ${c.id}: ${m}`);
  const save = async (h: any) => {
    const text = JSON.stringify(h);
    await RawReport.upsert({ where, create: { connectionId: c.id, kind: KIND, key: HISTORY, text }, update: { text, fetchedAt: new Date() } });
  };
  const client = clientFor(c);
  const r = await runRanks({ history, io: { all: (p: string) => client.all(p) }, save, log });
  if (!r.skipped) log(`${r.history.tracked?.length ?? 0} terms, ${r.checked} checked, ${r.errors} errors`);
};
