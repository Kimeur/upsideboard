import { prisma, type ServerSetupFn } from "wasp/server";
import { syncAppStoreSales } from "wasp/server/jobs";
import { warmFactsCache } from "../connectors/operations";
import { setItunesStore } from "../keywords/lookup";
import { dbItunesStore, ensureItunesGate } from "../keywords/itunesStore";

// A redeploy stops the server in the middle of whatever sync is running. pg-boss still has that job as active and only
// gives up on it when it expires (3 hours for a sync), and "Sync now" is folded into it meanwhile: a first sync cut
// by a deploy would leave the dashboard empty for hours. One server runs the jobs, so a sync job that was already
// active before this process started has no one working on it: put it back in the queue. The wait lets the old
// container finish shutting down first (Coolify starts the new one before stopping the old).
const AFTER_BOOT_MS = 2 * 60_000;

// A promise rejected with no handler stops Node, and with it every request and the job running at that moment (the
// container restarts the server 10 s later; nginx answers 502 meanwhile). Log it instead: one bad path must not take
// the whole server down.
let guarded = false;
function guardRejections() {
  if (guarded) return;
  guarded = true;
  process.on("unhandledRejection", (e) => {
    console.error(`unhandled rejection: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  });
}

export const setupServer: ServerSetupFn = async () => {
  guardRejections();
  // iTunes Search answers and pace shared through the database: every account and every process uses one budget.
  setItunesStore(dbItunesStore);
  ensureItunesGate().catch((e) => console.error(`itunes gate: ${e instanceof Error ? e.message : String(e)}`));
  const bootedAt = new Date(Date.now() - process.uptime() * 1000);
  // The database is far from this server: the first queries after a deploy also open its connections (seconds each).
  // Do that now, and read the dashboards' figures into memory, instead of on the first visitor's request.
  warmFactsCache()
    .then((n) => console.log(`dashboard figures in memory: ${n}`))
    .catch((e) => console.error(`warm dashboard figures: ${e instanceof Error ? e.message : String(e)}`));
  setTimeout(() => {
    requeueOrphanedSyncs(bootedAt).catch((e) => console.error(`requeue orphaned syncs: ${e instanceof Error ? e.message : String(e)}`));
  }, AFTER_BOOT_MS).unref();
};

async function requeueOrphanedSyncs(bootedAt: Date) {
  const n = await prisma.$executeRaw`
    UPDATE pgboss.job SET state = 'retry', startafter = now()
    WHERE name = 'syncAppStoreSales' AND state = 'active' AND startedon < ${bootedAt}`;
  if (n) console.log(`requeued ${n} sync job(s) cut by the last restart`);
  await resubmitStuckConnections();
}

// A connection shown as "syncing" with no sync job queued, retrying or running (the job was cut and closed by the
// restart, or never got queued): "Sync now" is disabled while it says syncing, so it would stay stuck. Queue it again.
// A "Sync now" racing this is folded into the same job by its singletonKey.
async function resubmitStuckConnections() {
  const syncing = await prisma.storeConnection.findMany({ where: { status: "syncing" }, select: { id: true } });
  if (!syncing.length) return;
  const live = await prisma.$queryRaw<{ singletonkey: string }[]>`
    SELECT singletonkey FROM pgboss.job
    WHERE name = 'syncAppStoreSales' AND state IN ('created', 'retry', 'active') AND singletonkey IS NOT NULL`;
  const busy = new Set(live.map((j) => j.singletonkey));
  const stuck = syncing.filter((c) => !busy.has(c.id));
  for (const { id } of stuck) await syncAppStoreSales.submit({ connectionId: id }, { singletonKey: id });
  if (stuck.length) console.log(`queued ${stuck.length} connection(s) left syncing with no job`);
}
