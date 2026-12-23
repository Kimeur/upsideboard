import { HttpError } from "wasp/server";
import { trackRankings as rankJob, type TrackRankings } from "wasp/server/jobs";
import type { ExploreKeyword, GetKeywordTargets, GetRankings, LookupKeyword } from "wasp/server/operations";
import { clientFor, PROVIDER_ASC } from "../connectors/ascService";
import { adsSecretContext, decrypt, serverKeys } from "../connectors/crypto";
import { AdsClient, type AdsCreds } from "./ads";
import * as lookupModule from "./lookup";
import { pruneItunesSearches } from "./itunesStore";
import * as popularityModule from "./popularity";
import * as ranksModule from "./ranks";

// The ported modules are untyped JavaScript (// @ts-nocheck): TypeScript would type their parameters from the defaults.
const { accountSlots, Busy, competition, EXPLORE_COUNTRIES, explore, Full, hints, itunesStats, noteTop, topHistory } = lookupModule as any;

// A page lookup waits at most 15 s for its turn in the shared iTunes queue, and an account has at most 4 lookups
// waiting at once, so one account cannot hold up everyone else (or the daily job) with a long line.
const MAX_WAIT_MS = 15_000;
// waitMs: an assistant's lookups (the MCP server) may wait for one of the four places; the page's are answered at once.
const slot = accountSlots(4);
async function queued<T>(userId: string, fn: () => Promise<T>, waitMs = 0): Promise<T> {
  try {
    return await slot(userId, fn, waitMs);
  } catch (e) {
    if (e instanceof Full) throw new HttpError(429, "rate");
    if (e instanceof Busy) throw new HttpError(503, "busy");
    throw e;
  }
}
const { fairShare, JOB_BUDGET, namesFromStore, ranksView, runRanks } = ranksModule as any;
const { explorePopularity, ideas, keywordTargets, lastWeek, popular, related, RULES, targetTerms } = popularityModule as any;

// The Apple Ads key of a connection, when it is complete (a key pair made here waits for its ids). null otherwise.
export function adsCredsOf(c: { id: string; userId: string; adsSecret: string | null; adsAccount: string | null }): AdsCreds | null {
  if (!c.adsSecret || !c.adsAccount) return null;
  const keys = serverKeys();
  if (!keys) return null;
  try {
    const creds = JSON.parse(decrypt(c.adsSecret, keys.all, adsSecretContext(c.id, c.userId))) as AdsCreds;
    return creds.clientId && creds.teamId && creds.keyId && creds.accountId ? creds : null;
  } catch {
    return null;
  }
}

// Why a connection's Apple Ads key cannot be used, for the logs (never the key itself).
function adsKeyProblem(c: { id: string; userId: string; adsSecret: string | null; adsAccount: string | null }): string {
  if (!c.adsAccount) return "key pair made, ids not entered yet";
  const keys = serverKeys();
  if (!keys) return "server encryption keys missing";
  let creds: any;
  try {
    creds = JSON.parse(decrypt(c.adsSecret!, keys.all, adsSecretContext(c.id, c.userId)));
  } catch {
    return "key unreadable with the current server keys";
  }
  return creds?.clientId && creds?.teamId && creds?.keyId && creds?.accountId ? "unknown" : "key incomplete (an id is missing)";
}

// The account's Apple Ads: the first connection with a working key.
async function userAds(context: Ctx): Promise<{ ads: AdsClient; account: string } | null> {
  const user = requireUser(context);
  const rows = await context.entities.StoreConnection.findMany({
    where: { userId: user.id, provider: PROVIDER_ASC, adsAccount: { not: null } },
    orderBy: { createdAt: "asc" },
    select: { id: true, userId: true, adsSecret: true, adsAccount: true },
  });
  for (const c of rows) {
    const creds = adsCredsOf(c);
    if (creds) return { ads: new AdsClient(creds), account: String(creds.accountId) };
  }
  return null;
}

