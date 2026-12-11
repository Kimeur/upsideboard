// RevenueCat webhook events, as the live view reads them (ported from the stats dashboard's live.mjs).
// Pure functions, no Wasp and no database, so the tests can load them.
import { createHash, timingSafeEqual } from "node:crypto";

export type StoredEvent = {
  eventId: string;
  type: string;
  periodType: string | null;
  productId: string | null;
  store: string | null;
  environment: string | null;
  country: string | null;
  currency: string | null;
  priceLocal: number | null;
  priceUsd: number | null;
  taxPct: number | null;
  commissionPct: number | null;
  isTrialConversion: boolean | null;
  eventAt: Date;
};

export type LiveRow = { id: string; at: string; kind: string; app: null; store: string | null; product: string | null; country: string | null; eur: number };

const str = (v: unknown, max = 200) => (v == null || v === "" ? null : String(v).slice(0, max));
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// Only what the dashboard needs: no user ids, no subscriber attributes (they can hold emails). Null when the body
// is not a RevenueCat event.
export function trimEvent(body: any, now = Date.now()): StoredEvent | null {
  const e = body?.event;
  if (!e || typeof e !== "object" || !e.id || !e.type) return null;
  const ms = Number(e.event_timestamp_ms || e.purchased_at_ms);
  return {
    eventId: String(e.id).slice(0, 200),
    type: String(e.type).slice(0, 60),
    periodType: str(e.period_type, 40),
    productId: str(e.product_id),
    store: str(e.store, 40),
    environment: str(e.environment, 40),
    country: str(e.country_code, 8),
    currency: str(e.currency, 8),
    priceLocal: num(e.price_in_purchased_currency),
    priceUsd: num(e.price),
    taxPct: num(e.tax_percentage),
    commissionPct: num(e.commission_percentage),
    isTrialConversion: typeof e.is_trial_conversion === "boolean" ? e.is_trial_conversion : null,
    // A missing or absurd time (more than a day ahead) is replaced by the time it arrived.
    eventAt: new Date(Number.isFinite(ms) && ms > 0 && ms < now + 864e5 ? ms : now),
  };
}

export function kindOf(x: Pick<StoredEvent, "type" | "periodType" | "isTrialConversion" | "priceUsd" | "priceLocal">): string {
  if (x.type === "INITIAL_PURCHASE") return x.periodType === "TRIAL" ? "trial" : "subscription";
  if (x.type === "RENEWAL") return x.isTrialConversion ? "conversion" : "renewal";
  if (x.type === "NON_RENEWING_PURCHASE") return "purchase";
  if (x.type === "CANCELLATION") return Number(x.priceUsd ?? x.priceLocal ?? 0) < 0 ? "refund" : "cancellation";
  if (x.type === "UNCANCELLATION") return "uncancellation";
  if (x.type === "EXPIRATION") return "expiration";
  if (x.type === "BILLING_ISSUE") return "billing";
  return String(x.type).toLowerCase();
}

export const isProduction = (x: Pick<StoredEvent, "environment" | "type">) => x.environment !== "SANDBOX" && x.type !== "TEST";

// A stored event as the page reads it. The amount is the developer's share, like the rest of the dashboard:
// customer price minus tax, minus the store's commission (15 % when RevenueCat does not say, the small-business
// rate). Refunds come with a negative price. fx: units of each currency per euro (the sync's currency rates).
export function present(x: StoredEvent, fx: Record<string, number> | null): LiveRow {
  let gross = 0;
  if (x.priceLocal != null && x.currency && fx?.[x.currency]) gross = x.priceLocal / fx[x.currency]!;
  else if (x.priceUsd != null && fx?.USD) gross = x.priceUsd / fx.USD;
  const tax = x.taxPct ?? 0;
  const com = x.commissionPct ?? 0.15;
  return {
    id: x.eventId,
    at: x.eventAt.toISOString(),
    kind: kindOf(x),
    // The page finds the app from the product id (Apple's product list, then the app name).
    app: null,
    store: x.store,
    product: x.productId,
    country: x.country,
    eur: Math.round(gross * (1 - tax) * (1 - com) * 100) / 100,
  };
}

export const hashSecret = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
export function secretMatches(given: string | undefined, storedHash: string): boolean {
  const a = Buffer.from(hashSecret(given ?? ""), "hex"), b = Buffer.from(storedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
