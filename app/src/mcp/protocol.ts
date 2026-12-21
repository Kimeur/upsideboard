// @ts-nocheck
// Model Context Protocol over Streamable HTTP, stateless, tools only, plain JSON answers (no SSE stream).
// Speaks both eras of the protocol on one endpoint:
// - 2026-07-28: no handshake; each POST carries its version (MCP-Protocol-Version header and params._meta),
//   server/discover describes the server.
// - 2025-11-25 and older: initialize, then notifications/initialized; no session id is minted (stateless).
// Pure: the HTTP handler (operations.ts) checks the key, then hands the parsed body and headers here.
// No relative imports (the tests load this file with Node's type stripping).

export const LATEST = "2026-07-28";
export const SUPPORTED = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"];
const LEGACY_DEFAULT = "2025-11-25";
const META_VERSION = "io.modelcontextprotocol/protocolVersion";

export const SERVER_INFO = { name: "upsideboard", title: "Upsideboard", version: "1.0.0" };
export const INSTRUCTIONS =
  "Upsideboard holds the App Store Connect figures (and Google Play and RevenueCat when connected) of the user's apps. " +
  "Start with list_apps, then get_metrics for trends, get_breakdown to see where downloads or revenue come from, " +
  "get_alerts for what changed, and get_live_events for today's purchases. For what to work on: get_opportunities (the " +
  "dashboard's Opportunities, each with a ready-to-paste prompt), get_keyword_opportunities, get_keyword_rankings, " +
  "get_keyword_targets, and explore_keyword to check any search term live. Everything is read-only.";

const header = (headers, name) => {
  const v = headers?.[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
};

const error = (status, id, code, message, data) => ({
  status,
  body: { jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data !== undefined ? { data } : {}) } },
});
const result = (id, value) => ({ status: 200, body: { jsonrpc: "2.0", id, result: value } });

// Turns one POSTed JSON-RPC message into { status, body } (body undefined: answer 202 with nothing).
// tools: { list: () => Tool[], has: (name) => boolean, call: async (name, args) => CallToolResult }.
export async function handleMessage(msg, headers, tools) {
  if (Array.isArray(msg)) return error(400, null, -32600, "Batches are not supported: send one JSON-RPC message per request.");
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    // A response from the client (it has no method): nothing to do with it.
    if (msg && typeof msg === "object" && msg.jsonrpc === "2.0" && ("result" in msg || "error" in msg)) return { status: 202 };
    return error(400, msg?.id, -32600, "Invalid JSON-RPC message.");
  }
  const isNotification = !("id" in msg) || msg.id === null || msg.id === undefined;
  if (isNotification) return { status: 202 };
  const { id, method } = msg;
  const params = msg.params && typeof msg.params === "object" ? msg.params : {};

  const headerVersion = header(headers, "mcp-protocol-version");
  const metaVersion = params._meta?.[META_VERSION];
  if (headerVersion && metaVersion && headerVersion !== metaVersion)
    return error(400, id, -32020, "The MCP-Protocol-Version header does not match params._meta.");
  // initialize negotiates its version below; every other request must name one we speak (or none: older clients).
  const version = method === "initialize" ? undefined : headerVersion ?? metaVersion;
  if (version && !SUPPORTED.includes(version))
    return error(400, id, -32022, `Unsupported protocol version ${version}.`, { supported: SUPPORTED, requested: version });
  const modern = version === LATEST;

  switch (method) {
    case "initialize": {
      const asked = params.protocolVersion;
      // Only the handshake eras: a 2026-07-28 client does not send initialize.
      const legacy = SUPPORTED.filter((v) => v !== LATEST);
      return result(id, {
        protocolVersion: legacy.includes(asked) ? asked : LEGACY_DEFAULT,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "server/discover":
      return result(id, {
        resultType: "complete",
        supportedVersions: SUPPORTED,
        capabilities: { tools: {} },
        instructions: INSTRUCTIONS,
        _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO },
      });
    case "ping":
      return result(id, modern ? { resultType: "complete" } : {});
    case "tools/list":
      if (params.cursor !== undefined) return error(modern ? 400 : 200, id, -32602, "Invalid cursor.");
      return result(id, { tools: tools.list(), ...(modern ? { resultType: "complete" } : {}) });
    case "tools/call": {
      const name = params.name;
      if (typeof name !== "string" || !tools.has(name)) return error(modern ? 400 : 200, id, -32602, `Unknown tool: ${String(name)}`);
      const out = await tools.call(name, params.arguments);
      return result(id, { ...out, ...(modern ? { resultType: "complete" } : {}) });
    }
    default:
      return error(modern ? 404 : 200, id, -32601, `Method not found: ${method}`);
  }
}

// A tool's value as a CallToolResult: structured, plus the same JSON as text for clients that only read text.
export function toolResult(value) {
  const clean = JSON.parse(JSON.stringify(value)); // drops undefined fields
  return { content: [{ type: "text", text: JSON.stringify(clean) }], structuredContent: clean };
}
export function toolError(message) {
  return { content: [{ type: "text", text: message }], isError: true };
}
