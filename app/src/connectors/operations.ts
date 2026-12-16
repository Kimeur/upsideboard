import { randomUUID } from "node:crypto";
import { config, HttpError, prisma } from "wasp/server";
import { syncAppStoreSales, trackRankings } from "wasp/server/jobs";
import type {
  AddAscConnection,
  DeleteConnection,
  FinishAdmob,
  GetConnections,
  GetDashboardAlerts,
  GetFxRates,
  GetDashboardFacts,
  GetDownloads,
  RemoveAdmobAccess,
  RemoveAdsAccess,
  RemovePlayAccess,
  SetAdsAccess,
  SetPlayAccess,
  StartAdmob,
  StartAdsKey,
  SyncConnection,
  TestConnection,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { AscClient, AscError } from "./asc/client";
import { reportDates } from "./asc/sales";
import { clientFor, probeSales, PROVIDER_ASC } from "./ascService";
import { AdsClient, AdsError, newKeyPair, readPrivateKey } from "../keywords/ads";
import { admobSecretContext, adsSecretContext, decrypt, encrypt, playSecretContext, secretContext, serverKeys } from "./crypto";
import { accessToken, admobClient, consentUrl, exchangeCode, listAccounts, readState, redirectUri, revoke, signState } from "./admob";
import { bucketOf, getJson, parseServiceAccount, playPackages, token } from "./play";

// What the browser may see of a connection. Never the secret.
const PUBLIC_FIELDS = {
  id: true,
  createdAt: true,
  provider: true,
  label: true,
  keyId: true,
  issuerId: true,
  vendorNumber: true,
  status: true,
  lastError: true,
  lastSyncAt: true,
  playBucket: true,
  adsAccount: true,
  adsPublicKey: true,
  admobAccount: true,
} as const;

export type PublicConnection = {
  id: string;
  createdAt: Date;
  provider: string;
  label: string;
  keyId: string;
  issuerId: string;
  vendorNumber: string;
  status: string;
  lastError: string | null;
  lastSyncAt: Date | null;
  // Set when Google Play is added to this connection (its service account is never sent back).
  playBucket: string | null;
  // Apple Ads: the account name once the key works; the public half of a key pair made here, to paste into Apple Ads.
  adsAccount: string | null;
  adsPublicKey: string | null;
  // AdMob: the publisher account once Google's consent is given ("pub-... · name"). The token is never sent back.
  admobAccount: string | null;
  // Store parts Apple refused to this key at the last sync because of its role (e.g. "events", "pages", "tests").
  // Only getConnections fills it.
  storeDenied?: string[];
};

function requireUser(context: { user?: { id: string } | null }) {
  if (!context.user) throw new HttpError(401, "Log in first.");
  return context.user;
}

function asHttp(e: unknown): HttpError {
  if (e instanceof AscError) return new HttpError(e.kind === "apple" || e.kind === "network" ? 502 : 400, e.message);
  if (e instanceof HttpError) return e;
  console.error("connectors:", (e as Error)?.message);
  return new HttpError(500, "Something went wrong on the server. Try again.");
}

export const getConnections: GetConnections<void, { canSave: boolean; admobReady: boolean; connections: PublicConnection[] }> = async (
  _args,
  context,
) => {
  const user = requireUser(context);
  let canSave = false;
  try {
    canSave = serverKeys() !== null;
  } catch {
    canSave = false; // ENCRYPTION_KEY set but malformed: the server log says why.
  }
  const connections = await context.entities.StoreConnection.findMany({
    where: { userId: user.id },
    select: PUBLIC_FIELDS,
    orderBy: { createdAt: "asc" },
  });
  // Only the storeDenied list of each connection's facts, not the whole facts blob.
  const ids = connections.map((c) => c.id);
  const denied = ids.length
    ? await prisma.$queryRaw<{ connectionId: string; denied: unknown }[]>`
        SELECT "connectionId", "data"->'storeDenied' AS denied FROM "ConnectionFacts" WHERE "connectionId" = ANY(${ids})`
    : [];
  const byId = new Map(denied.map((d) => [d.connectionId, Array.isArray(d.denied) ? d.denied.filter((x): x is string => typeof x === "string") : []]));
  // AdMob shows only when this install has an OAuth client for it (ADMOB_CLIENT_ID and ADMOB_CLIENT_SECRET).
  return { canSave, admobReady: canSave && admobClient() !== null, connections: connections.map((c) => ({ ...c, storeDenied: byId.get(c.id) ?? [] })) };
};

const addAscSchema = z.object({
  label: z.string().trim().max(60).optional(),
  issuerId: z.string().trim().uuid("The Issuer ID looks like 69a6de70-03db-47e3-e053-5b8c7c11a4d1."),
  keyId: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{10}$/, "The Key ID is 10 letters and digits, like 2X9R4HXF34."),
  vendorNumber: z
    .string()
    .trim()
    .regex(/^\d{6,12}$/, "The vendor number is the 8 or 9 digits shown in Payments and Financial Reports."),
  privateKey: z.string().min(100, "Upload the .p8 file.").max(5000, "This file is too big for a .p8 key."),
});