// The rank record of a connection and the first tens of the terms looked up by hand live in RawReport,
// kind "ranks", so they go with the connection.
const KIND = "ranks";
const HISTORY = "history";
const EXPLORED = "explored";
// The terms to aim for (Apple Ads popularity + competition), once a day per connection with Apple Ads.
const TARGETS = "targets";
// Last keyword pass per connection in this process: a connection with a list whose passes keep failing is retried
// every 6 hours, not every hour (each pass holds the iTunes queue every account shares).
const targetTries = new Map<string, number>();
// A keyword pass cut into slices: what the earlier slices finished, until the pass is saved as TARGETS.
const TARGETS_PROGRESS = "targets-progress";
// Each job works at most this long, then queues itself again behind the other connections' jobs: one account with
// hundreds of terms no longer holds the iTunes queue for half an hour while the others wait.
const SLICE_MS = 90_000;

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
    select: { id: true, userId: true, status: true, adsSecret: true, adsAccount: true },
  }) as Promise<{ id: string; userId: string; status: string; adsSecret: string | null; adsAccount: string | null }[]>;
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

// A live app of the account, for Apple Ads suggestions: the first one the ranks record knows is on sale.
async function refApp(context: Ctx): Promise<string | null> {
  for (const c of await connectionsOf(context)) {
    const h = await readJson(context, c.id, HISTORY);
    const live = (h?.apps || []).find((x: any) => x.live);
    if (live) return String(live.id);
  }
  return (await ourApps(context))[0] ?? null;
}

// The terms to aim for (stats' keywords.json), merged over the account's connections. null: none computed yet and no
// Apple Ads key; { pending: true, rows: [] }: a connection has a key and its first list is still being computed.
export const getKeywordTargets: GetKeywordTargets<void, any> = async (_args, context) => {
  let out: any = null;
  const conns = await connectionsOf(context);
  for (const c of conns) {
    const kw = await readJson(context, c.id, TARGETS);
    if (!kw?.rows?.length) continue;
    if (!out) out = { ...kw, rows: [...kw.rows] };
    else out.rows.push(...kw.rows);
  }
  // Only a connection the hourly job actually works on (not broken, with a key it can read) can be computing.
  if (!out && conns.some((c) => c.status !== "broken" && adsCredsOf(c))) return { pending: true, rows: [] };
  return out;
};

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
  if (["related", "popular", "ideas"].includes(what)) {
    const a = await userAds(context);
    if (!a) return { unavailable: "ads" };
    const app = String(args?.app ?? "");
    // Suggestions are seen from one of the account's own apps: never another account's.
    if (what !== "popular" && !(await ourApps(context)).includes(app)) throw new HttpError(400, "app");
    if (!allowed(context.user!.id)) throw new HttpError(429, "rate");
    try {
      if (what === "related") return await related(a.ads, a.account, t, country, app);
      if (what === "ideas") return await ideas(a.ads, a.account, country, app);
      return await popular(a.ads, a.account, t, country);
    } catch (e) {
      console.error(`keywords: ${what}: ${e instanceof Error ? e.message : String(e)}`);
      throw new HttpError(502, "apple");
    }
  }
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
export const exploreKeyword: ExploreKeyword<{ q?: string; country?: string }, any> = async (args, context) => exploreTerm(context, args);

