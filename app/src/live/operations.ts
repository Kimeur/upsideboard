import { randomBytes } from "node:crypto";
import { HttpError } from "wasp/server";
import type { CreateLiveHook, DeleteLiveHook, GetLiveFeed, GetLiveHook } from "wasp/server/operations";
import { hashSecret, isProduction, present, secretMatches, trimEvent, type LiveRow } from "./events";

const KEEP_DAYS = 90; // stored
const SHOW_DAYS = 30; // shown
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireUser(context: { user?: { id: string } | null }) {
  if (!context.user) throw new HttpError(401, "Log in first.");
  return context.user;
}

// POST /hooks/revenuecat/:hookId (public as /api/hooks/revenuecat/<id> behind nginx). RevenueCat sends the
// Authorization header value set in its dashboard; an unknown hook and a wrong secret get the same 401.
// RevenueCat retries anything but a 2xx, and sends an event again when the answer was slow: the second copy is
// ignored (primary key hook + event id).
export const revenueCatHook = async (req: any, res: any, context: any) => {
  const { LiveHook, LiveEvent } = context.entities;
  const id = String(req.params?.hookId ?? "");
  const hook = UUID.test(id) ? await LiveHook.findUnique({ where: { id }, select: { id: true, secretHash: true } }) : null;
  if (!hook || !secretMatches(req.headers?.authorization, hook.secretHash)) return res.status(401).send("bad authorization");
  const row = trimEvent(req.body);
  if (!row) return res.status(400).send("missing event");
  try {
    await LiveEvent.createMany({ data: [{ hookId: hook.id, ...row }], skipDuplicates: true });
    await LiveHook.update({ where: { id: hook.id }, data: { lastEventAt: new Date() } });
    // Old events go now and then (about one call in twenty), so no job is needed.
    if (Math.random() < 0.05) await LiveEvent.deleteMany({ where: { hookId: hook.id, eventAt: { lt: new Date(Date.now() - KEEP_DAYS * 864e5) } } });
  } catch (e) {
    console.error(`revenuecat hook ${hook.id}:`, (e as Error).message);
    return res.status(500).send("error"); // RevenueCat sends it again later
  }
  return res.status(200).send("ok");
};

export type LiveHookInfo = { id: string; createdAt: Date; lastEventAt: Date | null } | null;

export const getLiveHook: GetLiveHook<void, LiveHookInfo> = async (_args, context) => {
  const user = requireUser(context);
  return context.entities.LiveHook.findUnique({ where: { userId: user.id }, select: { id: true, createdAt: true, lastEventAt: true } });
};

// Makes the webhook, or gives it a new secret (the old one stops working at once). The secret is returned this
// once only; the server keeps its hash.
export const createLiveHook: CreateLiveHook<void, { id: string; secret: string }> = async (_args, context) => {
  const user = requireUser(context);
  const secret = `ub_rc_${randomBytes(32).toString("base64url")}`;
  const hook = await context.entities.LiveHook.upsert({
    where: { userId: user.id },
    create: { userId: user.id, secretHash: hashSecret(secret) },
    update: { secretHash: hashSecret(secret) },
    select: { id: true },
  });
  return { id: hook.id, secret };
};

export const deleteLiveHook: DeleteLiveHook<void, void> = async (_args, context) => {
  const user = requireUser(context);
  await context.entities.LiveHook.deleteMany({ where: { userId: user.id } });
};

export type LiveFeed = { enabled: false } | { enabled: true; stored: true; events: LiveRow[]; lastEventAt: string | null; hookLastEventAt: string | null };

// The production events of the last 30 days (newest first, at most 1000), amounts in euros with the currency rates
// of the person's latest sync.
export const getLiveFeed: GetLiveFeed<void, LiveFeed> = async (_args, context) => {
  const user = requireUser(context);
  const hook = await context.entities.LiveHook.findUnique({ where: { userId: user.id }, select: { id: true, lastEventAt: true } });
  if (!hook) return { enabled: false };
  const rows = await context.entities.LiveEvent.findMany({
    // Production only (isProduction): a busy sandbox must not push real events out of the list.
    where: {
      hookId: hook.id,
      eventAt: { gt: new Date(Date.now() - SHOW_DAYS * 864e5) },
      type: { not: "TEST" },
      OR: [{ environment: null }, { environment: { not: "SANDBOX" } }],
    },
    orderBy: { eventAt: "desc" },
    take: 1000,
  });
  const fxRow = await context.entities.RawReport.findFirst({
    where: { kind: "fx", key: "eur", connection: { userId: user.id } },
    orderBy: { fetchedAt: "desc" },
    select: { text: true },
  });
  let fx: Record<string, number> | null = null;
  try {
    fx = fxRow ? JSON.parse(fxRow.text) : null;
  } catch {
    fx = null;
  }
  const events = rows.filter(isProduction).slice(0, 1000).map((x: any) => present(x, fx));
  return { enabled: true, stored: true, events, lastEventAt: events[0]?.at ?? null, hookLastEventAt: hook.lastEventAt?.toISOString() ?? null };
};