export const addAscConnection: AddAscConnection<z.infer<typeof addAscSchema>, PublicConnection> = async (
  rawArgs,
  context,
) => {
  const user = requireUser(context);
  const args = ensureArgsSchemaOrThrowHttpError(addAscSchema, rawArgs);
  let keys: ReturnType<typeof serverKeys> = null;
  try {
    keys = serverKeys();
  } catch {
    throw new HttpError(503, "This install's ENCRYPTION_KEY is not valid (it must be 32 random bytes in base64). Its admin must fix it and restart.");
  }
  if (!keys) {
    throw new HttpError(
      503,
      "This install can't store keys yet: its admin must set ENCRYPTION_KEY (openssl rand -base64 32) and restart.",
    );
  }
  const existing = await context.entities.StoreConnection.findFirst({
    where: { userId: user.id, provider: PROVIDER_ASC, keyId: args.keyId },
    select: { id: true },
  });
  if (existing) throw new HttpError(409, "This key is already connected. Remove it first to replace it.");

  try {
    const client = new AscClient({ keyId: args.keyId, issuerId: args.issuerId, privateKey: args.privateKey });
    await probeSales(client, args.vendorNumber);
  } catch (e) {
    throw asHttp(e);
  }

  const id = randomUUID();
  const created = await context.entities.StoreConnection.create({
    data: {
      id,
      userId: user.id,
      provider: PROVIDER_ASC,
      label: args.label || "App Store Connect",
      keyId: args.keyId,
      issuerId: args.issuerId,
      vendorNumber: args.vendorNumber,
      secret: encrypt(args.privateKey, keys.current, secretContext(id, user.id)),
      status: "syncing",
    },
    select: PUBLIC_FIELDS,
  });
  await syncAppStoreSales.submit({ connectionId: id }, { singletonKey: id });
  return created;
};

const idSchema = z.object({ id: z.string().uuid() });

export const testConnection: TestConnection<{ id: string }, PublicConnection> = async (rawArgs, context) => {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  const c = await context.entities.StoreConnection.findFirst({ where: { id, userId: user.id } });
  if (!c) throw new HttpError(404, "No such connection.");
  let lastError: string | null = null;
  let status = "ok";
  try {
    await probeSales(clientFor(c), c.vendorNumber);
  } catch (e) {
    const err = asHttp(e);
    lastError = err.message;
    status = e instanceof AscError && (e.kind === "auth" || e.kind === "forbidden") ? "broken" : "error";
  }
  // A key that works says nothing about its figures. While a sync runs it stays "syncing" (the page keeps waiting
  // for it); a key that never synced starts its first sync now, so "ok" always means figures were read.
  if (status === "ok" && c.status === "syncing") {
    return context.entities.StoreConnection.update({ where: { id: c.id }, data: { lastError: null }, select: PUBLIC_FIELDS });
  }
  if (status === "ok" && !c.lastSyncAt) {
    const row = await context.entities.StoreConnection.update({
      where: { id: c.id },
      data: { status: "syncing", lastError: null },
      select: PUBLIC_FIELDS,
    });
    await syncAppStoreSales.submit({ connectionId: c.id }, { singletonKey: c.id });
    return row;
  }
  return context.entities.StoreConnection.update({
    where: { id: c.id },
    data: { status, lastError },
    select: PUBLIC_FIELDS,
  });
};

