import { randomBytes } from "node:crypto";
import { HttpError } from "wasp/server";
import type { CreateMcpKey, DeleteMcpKey, GetMcpKey } from "wasp/server/operations";
import { exploreTerm, getKeywordTargets, getRankings } from "../keywords/operations";
import { hashSecret, isProduction, present } from "../live/events";
import { handleMessage, toolError, toolResult } from "./protocol";
import { hasTool, runTool, ToolError, TOOLS } from "./tools";

// The account's MCP server: POST /mcp (public as /api/mcp behind nginx). AI assistants (Claude Code, Claude Desktop,
// Cursor, ...) read the figures of the key owner's apps with it. The key is sent as `Authorization: Bearer ub_mcp_...`;
// the server keeps only its SHA-256, so it is shown once, when made. Read-only: no tool changes anything.

const KEY_PREFIX = "ub_mcp_";

function requireUser(context: { user?: { id: string } | null }) {
  if (!context.user) throw new HttpError(401, "Log in first.");
  return context.user;
}

// The site's own origin, the only browser origin allowed (MCP spec: validate Origin against DNS rebinding).
// Assistants call from outside a browser and send no Origin.
function allowedOrigin(): string | null {
  try {
    return new URL(process.env.WASP_WEB_CLIENT_URL ?? "").origin;
  } catch {
    return null;
  }
}

const rpcError = (code: number, message: string) => ({ jsonrpc: "2.0", id: null, error: { code, message } });

export const mcpEndpoint = async (req: any, res: any, context: any) => {
  const origin = req.headers?.origin;
  if (origin && origin !== allowedOrigin()) return res.status(403).json(rpcError(-32600, "Origin not allowed."));

  const auth = String(req.headers?.authorization ?? "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const key = token.startsWith(KEY_PREFIX)
    ? await context.entities.McpKey.findUnique({ where: { secretHash: hashSecret(token) }, select: { id: true, userId: true, lastUsedAt: true } })
    : null;
  if (!key) {
    // Same answer for a missing, unknown or revoked key.
    res.set("WWW-Authenticate", token ? 'Bearer realm="Upsideboard", error="invalid_token"' : 'Bearer realm="Upsideboard"');
    return res.status(401).json(rpcError(-32001, "Send an Upsideboard MCP key: Authorization: Bearer ub_mcp_... (Account page)."));
  }
  const userId: string = key.userId;
  // Last use, shown on the Account page; written at most every 10 minutes.
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 10 * 60e3)
    await context.entities.McpKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } }).catch(() => {});

  const store = accountStore(context.entities, userId);
  const tools = {
    list: () => TOOLS,
    has: hasTool,
    call: async (name: string, args: unknown) => {
      try {
        return toolResult(await runTool(name, args, store));
      } catch (e) {
        if (e instanceof ToolError) return toolError(e.message);
        console.error(`mcp ${name} (user ${userId}):`, (e as Error).message);
        return toolError("Upsideboard could not read this data just now. Try again in a minute.");
      }
    },
  };
  // express.json has parsed the body (a non-JSON body arrives as {}).
  const out: { status: number; body?: unknown } = await handleMessage(req.body, req.headers, tools);
  if (out.body === undefined) return res.status(out.status).end();
  return res.status(out.status).json(out.body);
};

// GET (the old SSE stream) and DELETE (old sessions): nothing to open or close on a stateless server.
const methodNotAllowed = (res: any) => {
  res.set("Allow", "POST");
  return res.status(405).json(rpcError(-32600, "This MCP server answers POST only (stateless Streamable HTTP)."));
};
// Wasp wants one function per api declaration.
export const mcpGet = async (_req: any, res: any, _context: any) => methodNotAllowed(res);
export const mcpDelete = async (_req: any, res: any, _context: any) => methodNotAllowed(res);

