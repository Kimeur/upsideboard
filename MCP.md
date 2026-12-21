# Upsideboard MCP server

Upsideboard has a [Model Context Protocol](https://modelcontextprotocol.io) server, so an AI assistant (Claude Code, Claude Desktop, Cursor, VS Code, ...) can read the figures of your apps and answer questions such as "which country lost downloads last week?", "how many trials converted this month?" or "what should I work on today?".

- **Address:** `https://upsideboard.com/api/mcp` (self-hosted: `<PUBLIC_URL>/api/mcp`).
- **Transport:** Streamable HTTP, stateless, JSON answers. Protocol versions 2026-07-28, 2025-11-25, 2025-06-18 and 2025-03-26.
- **Authentication:** a personal key, sent as `Authorization: Bearer ub_mcp_...`. Make it on the Account page; it is shown once. Making a new key replaces the old one, and deleting it cuts access at once.
- **Read-only:** no tool changes your data. Each key reads only its owner's connections. `explore_keyword` is the only tool that asks Apple live (App Store search, and Apple Ads with your Apple Ads key when one is connected), like the Explorer page: it shares that page's limits (120 lookups a minute, 4 at a time per account) and fills the server's shared App Store search cache, but it does not add the term to your own record of looked-up terms.

## Tools

| Tool | What it returns |
| --- | --- |
| `list_apps` | Your store connections and their apps: ids, names, business model, subscribers, trials, world rating, data freshness. Call it first. |
| `get_metrics` | Impressions, page views, downloads, sessions, crashes, proceeds, purchases, trials, conversions, cancellations, refunds... by day, week, month or in total, for one app or all. |
| `get_breakdown` | One metric split by country, traffic source, device, page type, referrer, app version, in-app product or product page, with shares. |
| `get_alerts` | Spikes, drops, rating and ranking moves found after each sync, and the weekly summaries. |
| `get_live_events` | Real-time purchases from the RevenueCat webhook, with counts and estimated proceeds by kind. |
| `get_opportunities` | The Opportunities page: for each app, what would bring the most downloads or revenue over a period, biggest first, each with its figure, next step, estimated gain and a ready-to-paste prompt. |
| `get_keyword_opportunities` | The Keyword opportunities panel: the search terms each app can still win per country, where to put them (start of the name, subtitle, keyword field), a prompt for each, and the terms set aside with the reason. |
| `get_keyword_rankings` | Tracked App Store search rankings: today's rank, the rank 7 days ago, places gained or lost, best rank, 30-day move, unstable terms, and a summary. |
| `get_keyword_targets` | Terms to aim for: the most frequent searches in each app's niche (Apple Ads), with popularity, competition, your rank and a verdict. Needs an Apple Ads key. |
| `explore_keyword` | The Explorer: any term compared across up to 5 countries, looked up live: popularity, verdict, names that start with the term, the #1 app, difficulty, your ranks, the first ten apps, suggestions and related searches. |

The opportunity tools return the same items, figures and wording as the dashboard: the server runs the dashboard's own rules (`app/src/shared/opportunities.js`) on the same figures and keyword files.

### Arguments

| Tool | Arguments (all optional unless marked) |
| --- | --- |
| `list_apps` | none |
| `get_metrics` | `connection_id`, `app` (id or name), `metrics` (list), `from`, `to` (YYYY-MM-DD), `interval` (`day`, `week`, `month`, `total`; default `week`), `by_app` |
| `get_breakdown` | `dimension` (required: `country`, `source`, `device`, `page_type`, `referrer`, `version`, `product`, `product_page`), `metric`, `connection_id`, `app`, `from`, `to`, `limit` (default 20) |
| `get_alerts` | `connection_id`, `level` (`high`, `medium`, `good`, `info`), `limit` (default 50), `weeks` (default 2) |
| `get_live_events` | `days` (default 7), `limit` (default 50) |
| `get_opportunities` | `connection_id`, `app` (with one app, the answer adds `prompt_all`, one prompt for all its items), `period` (`1d`, `7d`, `30d`, `90d`, `tw`, `lw`, `tm`, `lm`, `all`; default `30d`, as on the page), or a custom `from` / `to` |
| `get_keyword_opportunities` | `app` (with one app, the answer adds `prompt_all`), `limit` (terms per app, default 6 as on the page, at most 50). Covers the apps of every connection; at most 20 set-aside terms per app are listed, with the count of the others. |
| `get_keyword_rankings` | `app`, `country` (e.g. `US`), `filter` (`all`, `top10`, `mid` = 11 to 50, `far` = beyond 50 or not ranked, `moving`), `term` (text it contains), `history` (add the last 30 days), `limit` (default 50) |
| `get_keyword_targets` | `app`, `country`, `verdict` (`top` = Target and Possible, the default; `Target`, `Possible`, `Hard`, `Brand`, `To check`, `all`), `term`, `limit` (default 50) |
| `explore_keyword` | `term` (required, 2 to 60 characters), `countries` (up to 5 storefront codes, against 10 on the page, so the answer comes back within a minute: Apple is asked about 3 seconds apart; default `["US"]`; China is not offered) |

### Every day with an assistant

- "Call get_opportunities and handle the first high-impact item for my app": each item carries a `prompt` written for the app's work session (what was found, the advice, and the rules: check at the source, ask before changing prices or submitting to Apple, end with the figure to watch).
- "Which keywords did I lose this week?": `get_keyword_rankings` with `filter: "moving"`.
- "Which terms should go in my subtitle in the UK?": `get_keyword_opportunities`, then `explore_keyword` with `countries: ["GB"]` to check one live.
- "Is 'habit tracker' winnable in Germany, France and Japan?": `explore_keyword` with `term: "habit tracker"` and `countries: ["DE", "FR", "JP"]`.

A `get_opportunities` item looks like this (shortened):

```json
{
  "title": "Few trials started",
  "impact": "High",
  "evidence": "336 downloads, 7 trials: 2.1%, benchmark 8% to 15%",
  "action": "Show the offer right after the first useful moment in the app, with the free trial as the main button.",
  "estimated_gain": { "value": 20, "unit": "trials", "when": "if 8% of downloads start a trial", "how": "336 downloads × 8% = 27 trials, minus the current 7." },
  "dashboard_view": "Monetization",
  "prompt": "App: Notes (App Store ID 111).\nPeriod analyzed: last 30 days.\n\nOpportunity: Few trials started\nFinding: ..."
}
```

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