export const syncConnection: SyncConnection<{ id: string }, void> = async (rawArgs, context) => {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  const c = await context.entities.StoreConnection.findFirst({ where: { id, userId: user.id }, select: { id: true } });
  if (!c) throw new HttpError(404, "No such connection.");
  await context.entities.StoreConnection.update({ where: { id: c.id }, data: { status: "syncing", lastError: null } });
  await syncAppStoreSales.submit({ connectionId: c.id }, { singletonKey: c.id });
};

export const deleteConnection: DeleteConnection<{ id: string }, void> = async (rawArgs, context) => {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  const c = await context.entities.StoreConnection.findFirst({ where: { id, userId: user.id }, select: { id: true, admobSecret: true } });
  if (!c) throw new HttpError(404, "No such connection.");
  // The AdMob access given to this connection is withdrawn at Google too (best effort, see revokeAdmob).
  if (c.admobSecret) await revokeAdmob(c.admobSecret, c.id, user.id);
  const { count } = await context.entities.StoreConnection.deleteMany({ where: { id, userId: user.id } });
  if (!count) throw new HttpError(404, "No such connection.");
};

// Google Play on an App Store connection: the service account JSON and the bulk reports bucket. Checked with Google
// first (sign-in and the app list); the bucket may need a day before Google opens it, so a refusal there is saved
// with a warning instead of an error, and the dashboard says which permission is missing.
const playSchema = z.object({
  id: z.string().uuid(),
  serviceAccount: z.string().min(100, "Upload the service account's JSON key file.").max(10_000, "This file is too big for a service account key."),
  bucket: z.string().trim().max(200),
});

function googleMessage(e: unknown, step: "auth" | "apps" | "bucket"): string {
  const status = (e as { status?: number })?.status;
  if (step === "auth") return "Google refused this service account. Check it's the JSON key you downloaded for it and that the key wasn't deleted.";
  if (step === "apps") {
    return status === 403
      ? "The service account signs in, but Google Play refused it. In the account's Google Cloud project, enable the Google Play Developer Reporting API, then invite the account in Play Console, Users and permissions."
      : "Google Play didn't answer. Try again in a few minutes.";
  }
  return status === 403 || status === 401
    ? "Saved. The service account can't read this bucket yet: in Play Console, Users and permissions, give it View app information and download bulk reports, and View financial data. Google can take up to a day to apply it."
    : status === 404
      ? "Saved, but Google found no bucket with this id. Copy it again from Play Console, Download reports, Copy Cloud Storage URI."
      : "Saved, but the bucket couldn't be checked. The next sync tries again.";
}

export const setPlayAccess: SetPlayAccess<z.infer<typeof playSchema>, { connection: PublicConnection; packages: number; warning: string | null }> = async (
  rawArgs,
  context,
) => {
  const user = requireUser(context);
  const args = ensureArgsSchemaOrThrowHttpError(playSchema, rawArgs);
  const bucket = bucketOf(args.bucket);
  if (!bucket) throw new HttpError(400, "The bucket id looks like pubsite_prod_1234567890123456789 (Play Console, Download reports, Copy Cloud Storage URI).");
  const sa = parseServiceAccount(args.serviceAccount);
  if (!sa) throw new HttpError(400, "This isn't a service account key file. In Google Cloud, IAM, Service accounts, open the account, Keys, Add key, JSON.");
  const c = await context.entities.StoreConnection.findFirst({ where: { id: args.id, userId: user.id }, select: { id: true } });
  if (!c) throw new HttpError(404, "No such connection.");
  let keys: ReturnType<typeof serverKeys> = null;
  try {
    keys = serverKeys();
  } catch {
    keys = null;
  }
  if (!keys) throw new HttpError(503, "This install can't store keys: its admin must set a valid ENCRYPTION_KEY and restart.");

  try {
    await token(sa, "https://www.googleapis.com/auth/playdeveloperreporting");
  } catch (e) {
    throw new HttpError(400, googleMessage(e, "auth"));
  }
  let packages: string[] = [];
  try {
    packages = (await playPackages(sa)).packages;
  } catch (e) {
    throw new HttpError(400, googleMessage(e, "apps"));
  }
  let warning: string | null = null;
  try {
    const tok = await token(sa, "https://www.googleapis.com/auth/devstorage.read_only");
    await getJson(`https://storage.googleapis.com/storage/v1/b/${bucket}/o?prefix=stats%2F&maxResults=1&fields=items(name)`, tok);
  } catch (e) {
    warning = googleMessage(e, "bucket");
  }
  if (!packages.length && !warning) warning = "Saved, but this service account sees no app on Google Play yet. Invite it in Play Console, Users and permissions.";

  const connection = await context.entities.StoreConnection.update({
    where: { id: c.id },
    data: {
      playSecret: encrypt(JSON.stringify(sa), keys.current, playSecretContext(c.id, user.id)),
      playBucket: bucket,
      status: "syncing",
      lastError: null,
    },
    select: PUBLIC_FIELDS,
  });
  await syncAppStoreSales.submit({ connectionId: c.id }, { singletonKey: c.id });
  return { connection, packages: packages.length, warning };
};

