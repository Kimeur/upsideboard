import { syncAppStoreSales as syncJob, type SyncAppStoreSales } from "wasp/server/jobs";
import { AscError, statusAfterFailure } from "./asc/client";
import { nextAlerts } from "./alerts";
import { notify } from "./notify";
import { config } from "wasp/server";
import { emailSender } from "wasp/server/email";
import { firstSyncMail } from "./firstSyncMail";
import { footerText, layout } from "../auth/email-and-pass/emails";
import { ascHasNew, buildFacts, fetchAscRaw } from "./asc/report";
import { BACKFILL_DAYS, clientFor, PROVIDER_ASC, reportDates } from "./ascService";
import { admobSecretContext, decrypt, playSecretContext, serverKeys } from "./crypto";
import { admobClient, admobFacts, admobFailure } from "./admob";
import { parseServiceAccount, playFacts, playFailure } from "./play";
import { ranksView } from "../keywords/ranks";

// probe: the hourly check between full syncs, which queues a full sync only when Apple has a new day.
type Args = { connectionId?: string; probe?: boolean };

// How many days the dashboard figures cover: a 90-day period can be compared with the 90 days before it.
const FACTS_DAYS = 185;

// The scheduled run (no connectionId, every hour) only queues one job per connection, so a slow or failing account
// never holds up the others. Every 4 hours it is a full sync; the hours between, a connection still missing yesterday
// first asks Apple whether that day is out (ascHasNew), so a new day shows within the hour without rebuilding
// every dashboard every hour. A connection's job downloads what is new since last time (older days are kept in RawReport),
// rebuilds its dashboard figures and the downloads shown on the Connections page.
export const syncAppStoreSales: SyncAppStoreSales<Args, void> = async (args, context) => {
  const { StoreConnection, RawReport, ConnectionFacts, SalesDay, User } = context.entities;

  if (!args?.connectionId) {
    const all = await StoreConnection.findMany({
      where: { provider: PROVIDER_ASC },
      select: { id: true, status: true, lastSyncAt: true },
    });
    const full = new Date().getUTCHours() % 4 === 0;
    // One job per connection at a time (pg-boss singletonKey): two passes reading the same alert state at once would
    // record and email the same alerts twice. A click on "sync" while one runs is folded into it.
    // Between full syncs a healthy connection is only checked. One that worked and whose last sync failed is synced
    // again at once: its figures are behind, and the failure is usually a passing one. A key Apple keeps refusing
    // ("broken") waits for the next full sync.
    for (const c of all) {
      if (full || (c.status === "error" && c.lastSyncAt)) await syncJob.submit({ connectionId: c.id }, { singletonKey: c.id });
      // The check has a key of its own: sharing the sync's key would let a queued check swallow a "Sync now".
      else if (c.status === "ok") await syncJob.submit({ connectionId: c.id, probe: true }, { singletonKey: `${c.id}:probe` });
    }
    return;
  }

  const c = await StoreConnection.findFirst({ where: { id: args.connectionId, provider: PROVIDER_ASC } });
  if (!c) return;
  if (args.probe) {
    if (c.status !== "ok") return;
    // A failed check changes nothing: the connection stays as it is and the next run asks again.
    try {
      const client = clientFor(c);
      const get = async (kind: string, key: string) =>
        (await RawReport.findUnique({ where: { connectionId_kind_key: { connectionId: c.id, kind, key } }, select: { text: true } }))?.text ?? null;
      const io = { gzReport: (p: string) => client.gzReport(p), all: (p: string) => client.all(p), cache: { get } };
      if (await ascHasNew(io, { vendor: c.vendorNumber })) {
        console.log(`sync ${c.id}: Apple has a new day, full sync queued`);
        // Queued as a regular sync, under the sync's key: folded into one already waiting.
        await syncJob.submit({ connectionId: c.id }, { singletonKey: c.id });
      }
    } catch (e) {
      console.log(`sync ${c.id}: check skipped: ${e instanceof Error ? e.message : String(e)}`);
    }
    return;
  }
  try {
    const client = clientFor(c);
    const stored = new Map<string, string>();
    for (const r of await RawReport.findMany({ where: { connectionId: c.id }, select: { kind: true, key: true, text: true } })) {
      stored.set(`${r.kind}|${r.key}`, r.text);
    }
    const io = {
      json: (path: string, method?: string, body?: unknown) => client.json(path, method, body),
      all: (path: string) => client.all(path),
      gzReport: (path: string) => client.gzReport(path),
      download: (url: string) => client.download(url),
      publicJson: async (url: string) => {
        const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`${res.status}`);
        return res.json();
      },
      cache: {
        get: async (kind: string, key: string) => stored.get(`${kind}|${key}`) ?? null,
        put: async (kind: string, key: string, text: string) => {
          stored.set(`${kind}|${key}`, text);
          await RawReport.upsert({
            where: { connectionId_kind_key: { connectionId: c.id, kind, key } },
            create: { connectionId: c.id, kind, key, text },
            update: { text, fetchedAt: new Date() },
          });
        },
      },
      log: (m: string) => console.log(`sync ${c.id}: ${m}`),
    };

    const raw = await fetchAscRaw(io, { vendor: c.vendorNumber, days: FACTS_DAYS, createRequests: true });
    // The facts are a large plain-JSON object built by untyped ported code.
    const facts: any = buildFacts(raw, io.log);
    const prev = await ConnectionFacts.findUnique({
      where: { connectionId: c.id },
      select: { generatedAt: true, data: true, alerts: true, weekly: true, alertState: true },
    });

    // Google Play, when this connection has it: a block of its own (facts.play), the App Store tables stay as they
    // are. A Google failure never fails the sync: it keeps the last good block, marked stale.
    // A Google Play failure doesn't fail the App Store sync, but the Connections page says so (lastError).
    let playProblem: string | null = null;
    // Store sales and AdMob earnings are converted with the same rates (EUR per unit of each currency).
    const rates: Record<string, number> = (raw as any).rates || {};
    const toEUR = (amount: number, cur: string) => {
      const a = Number(amount) || 0;
      return a && rates[cur] ? a / rates[cur] : 0;
    };
    if (c.playSecret && c.playBucket) {
      let play: any = null;
      try {
        const keys = serverKeys();
        const sa = keys && parseServiceAccount(decrypt(c.playSecret, keys.all, playSecretContext(c.id, c.userId)));
        if (!sa) throw new Error("the saved service account can't be read");
        play = await playFacts({ apps: facts.apps, from: facts.windowStart, toEUR, sa, bucket: c.playBucket, cache: io.cache, log: io.log });
      } catch (e) {
        io.log(`play: ${e instanceof Error ? e.message : String(e)}`);
      }
      const broken = (p: any) => !p || ["apps", "stats", "sales"].some((k) => String(p.status?.[k] || "").startsWith("error"));
      playProblem = playFailure(play);
      const last: any = (prev?.data as any)?.play ?? null;
      if (broken(play) && last && !broken(last)) {
        io.log("play: kept the last good figures");
        play = { ...last, stale: true, staleSince: last.staleSince || prev?.generatedAt?.toISOString() || null };
      }
      facts.play = play;
    }
    // Google Play removed (maybe while this sync was reading it): its files and kept reviews go too.
    const now = await StoreConnection.findFirst({ where: { id: c.id }, select: { playSecret: true } });
    if (!now?.playSecret) {
      playProblem = null;
      delete facts.play;
      await RawReport.deleteMany({ where: { connectionId: c.id, kind: { in: ["play", "play-reviews"] } } });
    }

    // AdMob, when this connection has it: facts.admob, read and kept like Google Play (a failure keeps the last good
    // block, marked stale, and never fails the store sync). Access withdrawn at Google: the page asks to connect again.
    let admobProblem: string | null = null;
    const oauth = admobClient();
    if (c.admobSecret && oauth) {
      let admob: any = null;
      let lastPub: string | null = null;
      try {
        const keys = serverKeys();
        if (!keys) throw new Error("no ENCRYPTION_KEY");
        const { refreshToken, publisherId } = JSON.parse(decrypt(c.admobSecret, keys.all, admobSecretContext(c.id, c.userId)));
        lastPub = publisherId;
        admob = await admobFacts({ apps: facts.apps, from: facts.windowStart, toEUR, client: oauth, refreshToken, publisherId, cache: io.cache, log: io.log });
        admobProblem = admobFailure(admob);
      } catch (e) {
        const code = (e as { code?: string })?.code;
        io.log(`admob: ${e instanceof Error ? e.message : String(e)}`);
        admobProblem = code === "invalid_grant"
          ? "AdMob access was withdrawn or has expired at Google: connect AdMob again. The App Store figures are up to date."
          : admobFailure(null);
      }
      const broken = (a: any) => !a || ["apps", "report"].some((k) => String(a.status?.[k] || "").startsWith("error"));
      const last: any = (prev?.data as any)?.admob ?? null;
      // Only figures of the same AdMob account (after a reconnect to another one, the old figures aren't shown).
      if (broken(admob) && last && !broken(last) && (!lastPub || last.publisherId === lastPub)) {
        io.log("admob: kept the last good figures");
        admob = { ...last, stale: true, staleSince: last.staleSince || prev?.generatedAt?.toISOString() || null };
      }
      if (admob) facts.admob = admob;
    }
    // AdMob removed (maybe while this sync was reading it): its cached reports go too.
    const admobNow = c.admobSecret ? await StoreConnection.findFirst({ where: { id: c.id }, select: { admobSecret: true } }) : null;
    if (!admobNow?.admobSecret || !oauth) {
      admobProblem = null;
      delete facts.admob;
      if (c.admobSecret && !admobNow?.admobSecret) await RawReport.deleteMany({ where: { connectionId: c.id, kind: "admob" } });
    }
    // This install can read AdMob and this key hasn't: the dashboard offers it (Monetization).
    if (oauth && !admobNow?.admobSecret) facts.admobOffer = true;
    else delete facts.admobOffer;

    // Alerts compare these facts with what was already reported (the first sync only records the baseline).
    // A bug in the alert rules must not cost the sync: the facts are saved and the previous alerts kept.
    let next: any = null;
    try {
      // Name terms that moved come from the daily ranks record of this connection, when there is one.
      let ranks: any = null;
      try {
        const r = stored.get("ranks|history");
        ranks = r ? ranksView(JSON.parse(r)) : null;
      } catch {
        ranks = null;
      }
      next = nextAlerts({ facts, ranks, prev: prev && { alerts: prev.alerts, weekly: prev.weekly, state: prev.alertState }, now: new Date() });
      if (next.fresh.length) io.log(`${next.fresh.length} new alert(s)`);
    } catch (e) {
      io.log(`alerts skipped: ${e instanceof Error ? e.message : String(e)}`);
    }
    const row = { generatedAt: new Date(), data: facts, ...(next ? { alerts: next.alerts, weekly: next.weekly, alertState: next.state } : {}) };
    await ConnectionFacts.upsert({
      where: { connectionId: c.id },
      create: { connectionId: c.id, ...row },
      update: row,
    });
    if (next) {
      const user = await User.findUnique({ where: { id: c.userId }, select: { email: true, alertEmails: true } });
      const sent = await notify({ user, label: c.label, fresh: next.fresh, week: next.week, firstPass: !prev }, io.log);
      if (sent.length) io.log(`emailed: ${sent.join(", ")}`);
    }

    // The Connections page's downloads: the same first-time downloads as the dashboard (Analytics where it covers
    // the day, the sales reports otherwise), for the last BACKFILL_DAYS days.
    const days = new Set(reportDates(new Date(), BACKFILL_DAYS));
    const cols: string[] = facts.daily.cols;
    const iDate = cols.indexOf("date"), iApp = cols.indexOf("app"), iDl = cols.indexOf("downloads");
    const titles = new Map<string, string>(facts.apps.map((a: { id: string; name: string }) => [String(a.id), a.name]));
    const rows = (facts.daily.rows as unknown[][])
      .filter((r) => days.has(String(r[iDate])) && Number(r[iDl]) > 0)
      .map((r) => ({
        connectionId: c.id,
        date: String(r[iDate]),
        appleId: String(r[iApp]),
        title: titles.get(String(r[iApp])) ?? String(r[iApp]),
        units: Number(r[iDl]),
      }));
    await SalesDay.deleteMany({ where: { connectionId: c.id } });
    // skipDuplicates: a Sync now and a scheduled run of the same connection may overlap.
    if (rows.length) await SalesDay.createMany({ data: rows, skipDuplicates: true });

    // Marked synced in one write that only matches a key never synced before: the first-sync email then goes once,
    // even if two runs of the same key overlap, and never on a later sync.
    const done = { status: "ok", lastError: [playProblem, admobProblem].filter(Boolean).join(" ") || null, lastSyncAt: new Date() };
    const first = await StoreConnection.updateMany({ where: { id: c.id, lastSyncAt: null }, data: done });
    if (!first.count) await StoreConnection.updateMany({ where: { id: c.id }, data: done });
    else {
      // After the figures are saved; a mail error is logged and never fails the sync (self-hosted: maybe no mail).
      try {
        const user = await User.findUnique({ where: { id: c.userId }, select: { email: true } });
        if (user?.email) {
          await emailSender.send(
            firstSyncMail({ to: user.email, label: c.label, keyId: c.keyId, apps: facts.apps?.length ?? 0, base: config.frontendUrl, layout, footerText }),
          );
          io.log("emailed: first sync done");
        }
      } catch (e) {
        io.log(`first-sync email not sent: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`);
      }
    }
  } catch (e) {
    // Kept as the last error and retried: within the hour, or at the next full sync for a key Apple keeps refusing,
    // which is shown as refused (statusAfterFailure). Either way the connection leaves "syncing", so the page stops waiting
    // and "Sync now" works again.
    const err = e as Error & { kind?: string };
    const message = e instanceof AscError || err.kind === "input" ? err.message : "Sync failed on the server. It will be retried.";
    // Some errors carry no message (an AggregateError from a failed connection, a thrown non-Error): log what
    // identifies them, so a failing sync can be traced from the server logs.
    if (!(e instanceof AscError)) {
      const x = err as Error & { code?: unknown; cause?: unknown; errors?: unknown[] };
      const cause = x?.cause instanceof Error ? `${x.cause.name}: ${x.cause.message}` : x?.cause != null ? String(x.cause) : "";
      const inner = Array.isArray(x?.errors) ? x.errors.slice(0, 3).map((i) => (i instanceof Error ? `${i.name}: ${i.message}` : String(i))).join("; ") : "";
      const where = typeof x?.stack === "string" ? x.stack.split("\n").slice(1, 6).map((l) => l.trim()).join(" | ") : "";
      console.error(
        `syncAppStoreSales ${c.id}: ${x?.name ?? typeof e} ${x?.message ?? String(e)}` +
          `${x?.code != null ? ` code=${String(x.code)}` : ""}${cause ? ` cause=${cause}` : ""}${inner ? ` errors=${inner}` : ""}${where ? ` at ${where}` : ""}`,
      );
    }
    // updateMany: the connection may have been removed meanwhile.
    await StoreConnection.updateMany({
      where: { id: c.id },
      data: { lastError: message, status: statusAfterFailure(e, c) },
    });
  }
};

