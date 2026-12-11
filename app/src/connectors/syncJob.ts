import { syncAppStoreSales as syncJob, type SyncAppStoreSales } from "wasp/server/jobs";
import { AscError } from "./asc/client";
import { nextAlerts } from "./alerts";
import { buildFacts, fetchAscRaw } from "./asc/report";
import { BACKFILL_DAYS, clientFor, PROVIDER_ASC, reportDates } from "./ascService";

type Args = { connectionId?: string };

// How many days the dashboard figures cover: a 90-day period can be compared with the 90 days before it.
const FACTS_DAYS = 185;

// The scheduled run (no connectionId) only queues one job per connection, so a slow or failing account never holds
// up the others. A connection's job downloads what is new since last time (older days are kept in RawReport),
// rebuilds its dashboard figures and the downloads shown on the Connections page.
export const syncAppStoreSales: SyncAppStoreSales<Args, void> = async (args, context) => {
  const { StoreConnection, RawReport, ConnectionFacts, SalesDay } = context.entities;

  if (!args?.connectionId) {
    const all = await StoreConnection.findMany({
      where: { provider: PROVIDER_ASC, status: { not: "broken" } },
      select: { id: true },
    });
    for (const c of all) await syncJob.submit({ connectionId: c.id });
    return;
  }

  const c = await StoreConnection.findFirst({ where: { id: args.connectionId, provider: PROVIDER_ASC } });
  if (!c) return;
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
    // Alerts compare these facts with what was already reported (the first sync only records the baseline).
    const prev = await ConnectionFacts.findUnique({ where: { connectionId: c.id }, select: { alerts: true, weekly: true, alertState: true } });
    // A bug in the alert rules must not cost the sync: the facts are saved and the previous alerts kept.
    let next: any = null;
    try {
      next = nextAlerts({ facts, prev: prev && { alerts: prev.alerts, weekly: prev.weekly, state: prev.alertState }, now: new Date() });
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

    await StoreConnection.updateMany({
      where: { id: c.id },
      data: { status: "ok", lastError: null, lastSyncAt: new Date() },
    });
  } catch (e) {
    // A refused or under-privileged key stops being synced until the person fixes it; anything else (Apple down,
    // network, a wrong vendor number) is kept as the last error and retried next run. Either way the connection
    // leaves "syncing", so the page stops waiting and "Sync now" works again.
    const err = e as Error & { kind?: string };
    const broken = e instanceof AscError && (err.kind === "auth" || err.kind === "forbidden");
    const message = e instanceof AscError || err.kind === "input" ? err.message : "Sync failed on the server. It will be retried.";
    if (!(e instanceof AscError)) console.error(`syncAppStoreSales ${c.id}:`, err.message);
    // updateMany: the connection may have been removed meanwhile.
    await StoreConnection.updateMany({
      where: { id: c.id },
      data: { lastError: message, status: broken ? "broken" : "error" },
    });
  }
};
