// Apple's daily Sales report (SALES, SUMMARY, version 1_1): first-time downloads per app.
// Pure functions, tested by scripts/connectors.test.mjs.

// Product types that are a first-time download (iPhone/iPad/universal, Mac, iOS app bundles...).
// Redownloads (3, 3F...), updates (7, 7F...) and in-app purchases are left out.
export const FIRST_DOWNLOAD_TYPES = new Set(["1", "1F", "1T", "F1", "1E", "1EP", "1EU"]);

export function salesReportPath(vendorNumber: string, date: string): string {
  const q = new URLSearchParams({
    "filter[frequency]": "DAILY",
    "filter[reportType]": "SALES",
    "filter[reportSubType]": "SUMMARY",
    "filter[version]": "1_1",
    "filter[vendorNumber]": vendorNumber,
    "filter[reportDate]": date,
  });
  return `/v1/salesReports?${q.toString()}`;
}

export function parseTsv(text: string | null): Record<string, string>[] {
  if (!text || !text.trim()) return [];
  const [head, ...rows] = text.trim().split(/\r?\n/);
  const cols = head!.split("\t").map((c) => c.trim());
  return rows
    .filter((r) => r.trim())
    .map((r) => {
      const v = r.split("\t");
      return Object.fromEntries(cols.map((c, i) => [c, (v[i] ?? "").trim()]));
    });
}

export type AppDownloads = { appleId: string; title: string; units: number };

// First-time downloads per app for one report (all countries and devices summed).
export function downloadsByApp(rows: Record<string, string>[]): AppDownloads[] {
  const byApp = new Map<string, AppDownloads>();
  for (const r of rows) {
    if (!FIRST_DOWNLOAD_TYPES.has(r["Product Type Identifier"] ?? "")) continue;
    const appleId = r["Apple Identifier"];
    if (!appleId) continue;
    const units = Number(r.Units) || 0;
    const cur = byApp.get(appleId);
    if (cur) cur.units += units;
    else byApp.set(appleId, { appleId, title: r.Title || appleId, units });
  }
  return [...byApp.values()];
}

// Report dates to look at, oldest first: from `days` days ago up to yesterday (UTC).
// Apple dates reports in Pacific time and publishes each one the next morning.
export function reportDates(now: Date, days: number): string[] {
  const out: string[] = [];
  for (let n = days; n >= 1; n--) out.push(new Date(now.getTime() - n * 864e5).toISOString().slice(0, 10));
  return out;
}

// A missing report (404) for a date this recent may simply not be published yet.
// Older than that, no report means a day without sales.
export const FINAL_AFTER_DAYS = 3;
export function isFinal(date: string, now: Date): boolean {
  return now.getTime() - Date.parse(date + "T00:00:00Z") > FINAL_AFTER_DAYS * 864e5;
}
