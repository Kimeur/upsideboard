import { action, api, query, type Spec } from "@wasp.sh/spec";

import { createMcpKey, deleteMcpKey, getMcpKey, mcpDelete, mcpEndpoint, mcpGet } from "./operations" with { type: "ref" };

// The account's MCP server for AI assistants (/api/mcp behind nginx), authenticated by a key made on the Account page.
export const mcpSpec: Spec = [
  api("POST", "/mcp", mcpEndpoint, {
    auth: false,
    entities: ["McpKey", "StoreConnection", "ConnectionFacts", "LiveHook", "LiveEvent", "RawReport"],
  }),
  api("GET", "/mcp", mcpGet, { auth: false }),
  api("DELETE", "/mcp", mcpDelete, { auth: false }),
  query(getMcpKey, { entities: ["McpKey"] }),
  action(createMcpKey, { entities: ["McpKey"] }),
  action(deleteMcpKey, { entities: ["McpKey"] }),
];
