# Self-hosting Upsideboard

Upsideboard is free software under the [GNU AGPL-3.0](LICENSE). You can run it on your own server: your store keys and data stay on it. upsideboard.com runs the same code.

## What you get today

Upsideboard is in early access. A self-hosted install gives you:

- accounts (email and password, confirmation email, password reset), invite-only;
- the account page and the admin page (user list);
- **Connections** (`/connections`): your App Store Connect key, and on top of it optionally Google Play and Apple Ads (see "Connect your stores" below);
- the **dashboard** (`/dashboard`): Overview, Live, Opportunities, Acquisition, App Store page and events, Engagement, Retention, Quality, Monetization, Countries, Keywords, Explorer, Store calendar and Apps, filled from your own stores;
- alerts and a weekly summary, on the dashboard and by email;
- an MCP server for AI assistants at `PUBLIC_URL/api/mcp` ([MCP.md](MCP.md)), with its key made on the Account page;
- the demo board (made-up apps) and the three free ASO tools.

## What you need

- A Linux server with Docker and Docker Compose. 2 GB of RAM is enough to run it; building the image wants about 4 GB.
- An x86_64 (amd64) server. ARM hosts (Ampere, Graviton, Raspberry Pi, Apple Silicon) are not supported yet: the Wasp CLI used at build time has no Linux arm64 build, and in our tests the build failed under emulation (QEMU and Rosetta).
- An SMTP server that can send from your domain (any provider: Postmark, Mailgun, SES, your own Postal...). Sign-up needs it, because every account confirms its email.
- A domain and HTTPS for anything beyond a test on your own machine. Put a reverse proxy (Caddy, Traefik, nginx) in front of port 3000.

## Install

```bash
git clone https://github.com/Kimeur/upsideboard.git
cd upsideboard
cp .env.example .env
```

Fill in `.env` (each line is explained in the file):

