# Upsideboard MCP server

Upsideboard has a [Model Context Protocol](https://modelcontextprotocol.io) server, so an AI assistant (Claude Code, Claude Desktop, Cursor, VS Code, ...) can read the figures of your apps and answer questions such as "which country lost downloads last week?" or "how many trials converted this month?".

- **Address:** `https://upsideboard.com/api/mcp` (self-hosted: `<PUBLIC_URL>/api/mcp`).
- **Transport:** Streamable HTTP, stateless, JSON answers. Protocol versions 2026-07-28, 2025-11-25, 2025-06-18 and 2025-03-26.
- **Authentication:** a personal key, sent as `Authorization: Bearer ub_mcp_...`. Make it on the Account page; it is shown once. Making a new key replaces the old one, and deleting it cuts access at once.
- **Status:** the server is in; the Account page section that makes the key comes in the next update. Until then no key exists and every call gets 401.
- **Read-only:** no tool changes anything. Each key reads only its owner's connections.

## Tools

| Tool | What it returns |
| --- | --- |
| `list_apps` | Your store connections and their apps: ids, names, business model, subscribers, trials, world rating, data freshness. Call it first. |
| `get_metrics` | Impressions, page views, downloads, sessions, crashes, proceeds, purchases, trials, conversions, cancellations, refunds... by day, week, month or in total, for one app or all. |
| `get_breakdown` | One metric split by country, traffic source, device, page type, referrer, app version, in-app product or product page, with shares. |
| `get_alerts` | Spikes, drops, rating and ranking moves found after each sync, and the weekly summaries. |
| `get_live_events` | Real-time purchases from the RevenueCat webhook, with counts and estimated proceeds by kind. |

## Connect an assistant

Claude Code:

```bash
claude mcp add --transport http upsideboard https://upsideboard.com/api/mcp --header "Authorization: Bearer ub_mcp_YOUR_KEY"
```

Cursor (`~/.cursor/mcp.json`) and other clients that take a URL and headers:

```json
{
  "mcpServers": {
    "upsideboard": {
      "url": "https://upsideboard.com/api/mcp",
      "headers": { "Authorization": "Bearer ub_mcp_YOUR_KEY" }
    }
  }
}
```

Clients that only connect with OAuth (no custom header) are not supported yet.

Keep the key secret: anyone who has it can read your figures. If it leaks, make a new one on the Account page.