export const removePlayAccess: RemovePlayAccess<{ id: string }, PublicConnection> = async (rawArgs, context) => {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  const c = await context.entities.StoreConnection.findFirst({ where: { id, userId: user.id }, select: { id: true } });
  if (!c) throw new HttpError(404, "No such connection.");
  // The Play files and kept reviews go with the account; the next sync rebuilds the figures without Play.
  await context.entities.RawReport.deleteMany({ where: { connectionId: c.id, kind: { in: ["play", "play-reviews"] } } });
  const connection = await context.entities.StoreConnection.update({
    where: { id: c.id },
    data: { playSecret: null, playBucket: null, status: "syncing", lastError: null },
    select: PUBLIC_FIELDS,
  });
  await syncAppStoreSales.submit({ connectionId: c.id }, { singletonKey: c.id });
  return connection;
};

// ---------- Apple Ads (keyword popularity) ----------
function storeKeys() {
  let keys: ReturnType<typeof serverKeys> = null;
  try {
    keys = serverKeys();
  } catch {
    keys = null;
  }
  if (!keys) throw new HttpError(503, "This install can't store keys: its admin must set a valid ENCRYPTION_KEY and restart.");
  return keys;
}

// Step 1 (optional): this server makes a key pair. The private half is encrypted here and never leaves; the public half
// is shown, to paste into Apple Ads (Account settings, API).
export const startAdsKey: StartAdsKey<{ id: string }, PublicConnection> = async (rawArgs, context) => {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  const c = await context.entities.StoreConnection.findFirst({ where: { id, userId: user.id }, select: { id: true } });
  if (!c) throw new HttpError(404, "No such connection.");
  const keys = storeKeys();
  const pair = newKeyPair();
  // A new key pair replaces any working key: its terms to aim for go too.
  await context.entities.RawReport.deleteMany({ where: { connectionId: c.id, kind: "ranks", key: "targets" } });
  return context.entities.StoreConnection.update({
    where: { id: c.id },
    data: { adsSecret: encrypt(JSON.stringify({ privateKey: pair.privateKey }), keys.current, adsSecretContext(c.id, user.id)), adsPublicKey: pair.publicKey, adsAccount: null },
    select: PUBLIC_FIELDS,
  });
};

const adsSchema = z.object({
  id: z.string().uuid(),
  clientId: z.string().trim().regex(/^SEARCHADS\.[0-9a-f-]{36}$/i, "The client ID looks like SEARCHADS.1234abcd-…"),
  teamId: z.string().trim().regex(/^SEARCHADS\.[0-9a-f-]{36}$/i, "The team ID looks like SEARCHADS.1234abcd-…"),
  keyId: z.string().trim().regex(/^[0-9a-f-]{36}$/i, "The key ID is a long id with dashes."),
  // Only when the key pair was made elsewhere; otherwise the one made by startAdsKey is used.
  privateKey: z.string().max(5000).optional(),
});