| Variable | What |
|---|---|
| `PUBLIC_URL` | The address people open, e.g. `https://board.example.com`, no trailing slash. |
| `POSTGRES_PASSWORD`, `JWT_SECRET` | Long random strings: `openssl rand -hex 32` for each. |
| `ENCRYPTION_KEY` | Encrypts the store keys people connect: `openssl rand -base64 32`. Keep a copy apart from database backups. |
| `ADMOB_CLIENT_ID`, `ADMOB_CLIENT_SECRET` | Optional, for AdMob ad revenue: see AdMob below. |
| `ITUNES_DAILY_BUDGET` | Optional. iTunes Search calls a day for the rank and keyword jobs, split equally between connections (default 21600, three quarters of Apple's limit for one address). Each connection tracks at most 300 terms a day, never fewer than 30. |
| `ADMIN_EMAILS` | Your email. Admins may always sign up. |
| `SIGNUP_ALLOWLIST` | Other emails allowed to sign up, comma-separated. Nobody else can. `*` lets anyone sign up. |
| `EMAIL_FROM`, `SMTP_*` | Sender and SMTP server for confirmation and reset emails. |
| `SOURCE_URL` | Where the source you run is published (see "License" below). |

Then:

```bash
docker compose up -d --build
```

The first build takes several minutes. When it is done, open `PUBLIC_URL`, choose **Sign up** with an address from `ADMIN_EMAILS`, and click the link in the confirmation email.

`PUBLIC_URL` and `EMAIL_FROM` are baked into the image: after changing either, run `docker compose up -d --build` again. Everything else is read when the container starts (`docker compose up -d`).

### Try it without real email

Mailpit catches every email in a web inbox:

```bash
# in .env: PUBLIC_URL=http://localhost:3000, SMTP_HOST=mailpit, SMTP_PORT=1025
docker compose --profile mailtest up -d --build
```

Sign up at http://localhost:3000/signup, then open http://localhost:8025 to read the confirmation email. Mailpit is for testing only and listens on the local machine: never expose it, since its inbox holds every sign-up and password-reset link.

## Connect your stores

Everything below happens in the app, on **Connections** (`/connections`), once you are signed in. Store keys are encrypted with `ENCRYPTION_KEY` before they reach the database and are never sent back to a browser: set it before connecting anything.

- **App Store Connect** (required for the dashboard): an API key (Issuer ID, Key ID, the `.p8` file) and your vendor number. Give the key the **Admin** role: it is the only key role Apple lets read everything the dashboard shows. A Sales and Reports key gets downloads, sales, subscriptions and trials, but Apple refuses it in-app events, custom product pages and product page tests (the Store calendar and those tables stay empty); an App Manager key gets those but not sales or app analytics. Apple keys can't be read-only: Upsideboard only reads, except the Analytics report request described below. The first figures appear a few minutes after the first sync, which reads six months back; after that a sync runs every four hours. Impressions, page views, sessions and crashes come from Apple's Analytics reports, which Apple only makes once someone has asked for them: with an Admin key, Upsideboard asks for each app that has no request yet, and the first files arrive a day or two later. With a Sales and Reports key those views stay empty unless a request already exists.
- **Google Play** (optional): a Google Cloud service account (its JSON key) invited in Play Console with access to your reports, and the Cloud Storage URI of the bulk reports (`gs://pubsite_prod_.../stats/`). The Connections page lists the Google APIs and Play Console permissions it needs.
- **AdMob** (optional): ad revenue per app, day and country. AdMob only accepts a Google sign-in (OAuth), so your install needs its own OAuth client: in Google Cloud, enable the **AdMob API**, set up the OAuth consent screen, then create an OAuth client ID of type **Web application** with `PUBLIC_URL/connections` as authorized redirect URI, and put its ID and secret in `ADMOB_CLIENT_ID` and `ADMOB_CLIENT_SECRET`. While the consent screen is in Testing, only the test users you add can connect. On Connections, **Connect AdMob** opens Google's screen; Upsideboard keeps a read-only refresh token (`admob.readonly`), encrypted. AdMob apps are matched to your apps by the store they are linked to in AdMob.
- **Apple Ads** (optional): adds search popularity to the Keywords and Explorer views. The page makes a key pair and shows you the public key to add in Apple Ads.
- **RevenueCat** (optional, no RevenueCat key needed): on Connections, create the webhook, then paste its URL (`PUBLIC_URL/api/hooks/revenuecat/<id>`) and its authorization value in RevenueCat. RevenueCat must be able to reach your install, so this needs a public HTTPS address.

The app calls Apple and Google with your keys from your server; RevenueCat calls your server. Nothing goes through upsideboard.com.

## HTTPS with Caddy (example)

```
board.example.com {
  reverse_proxy localhost:3000
}
```

By default (`PORT=127.0.0.1:3000`) the app listens on the server itself only, so it is reachable through a proxy on the same machine and nowhere else. Set `PORT=3000` only if the proxy runs on another host, on a private network.

Over plain `http://` the app drops its HSTS and `upgrade-insecure-requests` headers by itself, so a local or LAN test works. Use HTTPS for real data.

## Update

```bash
git pull
docker compose up -d --build
```

Database migrations run by themselves when the new container starts.

## Back up

Everything lives in the Postgres volume:

```bash
docker compose exec db pg_dump -U upsideboard upsideboard > upsideboard-$(date +%F).sql
```

Restore into a fresh install with `docker compose exec -T db psql -U upsideboard upsideboard < upsideboard-YYYY-MM-DD.sql`.

## Differences from upsideboard.com

A self-hosted build (this repository; upsideboard.com adds its own files in `app/src/cloud/`):

- serves a plain home page that points to sign-in instead of the marketing landing;
- has no waitlist, no privacy or terms pages (publish your own if others use your install), and no analytics script;
- tells crawlers to stay out (`robots.txt`), with no sitemap or `llms.txt`;
- sends emails with a neutral footer, and links to `SOURCE_URL` in the site footer.

Nothing in a self-hosted install calls upsideboard.com or any Upsideboard server. It calls the Apple and Google services you connect, Apple's public iTunes Search (ratings and keyword ranks), a public CDN for daily currency rates (`cdn.jsdelivr.net`), and your SMTP server.

## License

Upsideboard is under the GNU Affero General Public License v3.0 ([LICENSE](LICENSE)); third-party notices are in [NOTICE](NOTICE).

You may run it, change it and share it. If you change the code and let other people use your install over the network, the AGPL (section 13) asks you to offer those users the source of your modified version: publish your fork and point `SOURCE_URL` at it. Running it unmodified for yourself or your team asks nothing more of you.

## Help and security

- Questions and bugs: open an issue on GitHub.
- Security problems: see [SECURITY.md](SECURITY.md). Please don't open a public issue for them.
