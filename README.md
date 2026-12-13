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
  <em>Early access: the connected dashboard is being built in this repository. Today an install gives you accounts, an admin page, the demo and three free ASO tools.</em>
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

The first three screenshots come from the dashboard its author runs on their own live apps (interface in French). That dashboard is what Upsideboard is being built from; the connected part is not in this repository yet. The demo uses made-up apps and figures.

# Intro

What Upsideboard does once the connected dashboard lands here (it runs today on its author's own apps, as in the screenshots):

- **All your apps on one board.** Impressions, page views, downloads, trials, paying users and revenue, per app and all together, iOS and Android.
- **The funnel, step by step.** From impression to payment, each app compared with your other apps and with market benchmarks, so the weak step stands out.
- **Upsides, ranked.** Each leak is sized in people lost per month and comes with what to change, written as a prompt you can hand to your coding agent.
- **Keywords.** Tracked positions in every country, terms close to the top 10, free terms nobody ranks for yet.
- **Releases on the curve.** Versions, name changes and in-app events marked on every chart, to see what moved the numbers.
- **Ask your AI assistant.** An MCP server lets Claude, Cursor and other assistants read your figures, alerts and live purchases ([MCP.md](MCP.md)).
- **Your keys stay yours.** Self-hosted, your App Store Connect, Google Play and RevenueCat keys and data will never leave your server.

### Where it stands today

Upsideboard is in early access. An install today gives you accounts (invite-only, email confirmation, password reset), an admin page, the demo board and three free ASO tools ([name checker](https://upsideboard.com/tools/app-store-name-checker/), [keyword field builder](https://upsideboard.com/tools/keyword-field-builder/), [funnel leak finder](https://upsideboard.com/tools/funnel-leak-finder/)). The connected dashboard arrives here through normal updates.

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