// Step 2: the ids Apple Ads gives for the public key (or a key made elsewhere). Checked with Apple before it is kept.
export const setAdsAccess: SetAdsAccess<z.infer<typeof adsSchema>, { connection: PublicConnection; account: string }> = async (rawArgs, context) => {
  const user = requireUser(context);
  const args = ensureArgsSchemaOrThrowHttpError(adsSchema, rawArgs);
  const c = await context.entities.StoreConnection.findFirst({ where: { id: args.id, userId: user.id }, select: { id: true, adsSecret: true } });
  if (!c) throw new HttpError(404, "No such connection.");
  const keys = storeKeys();
  let privateKey: string | null = null;
  if (args.privateKey?.trim()) {
    privateKey = readPrivateKey(args.privateKey);
    if (!privateKey) throw new HttpError(400, "This isn't an Apple Ads private key: paste the whole .pem file (BEGIN EC PRIVATE KEY or BEGIN PRIVATE KEY), a P-256 key.");
  } else if (c.adsSecret) {
    try {
      privateKey = JSON.parse(decrypt(c.adsSecret, keys.all, adsSecretContext(c.id, user.id))).privateKey ?? null;
    } catch {
      privateKey = null;
    }
  }
  if (!privateKey) throw new HttpError(400, "Make a key first (Make a key pair), or paste the private key of the one you made.");

  const creds = { privateKey, clientId: args.clientId, teamId: args.teamId, keyId: args.keyId };
  let account: { id: string; name: string } | undefined;
  try {
    account = (await new AdsClient(creds).accounts())[0];
  } catch (e) {
    const status = e instanceof AdsError ? e.status : 0;
    throw new HttpError(
      400,
      status === 400 || status === 401
        ? "Apple Ads refused this key: check the three ids, and that the public key pasted in Apple Ads is the one shown here."
        : "Apple Ads did not answer. Try again in a few minutes.",
    );
  }
  if (!account) throw new HttpError(400, "This key works but reads no Apple Ads account. Give its user a role on the account (API Read Only is enough).");

  // The list of the previous key (maybe another Apple Ads account) is redone by the job submitted below.
  await context.entities.RawReport.deleteMany({ where: { connectionId: c.id, kind: "ranks", key: "targets" } });
  const connection = await context.entities.StoreConnection.update({
    where: { id: c.id },
    data: {
      adsSecret: encrypt(JSON.stringify({ ...creds, accountId: account.id }), keys.current, adsSecretContext(c.id, user.id)),
      adsAccount: `${account.name || "Apple Ads"} (${account.id})`,
      // A key made elsewhere: no public key of ours to show.
      ...(args.privateKey?.trim() ? { adsPublicKey: null } : {}),
    },
    select: PUBLIC_FIELDS,
  });
  // The terms to aim for are computed by the ranks job: run it now instead of at the next hour.
  await trackRankings.submit({ connectionId: c.id });
  return { connection, account: connection.adsAccount ?? "" };
};

export const removeAdsAccess: RemoveAdsAccess<{ id: string }, PublicConnection> = async (rawArgs, context) => {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  const c = await context.entities.StoreConnection.findFirst({ where: { id, userId: user.id }, select: { id: true } });
  if (!c) throw new HttpError(404, "No such connection.");
  // The terms to aim for came from Apple Ads: they go with the key.
  await context.entities.RawReport.deleteMany({ where: { connectionId: c.id, kind: "ranks", key: "targets" } });
  return context.entities.StoreConnection.update({
    where: { id: c.id },
    data: { adsSecret: null, adsPublicKey: null, adsAccount: null },
    select: PUBLIC_FIELDS,
  });
};

// ---------- AdMob (ad revenue) ----------
// OAuth only (see admob.ts for the flow and why the code is accepted by a logged-in action, not by a callback).

function admobOrThrow() {
  const client = admobClient();
  if (!client) throw new HttpError(503, "AdMob isn't set up on this install: its admin must add ADMOB_CLIENT_ID and ADMOB_CLIENT_SECRET and restart.");
  return client;
}

