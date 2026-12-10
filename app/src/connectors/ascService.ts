// Server-side App Store Connect logic shared by the operations and the sync job.
import { AscClient, AscError } from "./asc/client";
import { downloadsByApp, isFinal, parseTsv, reportDates, salesReportPath } from "./asc/sales";
import { decrypt, secretContext, serverKeys } from "./crypto";

export const PROVIDER_ASC = "app_store_connect";
// How far back the first sync goes, and how far back each later sync looks for missing days.
// Matches the longest period the page offers (90 days); Apple keeps daily reports about a year.
export const BACKFILL_DAYS = 90;

export type AscConnectionRow = {
  id: string;
  userId: string;
  keyId: string;
  issuerId: string;
  vendorNumber: string;
  secret: string;
};

export function clientFor(c: AscConnectionRow): AscClient {
  const keys = serverKeys();
  if (!keys) throw new AscError("ENCRYPTION_KEY is not set on this server, so the saved key can't be read.", "input");
  const privateKey = decrypt(c.secret, keys.all, secretContext(c.id, c.userId));
  return new AscClient({ keyId: c.keyId, issuerId: c.issuerId, privateKey });
}

// Proves the key can read sales reports: asks for the last few daily reports.
// Returns the latest date that had a report (null: no sales in those days, which a new
// account or a vendor number with no sales yet can show too).
export async function probeSales(client: AscClient, vendorNumber: string, now = new Date()): Promise<string | null> {
  for (const date of reportDates(now, 4).reverse()) {
    if (await client.gzReport(salesReportPath(vendorNumber, date))) return date;
  }
  return null;
}

// Fetches one daily report and returns first-time downloads per app,
// or null when Apple has no report for that date.
export async function fetchDay(client: AscClient, vendorNumber: string, date: string) {
  const text = await client.gzReport(salesReportPath(vendorNumber, date));
  return text === null ? null : downloadsByApp(parseTsv(text));
}

export { isFinal, reportDates };
