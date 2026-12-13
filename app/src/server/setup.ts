import { prisma, type ServerSetupFn } from "wasp/server";

// A redeploy stops the server in the middle of whatever sync is running. pg-boss still has that job as active and only
// gives up on it when it expires (3 hours for a sync), and "Sync now" is folded into it meanwhile: a first sync cut
// by a deploy would leave the dashboard empty for hours. One server runs the jobs, so a sync job that was already
// active before this process started has no one working on it: put it back in the queue. The wait lets the old
// container finish shutting down first (Coolify starts the new one before stopping the old).
const AFTER_BOOT_MS = 2 * 60_000;

export const setupServer: ServerSetupFn = async () => {
  const bootedAt = new Date(Date.now() - process.uptime() * 1000);
  setTimeout(() => {
    requeueOrphanedSyncs(bootedAt).catch((e) => console.error(`requeue orphaned syncs: ${e instanceof Error ? e.message : String(e)}`));
  }, AFTER_BOOT_MS).unref();
};

async function requeueOrphanedSyncs(bootedAt: Date) {
  const n = await prisma.$executeRaw`
    UPDATE pgboss.job SET state = 'retry', startafter = now()
    WHERE name = 'syncAppStoreSales' AND state = 'active' AND startedon < ${bootedAt}`;
  if (n) console.log(`requeued ${n} sync job(s) cut by the last restart`);
}
