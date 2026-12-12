import { HttpError } from "wasp/server";
import type { GetStorePreview } from "wasp/server/operations";
import { clientFor, PROVIDER_ASC } from "../connectors/ascService";
import * as previewModule from "./preview";

const { createStorePreview } = previewModule as any;
const store = createStorePreview();

// At most 60 previews a minute per account: one app page asks for its locales, then one per language picked.
const calls = new Map<string, number[]>();
function allowed(userId: string): boolean {
  const now = Date.now();
  const list = (calls.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (list.length >= 60) {
    calls.set(userId, list);
    return false;
  }
  list.push(now);
  calls.set(userId, list);
  if (calls.size > 5000) for (const [k, v] of calls) if (!v.some((t) => now - t < 60_000)) calls.delete(k);
  return true;
}

// Which of the account's connections sees an app (the facts of each sync list its apps). Kept 5 minutes: the facts are
// large and change once an hour at most.
const owners = new Map<string, { at: number; map: Map<string, string> }>();
async function ownerOf(context: any, app: string) {
  const userId = context.user.id;
  let hit = owners.get(userId);
  if (!hit || Date.now() - hit.at > 5 * 60_000) {
    const facts = await context.entities.ConnectionFacts.findMany({
      where: { connection: { userId, provider: PROVIDER_ASC } },
      select: { connectionId: true, data: true, connection: { select: { createdAt: true } } },
    });
    facts.sort((a: any, b: any) => a.connection.createdAt - b.connection.createdAt);
    const map = new Map<string, string>();
    for (const f of facts) for (const a of Array.isArray((f.data as any)?.apps) ? (f.data as any).apps : []) if (!map.has(String(a.id))) map.set(String(a.id), f.connectionId);
    hit = { at: Date.now(), map };
    owners.set(userId, hit);
    if (owners.size > 5000) owners.clear();
  }
  const id = hit.map.get(app);
  if (!id) return null;
  // The key itself is read fresh: a removed connection stops at once.
  return context.entities.StoreConnection.findFirst({
    where: { id, userId, provider: PROVIDER_ASC },
    select: { id: true, userId: true, keyId: true, issuerId: true, vendorNumber: true, secret: true },
  });
}

// How one of the account's apps looks on the App Store: its languages (no locale), or the live listing and the version
// being prepared in one language. The app must be one the account's own key sees, and that key reads App Store Connect.
export const getStorePreview: GetStorePreview<{ app?: string; locale?: string }, any> = async (args, context) => {
  if (!context.user) throw new HttpError(401);
  const app = String(args?.app ?? "");
  const locale = String(args?.locale ?? "");
  if (!/^\d{1,15}$/.test(app)) throw new HttpError(400, "app");
  if (locale && !/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(locale)) throw new HttpError(400, "locale");
  const c = await ownerOf(context, app);
  if (!c) throw new HttpError(400, "app");
  if (!allowed(context.user.id)) throw new HttpError(429, "rate");
  let client: any;
  try {
    client = clientFor(c);
  } catch {
    throw new HttpError(503, "key");
  }
  const r = await store.preview({ key: c.id, asc: (p: string) => client.json(p) }, app, locale).catch((e: unknown) => {
    console.error(`store: ${app}: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`);
    throw new HttpError(502, "upstream");
  });
  if (r.error) throw new HttpError(400, r.error);
  return r;
};