// Google's revoke withdraws the whole grant (this Google user, this OAuth client), so every token given for it stops
// working. Skipped while another key of the same user still reads the same AdMob account (it shares that grant).
async function revokeAdmob(secret: string, connectionId: string, userId: string) {
  try {
    const self = await prisma.storeConnection.findUnique({ where: { id: connectionId }, select: { admobAccount: true } });
    const pub = String(self?.admobAccount ?? "").split(" ")[0];
    if (pub) {
      const shared = await prisma.storeConnection.count({
        where: { userId, id: { not: connectionId }, admobSecret: { not: null }, OR: [{ admobAccount: pub }, { admobAccount: { startsWith: `${pub} ` } }] },
      });
      if (shared) return;
    }
    const keys = serverKeys();
    if (!keys) return;
    const { refreshToken } = JSON.parse(decrypt(secret, keys.all, admobSecretContext(connectionId, userId)));
    if (refreshToken) await revoke(refreshToken);
  } catch {
    // The token can't be read any more: nothing to withdraw from here (the person can at myaccount.google.com).
  }
}

// Step 1: the address of Google's consent screen for this connection. The browser goes there.
export const startAdmob: StartAdmob<{ id: string }, { url: string }> = async (rawArgs, context) => {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  const client = admobOrThrow();
  const keys = storeKeys();
  const c = await context.entities.StoreConnection.findFirst({ where: { id, userId: user.id }, select: { id: true } });
  if (!c) throw new HttpError(404, "No such connection.");
  const state = signState({ connectionId: c.id, userId: user.id }, keys.current);
  return { url: consentUrl({ client, redirect: redirectUri(config.frontendUrl), state }) };
};

const finishAdmobSchema = z.object({ code: z.string().min(10).max(2000), state: z.string().min(20).max(600) });

// Step 2: Google sent the browser back with a code. Accepted only for the user who started (the state says who), then
// exchanged for a refresh token, checked by reading the AdMob account, and saved encrypted.
export const finishAdmob: FinishAdmob<z.infer<typeof finishAdmobSchema>, { connection: PublicConnection; account: string }> = async (rawArgs, context) => {
  const user = requireUser(context);
  const args = ensureArgsSchemaOrThrowHttpError(finishAdmobSchema, rawArgs);
  const client = admobOrThrow();
  const keys = storeKeys();
  const st = readState(args.state, keys.all);
  if (!st || st.userId !== user.id) throw new HttpError(400, "This AdMob sign-in link is expired or was started from another account. Start again from Connections.");
  const c = await context.entities.StoreConnection.findFirst({ where: { id: st.connectionId, userId: user.id }, select: { id: true, admobSecret: true } });
  if (!c) throw new HttpError(404, "No such connection.");
  let refreshToken: string;
  try {
    ({ refreshToken } = await exchangeCode({ client, code: args.code, redirect: redirectUri(config.frontendUrl) }));
  } catch (e) {
    const code = (e as { code?: string })?.code;
    throw new HttpError(400, code === "scope"
      ? "Google didn't give access to AdMob: tick the AdMob box on Google's screen. Start again from Connections."
      : "Google refused this sign-in (it may have been used already or be too old). Start again from Connections.");
  }
  // A failed connection gives back the new token only when no key of this user reads AdMob yet: the same Google login
  // shares one grant, and revoking it would cut the keys already connected.
  const dropToken = async () => {
    const inUse = await context.entities.StoreConnection.count({ where: { userId: user.id, admobSecret: { not: null } } });
    if (!inUse) await revoke(refreshToken);
  };
  let account: { publisherId: string; name: string } | undefined;
  try {
    account = (await listAccounts(await accessToken({ client, refreshToken })))[0];
  } catch (e) {
    await dropToken();
    throw new HttpError(502, (e as { status?: number })?.status === 403
      ? "This Google account signs in but AdMob refused it. Use the Google account of your AdMob account (or one invited to it)."
      : "AdMob didn't answer. Try again in a few minutes.");
  }
  if (!account) {
    await dropToken();
    throw new HttpError(400, "This Google account has no AdMob account. Sign in with the one you use in AdMob.");
  }
  const label = `${account.publisherId}${account.name ? ` · ${account.name.slice(0, 60)}` : ""}`;
  // Connected again: the old token is not revoked (same Google user and client means same grant: revoking it would
  // kill the new token too); it is just replaced. The old AdMob figures are rebuilt with the new one.
  await context.entities.RawReport.deleteMany({ where: { connectionId: c.id, kind: "admob" } });
  const connection = await context.entities.StoreConnection.update({
    where: { id: c.id },
    data: {
      admobSecret: encrypt(JSON.stringify({ refreshToken, publisherId: account.publisherId }), keys.current, admobSecretContext(c.id, user.id)),
      admobAccount: label,
      status: "syncing",
      lastError: null,
    },
    select: PUBLIC_FIELDS,
  });
  await syncAppStoreSales.submit({ connectionId: c.id }, { singletonKey: c.id });
  return { connection, account: label };
};