// The Explorer's answer for one term and storefront, with the page's limits (120 lookups a minute and 4 at a time per
// account). `keep: false` (the MCP server) leaves the account's record of looked-up terms as it is; `waitMs`: how long
// to wait for a place when four are already running.
export async function exploreTerm(context: Ctx, args: { q?: string; country?: string } | undefined, { keep = true, waitMs = 0 } = {}) {
  requireUser(context);
  const t = term(args?.q);
  const country = String(args?.country ?? "US").toUpperCase();
  if (!EXPLORE_COUNTRIES.includes(country)) throw new HttpError(400, "country");
  if (t.length < 2 || t.length > 60) throw new HttpError(400, "term");
  if (!allowed(context.user!.id)) throw new HttpError(429, "rate");
  const ids = await ourApps(context);
  const a = await userAds(context);
  // Popularity is read as seen from one of the account's live apps (Apple Ads suggestions need an app). Read before
  // the two calls start: an await between them left a refused queued() (429, busy) rejecting with no handler yet,
  // which stopped the whole server.
  const ref = a ? await refApp(context) : null;
  const [r, pop]: any[] = await Promise.all([
    queued(context.user!.id, () => explore(t, country, { ourIds: ids, maxWait: MAX_WAIT_MS }), waitMs),
    a ? explorePopularity(a.ads, a.account, t, country, ref).catch(() => null) : Promise.resolve(null),
  ]);
  if (a) {
    r.popularity = pop ? { value: pop.value, source: pop.source, unavailable: false } : { value: null, source: null, error: true };
    r.related = (pop?.rows || []).filter((x: any) => x.term !== t).slice(0, 15).map((x: any) => ({ term: x.term, popularity: x.popularity }));
  }
  if (r.competitionRaw) {
    if (keep) await remember(context, t, country, r.competitionRaw.top);
    delete r.competitionRaw;
  }
  return r;
}

type JobArgs = { connectionId?: string; slice?: number };

