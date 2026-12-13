<p align="center">
  <a href="https://upsideboard.com/" target="_blank">
    <img alt="Upsideboard logo" src="app/public/logo-512.png" width="96" />
  </a>
</p>

<h1 align="center">Upsideboard</h1>

<p align="center">
  <a href="https://opensource.org/license/agpl-v3"><img src="https://img.shields.io/badge/License-AGPL%203.0-blue.svg" alt="License: AGPL-3.0"></a>
  <a href="SELF_HOSTING.md"><img src="https://img.shields.io/badge/self--hosted-Docker%20Compose-2496ED.svg" alt="Self-hosted with Docker Compose"></a>
  <a href="https://github.com/Kimeur/upsideboard/stargazers"><img src="https://img.shields.io/github/stars/Kimeur/upsideboard?style=flat" alt="GitHub stars"></a>
</p>

<div align="center">
  <strong>
    This GitHub repository contains the open-source, self-hosted edition of <a href="https://upsideboard.com">Upsideboard</a>.
    Upsideboard is also available as Upsideboard Cloud, a fully managed service at upsideboard.com.
  </strong>
</div>

<p align="center">
  <br />
  One dashboard for every app you ship: App Store Connect, Google Play and RevenueCat side by side,
  with the leaks in each funnel ranked and the fix written for you.
  <br />
  <em>Early access: connect your App Store Connect key and the dashboard fills with your own apps. Google Play, Apple Ads, RevenueCat and an MCP server for AI assistants come on top.</em>
  <br />
</p>

<p align="center">
  <a href="https://upsideboard.com"><strong>Upsideboard Cloud</strong></a>
  ·
  <a href="SELF_HOSTING.md"><strong>Self-hosting guide »</strong></a>
  ·
  <a href="https://upsideboard.com/demo/">Live demo</a>
  ·
  <a href="https://upsideboard.com/tools/">Free ASO tools</a>
</p>

<p align="center"><strong>Built to read your data from:</strong> App Store Connect · Google Play Console · RevenueCat</p>

<br />

<p align="center">
  <img alt="Upsideboard overview: impressions, page views, downloads, trials and revenue for every app, the funnel from impression to payment, and the actions that convert" src=".github/assets/overview.jpg" />
</p>

## ✨ Features

| Every app on one board | Every release on the curve |
| --- | --- |
| ![Overview with KPIs, funnel and ranked actions](.github/assets/overview.jpg) | ![Downloads over time with versions, renames and in-app events marked](.github/assets/timeline.jpg) |
| **Keywords you rank for, in every country** | **Try it with sample apps** |
| ![Tracked keyword positions, movers and free targets](.github/assets/keywords.jpg) | ![The public demo with seven made-up apps](.github/assets/demo.jpg) |

The first three screenshots come from the dashboard its author runs on their own live apps (interface in French); the connected dashboard in this repository is that dashboard, in English. The demo uses made-up apps and figures.

# Intro

What an install does once you connect your stores:

- **All your apps on one board.** Impressions, page views, downloads, sessions, crashes, trials, conversions and proceeds, per app and all together, iOS and Android, up to six months back. A sync runs every four hours. Impressions, page views, sessions and crashes come from Apple's Analytics reports, which start a day or two after an Admin key asks for them; Admin is also the only key role that reads in-app events, custom product pages and product page tests (see [SELF_HOSTING.md](SELF_HOSTING.md#connect-your-stores)).
- **The funnel, step by step.** From impression to payment, each app compared with your other apps and with market benchmarks, so the weak step stands out.
- **Upsides, ranked.** The Opportunities view sizes each leak and writes what to change as a prompt you can hand to your coding agent.
- **Alerts and a weekly summary.** Download spikes and drops, rating and ranking moves, crash days, revenue coming back after quiet days: on the board and by email (you can turn the email off).
- **Live purchases.** Trials, subscriptions, renewals and refunds as they happen, from a RevenueCat webhook.
- **Keywords.** Daily positions for the terms in each app's name, in the countries of its App Store languages, terms close to the top 10, and a keyword explorer; search popularity when you add an Apple Ads key.
- **Releases on the curve.** Versions, name changes and in-app events marked on the charts, to see what moved the numbers.
- **Ask your AI assistant.** An MCP server lets Claude, Cursor and other assistants read your figures; make its key on the Account page ([MCP.md](MCP.md)).
- **Your keys stay yours.** Self-hosted, your App Store Connect, Google Play and Apple Ads keys and your data stay on your server, encrypted at rest. RevenueCat sends its events to your server through a webhook; only a hash of its secret is kept.

### Where it stands today

Upsideboard is in early access. An install gives you invite-only accounts (email confirmation, password reset), an admin page, the **connected dashboard** (Overview, Live, Opportunities, Acquisition, App Store page and events, Engagement, Retention, Quality, Monetization, Countries, Keywords, Explorer, Store calendar, Apps), the demo board and three free ASO tools ([name checker](https://upsideboard.com/tools/app-store-name-checker/), [keyword field builder](https://upsideboard.com/tools/keyword-field-builder/), [funnel leak finder](https://upsideboard.com/tools/funnel-leak-finder/)).

Not there yet: sign-in with OAuth for claude.ai connectors, and ARM servers.

<p align="center">
  <img alt="The free App funnel leak finder tool" src=".github/assets/funnel-tool.jpg" width="720" />
</p>

## Tech Stack

- [Wasp](https://wasp.sh) 0.26 (full-stack framework), started from the [open-saas](https://github.com/wasp-lang/open-saas) template
- React 19, Vite, Tailwind
- Node.js 24
- Prisma, PostgreSQL 17
- nginx in the same image, prerendered public pages
- Docker Compose for self-hosting

## Quick Start

You need an x86_64 Linux server with Docker, an SMTP server and a domain.

```bash
git clone https://github.com/Kimeur/upsideboard.git
cd upsideboard
cp .env.example .env    # fill it in
docker compose up -d --build
```

The full guide (HTTPS with Caddy, trying it with a local mail catcher, updates, backups) is in [SELF_HOSTING.md](SELF_HOSTING.md). To work on the code, see [app/README.md](app/README.md).

## Upsideboard Cloud vs. open source

Choose [Upsideboard Cloud](https://upsideboard.com/) for a fully managed experience, or run the open-source edition on your own server. Both are the same product built from the same code: upsideboard.com only adds its own landing page, waitlist and analytics, in its own copy of `app/src/cloud/` (here that folder holds the self-hosted versions).

## Contributing

Issues and pull requests are welcome. First-time contributors sign a short [CLA](CLA.md) once; a bot asks on the pull request. See [CONTRIBUTING.md](CONTRIBUTING.md). Security problems go by email: [SECURITY.md](SECURITY.md).

## License

GNU Affero General Public License v3.0: [LICENSE](LICENSE). Third-party notices: [NOTICE](NOTICE).

Not affiliated with Apple, Google or RevenueCat.