export const removeAdmobAccess: RemoveAdmobAccess<{ id: string }, PublicConnection> = async (rawArgs, context) => {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(idSchema, rawArgs);
  const c = await context.entities.StoreConnection.findFirst({ where: { id, userId: user.id }, select: { id: true, admobSecret: true } });
  if (!c) throw new HttpError(404, "No such connection.");
  if (c.admobSecret) await revokeAdmob(c.admobSecret, c.id, user.id);
  await context.entities.RawReport.deleteMany({ where: { connectionId: c.id, kind: "admob" } });
  const connection = await context.entities.StoreConnection.update({
    where: { id: c.id },
    data: { admobSecret: null, admobAccount: null, status: "syncing", lastError: null },
    select: PUBLIC_FIELDS,
  });
  await syncAppStoreSales.submit({ connectionId: c.id }, { singletonKey: c.id });
  return connection;
};

export type DownloadsOutput = {
  dates: string[];
  total: number[];
  apps: { appleId: string; title: string; units: number; series: number[] }[];
};

const downloadsSchema = z.object({ days: z.union([z.literal(30), z.literal(90)]) });

// First-time downloads per day over every connected key of this user, per app.
export const getDownloads: GetDownloads<{ days: 30 | 90 }, DownloadsOutput> = async (rawArgs, context) => {
  const user = requireUser(context);
  const { days } = ensureArgsSchemaOrThrowHttpError(downloadsSchema, rawArgs);
  const dates = reportDates(new Date(), days);
  const rows = await context.entities.SalesDay.findMany({
    where: { connection: { userId: user.id }, date: { gte: dates[0]! } },
    select: { date: true, appleId: true, title: true, units: true },
  });
  const index = new Map(dates.map((d, i) => [d, i]));
  const total = dates.map(() => 0);
  const apps = new Map<string, DownloadsOutput["apps"][number]>();
  for (const r of rows) {
    const i = index.get(r.date);
    if (i === undefined) continue;
    total[i]! += r.units;
    let a = apps.get(r.appleId);
    if (!a) apps.set(r.appleId, (a = { appleId: r.appleId, title: r.title, units: 0, series: dates.map(() => 0) }));
    a.units += r.units;
    a.series[i]! += r.units;
  }
  return { dates, total, apps: [...apps.values()].sort((x, y) => y.units - x.units) };
};