// Every hour: one job per connection. A connection already measured today ends at once; one cut short (a deploy,
// iTunes saying "slow down") goes on where it stopped.
export const trackRankings: TrackRankings<JobArgs, void> = async (args, context) => {
  const { StoreConnection, RawReport } = context.entities;
  if (!args?.connectionId) {
    // Once an hour: how iTunes answers were served in this process, and old shared answers removed.
    const s = itunesStats();
    const pruned = await pruneItunesSearches().catch(() => 0);
    console.log(`itunes last hour: ${s.fetched} fetched from Apple, ${s.shared} from the shared store, ${s.memory} from memory; ${pruned} old answers removed`);
    const all = await StoreConnection.findMany({ where: { provider: PROVIDER_ASC, status: { not: "broken" } }, select: { id: true } });
    // One pass per connection at a time: while one is queued or running, the next hour's submit is folded into it
    // (pg-boss refuses a second job with the same singletonKey), so slow passes never stack up.
    for (const c of all) await rankJob.submit({ connectionId: c.id }, { singletonKey: `ranks:${c.id}` });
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
  const targetsWhere = { connectionId_kind_key: { connectionId: c.id, kind: KIND, key: TARGETS } };
  const readTargets = async () => {
    const t = await RawReport.findUnique({ where: targetsWhere, select: { text: true, fetchedAt: true } });
    try {
      return t ? { kw: JSON.parse(t.text), at: t.fetchedAt as Date } : null;
    } catch {
      return null;
    }
  };
  const deadline = Date.now() + SLICE_MS;
  // The next slice of this connection, behind every job already queued (pg-boss takes the oldest first). The running
  // job still holds its own key (ranks:<id>, or the continuation key of its parity): the next slice takes the other
  // parity, so a continuation can always queue the one after it.
  const slice = (args.slice ?? 0) + 1;
  const again = () => rankJob.submit({ connectionId: c.id, slice }, { singletonKey: `ranks-next:${c.id}:${slice % 2}`, startAfter: 2 });
  const before = await readTargets();
  // The best Target terms of the last keyword pass join the day's ranks list.
  // Each connection's fair share of the daily iTunes budget (the list is built once a day, at the first slice).
  const active = await StoreConnection.count({ where: { provider: PROVIDER_ASC, status: { not: "broken" } } });
  const maxTerms = fairShare(active, Number(process.env.ITUNES_DAILY_BUDGET) || JOB_BUDGET);
  const r = await runRanks({ history, io: { all: (p: string) => client.all(p) }, save, log, extra: () => targetTerms(before?.kw), deadline, background: true, maxTerms });
  if (!r.skipped) log(`${r.history.tracked?.length ?? 0} terms, ${r.checked} checked, ${r.weekly} unranked for a week (checked weekly), ${r.errors} errors${r.stopped ? ", slice over, continues" : ""}`);
  if (r.stopped) {
    await again();
    return;
  }

  // Terms to aim for: once a week (Apple's popularity is weekly), when the connection has Apple Ads.
  const creds = adsCredsOf(c);
  if (!creds) {
    if (c.adsSecret) log(`keyword targets: Apple Ads key not usable (${adsKeyProblem(c)}), skipped`);
    return;
  }
  const progressWhere = { connectionId_kind_key: { connectionId: c.id, kind: KIND, key: TARGETS_PROGRESS } };
  const progressRow = await RawReport.findUnique({ where: progressWhere, select: { text: true, fetchedAt: true } });
  let progress: any = null;
  try {
    // A pass left unfinished for more than a day starts over (its first answers are too old to merge with new ones).
    if (progressRow && Date.now() - progressRow.fetchedAt.getTime() < 24 * 3600e3) progress = JSON.parse(progressRow.text);
  } catch {
    progress = null;
  }
  if (!progress) {
    // Once a week: Apple's Search Term Popularity is weekly, so a list is fresh while it was built on the last full week
    // Apple publishes. A list from a pass with errors, or an empty one (Apple may not have published the new week yet
    // early on Sunday), is not fresh: the next hour tries again; with no terms that pass costs no iTunes call.
    const fresh = before && before.kw?.rules === RULES && !before.kw?.errors && before.kw?.rows?.length > 0 && before.kw?.week?.start === lastWeek().start;
    if (fresh) return;
    if (before?.kw?.rows?.length && Date.now() - (targetTries.get(c.id) ?? 0) < 6 * 3600e3) {
      log("keyword targets: tried less than 6 h ago, last list kept");
      return;
    }
    log(`keyword targets: starting (${before ? "list is stale" : "no list yet"})`);
    targetTries.set(c.id, Date.now());
  }
  let h = r.history;
  // A day whose ranks list was built before this version has no apps yet: read them now.
  if (!h.apps) {
    try {
      const got = await namesFromStore({ all: (p: string) => client.all(p) }, log);
      h = { ...h, apps: got.apps, listings: got.listings };
    } catch (e) {
      log(`keyword targets: apps: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
  }
  const apps = (h.apps || []).filter((a: any) => a.live).map((a: any) => ({ ...a, listing: h.listings?.[a.id] || [] }));
  if (!apps.length) {
    log("keyword targets: no live app, skipped");
    return;
  }
  const t0 = Date.now();
  const kw = await keywordTargets({ ads: new AdsClient(creds), account: String(creds.accountId), apps, log, progress, deadline, background: true });
  if (kw.partial) {
    const text = JSON.stringify(kw.progress);
    await RawReport.upsert({ where: progressWhere, create: { connectionId: c.id, kind: KIND, key: TARGETS_PROGRESS, text }, update: { text, fetchedAt: new Date() } });
    log(`keyword targets: ${kw.progress.done.length} markets done, ${kw.progress.rows.length} rows so far, continues`);
    await again();
    return;
  }
  // The pass is whole: its slices are no longer needed, whatever happens to the list below.
  await RawReport.deleteMany({ where: { connectionId: c.id, kind: KIND, key: TARGETS_PROGRESS } });
  // Any error (Apple Ads or iTunes) keeps the last list: a partial pass is worse than yesterday's whole one.
  if (kw.errors && before?.kw?.rows?.length) {
    log(`keyword targets: ${kw.errors} errors, last list kept`);
    return;
  }
  // The key may have been removed or changed while this ran: its list goes with it.
  const now = await StoreConnection.findUnique({ where: { id: c.id }, select: { adsSecret: true } });
  if (now?.adsSecret !== c.adsSecret) {
    log("keyword targets: Apple Ads key changed during the pass, not saved");
    return;
  }
  const text = JSON.stringify(kw);
  await RawReport.upsert({ where: targetsWhere, create: { connectionId: c.id, kind: KIND, key: TARGETS, text }, update: { text, fetchedAt: new Date() } });
  log(`keyword targets: ${kw.rows.length} rows, ${kw.errors} errors, ${apps.length} apps, last slice ${Math.round((Date.now() - t0) / 1000)} s`);
};
