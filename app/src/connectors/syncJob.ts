import type { SyncAppStoreSales } from "wasp/server/jobs";
import { AscError } from "./asc/client";
import { BACKFILL_DAYS, clientFor, fetchDay, isFinal, PROVIDER_ASC, reportDates } from "./ascService";

type Args = { connectionId?: string };

// Runs every few hours (and right after a key is connected): fetches every daily Sales
// report of the last BACKFILL_DAYS days that is not stored yet, connection by connection.
export const syncAppStoreSales: SyncAppStoreSales<Args, void> = async (args, context) => {
  const { StoreConnection, ReportDay, SalesDay } = context.entities;
  const connections = await StoreConnection.findMany({
    where: args?.connectionId
      ? { id: args.connectionId, provider: PROVIDER_ASC }
      : { provider: PROVIDER_ASC, status: { not: "broken" } },
  });

  for (const c of connections) {
    const now = new Date();
    const known = await ReportDay.findMany({ where: { connectionId: c.id }, select: { date: true, found: true } });
    const done = new Set(known.filter((d) => d.found || isFinal(d.date, now)).map((d) => d.date));
    const todo = reportDates(now, BACKFILL_DAYS).filter((d) => !done.has(d));
    try {
      const client = clientFor(c);
      for (const date of todo) {
        const apps = await fetchDay(client, c.vendorNumber, date);
        if (apps === null && !isFinal(date, now)) continue; // not published yet
        await SalesDay.deleteMany({ where: { connectionId: c.id, date } });
        if (apps?.length) {
          await SalesDay.createMany({
            data: apps.map((a) => ({ connectionId: c.id, date, appleId: a.appleId, title: a.title, units: a.units })),
          });
        }
        await ReportDay.upsert({
          where: { connectionId_date: { connectionId: c.id, date } },
          create: { connectionId: c.id, date, found: apps !== null },
          update: { found: apps !== null, fetchedAt: new Date() },
        });
      }
      await StoreConnection.updateMany({
        where: { id: c.id },
        data: { status: "ok", lastError: null, lastSyncAt: new Date() },
      });
    } catch (e) {
      // A refused or under-privileged key stops being synced until the person fixes it;
      // anything else (Apple down, network) is kept as the last error and retried next run.
      // Either way the connection leaves "syncing", so the page stops waiting and "Sync now" works again.
      const broken = e instanceof AscError && (e.kind === "auth" || e.kind === "forbidden");
      const message = e instanceof AscError ? e.message : "Sync failed on the server. It will be retried.";
      if (!(e instanceof AscError)) console.error(`syncAppStoreSales ${c.id}:`, (e as Error).message);
      // updateMany: the connection may have been removed meanwhile; that must not stop the others.
      await StoreConnection.updateMany({
        where: { id: c.id },
        data: { lastError: message, status: broken ? "broken" : "error" },
      });
    }
  }
};
