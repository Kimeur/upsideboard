import { prisma } from "wasp/server";

// The database behind lookup.ts's iTunes Search: answers shared by every account and process (ItunesSearch), and one
// pace for Apple's API whatever the number of server processes (ItunesGate, one row). Times come from the database
// clock, so processes with different clocks still keep the gap between calls.
const NOW = `timezone('UTC', clock_timestamp())`;
const ms = (n: number) => Math.min(Math.max(0, Math.round(n)), 1e9); // Infinity → about 11 days, enough for "no limit"

// The pace row must exist (its migration creates it): put it back if it was deleted, or every search would be Busy.
export async function ensureItunesGate(): Promise<void> {
  await prisma.$executeRawUnsafe(
    `INSERT INTO "ItunesGate" ("id", "lastCall", "blockedUntil") VALUES (1, '1970-01-01', '1970-01-01') ON CONFLICT ("id") DO NOTHING`,
  );
}

export const dbItunesStore = {
  async get(country: string, term: string, maxAge: number) {
    const r = await prisma.itunesSearch.findUnique({ where: { country_term: { country, term } } });
    if (!r || Date.now() - r.fetchedAt.getTime() >= maxAge) return null;
    return { value: r.results as unknown, at: r.fetchedAt.getTime() };
  },
  async put(country: string, term: string, value: unknown) {
    const results = value as object;
    await prisma.itunesSearch.upsert({
      where: { country_term: { country, term } },
      create: { country, term, results, fetchedAt: new Date() },
      update: { results, fetchedAt: new Date() },
    });
  },
  // One statement: the next free moment is max(now, last call + gap, end of the pause). It is given to this caller
  // only if it is within maxWait; the answer is how long to wait for it.
  async take(gap: number, maxWait: number): Promise<number | null> {
    const rows = await prisma.$queryRawUnsafe<{ wait: number }[]>(
      `UPDATE "ItunesGate"
         SET "lastCall" = GREATEST(${NOW}, "lastCall" + make_interval(secs => $1::float8 / 1000), "blockedUntil")
       WHERE "id" = 1
         AND GREATEST(${NOW}, "lastCall" + make_interval(secs => $1::float8 / 1000), "blockedUntil")
             <= ${NOW} + make_interval(secs => $2::float8 / 1000)
       RETURNING EXTRACT(EPOCH FROM ("lastCall" - ${NOW})) * 1000 AS wait`,
      ms(gap), ms(maxWait),
    );
    return rows.length ? Math.max(0, Number(rows[0].wait)) : null;
  },
  async block(pause: number) {
    await prisma.$executeRawUnsafe(
      `UPDATE "ItunesGate"
         SET "blockedUntil" = ${NOW} + make_interval(secs => $1::float8 / 1000),
             "lastCall" = GREATEST("lastCall", ${NOW} + make_interval(secs => $1::float8 / 1000))
       WHERE "id" = 1`,
      ms(pause),
    );
  },
  async blockedFor(): Promise<number> {
    const rows = await prisma.$queryRawUnsafe<{ left: number }[]>(
      `SELECT GREATEST(0, EXTRACT(EPOCH FROM ("blockedUntil" - ${NOW})) * 1000) AS left FROM "ItunesGate" WHERE "id" = 1`,
    );
    return rows.length ? Number(rows[0].left) : 0;
  },
};

// Answers older than two days serve no caller (the daily jobs accept answers up to 20 hours old).
export async function pruneItunesSearches(): Promise<number> {
  const r = await prisma.itunesSearch.deleteMany({ where: { fetchedAt: { lt: new Date(Date.now() - 48 * 3600e3) } } });
  return r.count;
}