// The dashboard's figures for one of the user's connections (the first one when none is named): every metric by day
// and dimension, as the sync job last built them. null until the first sync is done.
const factsSchema = z.object({ connectionId: z.string().uuid().optional() }).optional();
// factsJson: the plain JSON object the sync job stored (see asc/report.ts buildFacts), as JSON text. The object is
// several hundred kB: read from a database far from this server and serialized as an object it took long enough
// for the browser to give up (10 s). The text of each connection's latest figures is kept in memory, so a load only
// asks the database which version is current.
type FactsOutput = { connectionId: string; label: string; generatedAt: Date; factsJson: string } | null;
const factsText = new Map<string, { at: number; json: string }>();
const FACTS_CACHE_MAX = 50; // about 700 kB each for a real account
// Run at boot (server/setup.ts): reads the latest figures of the most recently synced connections into memory, so the
// first dashboard load after a deploy does not wait on the database for several hundred kB.
export async function warmFactsCache() {
  const rows = await prisma.connectionFacts.findMany({ orderBy: { generatedAt: "desc" }, take: FACTS_CACHE_MAX, select: { connectionId: true, generatedAt: true, data: true } });
  for (const r of rows.reverse()) factsText.set(r.connectionId, { at: r.generatedAt.getTime(), json: JSON.stringify(r.data) });
  return rows.length;
}
export const getDashboardFacts: GetDashboardFacts<{ connectionId?: string } | undefined, FactsOutput> = async (rawArgs, context) => {
  const user = requireUser(context);
  const args = ensureArgsSchemaOrThrowHttpError(factsSchema, rawArgs);
  const head = await context.entities.ConnectionFacts.findFirst({
    where: { connection: { userId: user.id, ...(args?.connectionId ? { id: args.connectionId } : {}) } },
    orderBy: { connection: { createdAt: "asc" } },
    select: { connectionId: true, generatedAt: true, connection: { select: { label: true } } },
  });
  if (!head) return null;
  const at = head.generatedAt.getTime();
  let hit = factsText.get(head.connectionId);
  if (!hit || hit.at !== at) {
    const row = await context.entities.ConnectionFacts.findUnique({ where: { connectionId: head.connectionId }, select: { generatedAt: true, data: true } });
    if (!row) return null;
    hit = { at: row.generatedAt.getTime(), json: JSON.stringify(row.data) };
    factsText.delete(head.connectionId);
    if (factsText.size >= FACTS_CACHE_MAX) factsText.delete(factsText.keys().next().value!);
    factsText.set(head.connectionId, hit);
  }
  return { connectionId: head.connectionId, label: head.connection.label, generatedAt: new Date(hit.at), factsJson: hit.json };
};

// Euro exchange rates for the dashboard's display currency (Settings, Appearance): the rates the sync job last
// fetched for this user's App Store figures (asc/report.ts fx), cut to the currencies the picker offers.
export const FX_CODES = ["EUR", "USD", "GBP", "JPY", "CHF", "CAD", "AUD", "NZD", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "TRY", "BRL", "MXN", "INR", "CNY", "HKD", "SGD", "KRW", "ZAR", "AED", "SAR", "MAD", "ILS"] as const;
type FxOutput = { rates: Record<string, number>; at: Date | null };
export const getFxRates: GetFxRates<void, FxOutput> = async (_args, context) => {
  const user = requireUser(context);
  const row = await context.entities.RawReport.findFirst({
    where: { kind: "fx", key: "eur", connection: { userId: user.id } },
    orderBy: { fetchedAt: "desc" },
    select: { text: true, fetchedAt: true },
  });
  const rates: Record<string, number> = { EUR: 1 };
  try {
    const all = row ? JSON.parse(row.text) : {};
    for (const c of FX_CODES) if (typeof all[c] === "number" && all[c] > 0) rates[c] = all[c];
  } catch {
    // Unreadable rates: euros only.
  }
  return { rates, at: row?.fetchedAt ?? null };
};

// The alerts and weekly summaries of the same connection getDashboardFacts picks (the dashboard's Opportunities
// view). Lists are empty until the second sync: the first one only records the baseline.
type AlertsOutput = { alerts: any[]; weekly: any[] } | null;
export const getDashboardAlerts: GetDashboardAlerts<{ connectionId?: string } | undefined, AlertsOutput> = async (rawArgs, context) => {
  const user = requireUser(context);
  const args = ensureArgsSchemaOrThrowHttpError(factsSchema, rawArgs);
  const row = await context.entities.ConnectionFacts.findFirst({
    where: { connection: { userId: user.id, ...(args?.connectionId ? { id: args.connectionId } : {}) } },
    orderBy: { connection: { createdAt: "asc" } },
    select: { alerts: true, weekly: true },
  });
  if (!row) return null;
  return { alerts: Array.isArray(row.alerts) ? (row.alerts as any[]) : [], weekly: Array.isArray(row.weekly) ? (row.weekly as any[]) : [] };
};