// What the tools may read, always filtered on the key owner. Each piece is loaded once per request.
function accountStore(entities: any, userId: string) {
  let conns: Promise<any[]> | null = null;
  const facts = new Map<string, Promise<any>>();
  // The Keywords view's own reads, run as the key owner: they filter on context.user.
  const asOwner = { user: { id: userId }, entities };
  let ranks: Promise<any> | null = null;
  let targets: Promise<any> | null = null;
  return {
    // Tracked positions and terms to aim for, merged over the owner's connections (getRankings, getKeywordTargets).
    ranks() {
      return (ranks ??= getRankings(undefined, asOwner as any));
    },
    targets() {
      return (targets ??= getKeywordTargets(undefined, asOwner as any));
    },
    // One Explorer lookup, with the page's per-account limits. Leaves the owner's record of looked-up terms unchanged.
    explore(term: string, country: string, waitMs = 0) {
      return exploreTerm(asOwner, { q: term, country }, { keep: false, waitMs });
    },
    connections() {
      conns ??= entities.StoreConnection.findMany({
        where: { userId },
        // Explicit fields: the encrypted keys never leave the database.
        select: { id: true, label: true, provider: true, status: true, lastSyncAt: true, playBucket: true },
        orderBy: { createdAt: "asc" },
      }).then((rows: any[]) =>
        rows.map(({ playBucket, lastSyncAt, ...c }) => ({ ...c, hasPlay: !!playBucket, lastSyncAt: lastSyncAt?.toISOString() ?? null })),
      );
      return conns!;
    },
    facts(connectionId: string) {
      if (!facts.has(connectionId))
        facts.set(
          connectionId,
          entities.ConnectionFacts.findFirst({ where: { connectionId, connection: { userId } }, select: { data: true } }).then(
            (r: any) => r?.data ?? null,
          ),
        );
      return facts.get(connectionId)!;
    },
    async alerts(connectionId: string) {
      const r = await entities.ConnectionFacts.findFirst({ where: { connectionId, connection: { userId } }, select: { alerts: true, weekly: true } });
      return { alerts: r?.alerts ?? [], weekly: r?.weekly ?? [] };
    },
    // Same rows as the Live page (getLiveFeed): production events only, proceeds in EUR.
    async live(days: number) {
      const hook = await entities.LiveHook.findUnique({ where: { userId }, select: { id: true } });
      if (!hook) return null;
      const rows = await entities.LiveEvent.findMany({
        where: {
          hookId: hook.id,
          eventAt: { gt: new Date(Date.now() - days * 864e5) },
          type: { not: "TEST" },
          OR: [{ environment: null }, { environment: { not: "SANDBOX" } }],
        },
        orderBy: { eventAt: "desc" },
        take: 2000,
      });
      const fxRow = await entities.RawReport.findFirst({
        where: { kind: "fx", key: "eur", connection: { userId } },
        orderBy: { fetchedAt: "desc" },
        select: { text: true },
      });
      let fx: Record<string, number> | null = null;
      try {
        fx = fxRow ? JSON.parse(fxRow.text) : null;
      } catch {
        fx = null;
      }
      return { events: rows.filter(isProduction).map((x: any) => present(x, fx)) };
    },
  };
}

export type McpKeyInfo = { prefix: string; createdAt: Date; lastUsedAt: Date | null } | null;

export const getMcpKey: GetMcpKey<void, McpKeyInfo> = async (_args, context) => {
  const user = requireUser(context);
  return context.entities.McpKey.findUnique({ where: { userId: user.id }, select: { prefix: true, createdAt: true, lastUsedAt: true } });
};

// Makes the key, or a new one (the old one stops working at once). Returned this once only.
export const createMcpKey: CreateMcpKey<void, { key: string }> = async (_args, context) => {
  const user = requireUser(context);
  const key = `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  const data = { secretHash: hashSecret(key), prefix: key.slice(0, KEY_PREFIX.length + 4), createdAt: new Date(), lastUsedAt: null };
  const save = () => context.entities.McpKey.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
  // Two clicks at once: the second upsert can lose the create race (unique userId); it then updates.
  await save().catch((e: any) => (e?.code === "P2002" ? save() : Promise.reject(e)));
  return { key };
};

export const deleteMcpKey: DeleteMcpKey<void, void> = async (_args, context) => {
  const user = requireUser(context);
  await context.entities.McpKey.deleteMany({ where: { userId: user.id } });
};
