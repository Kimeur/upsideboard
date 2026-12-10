# Upsideboard app (Wasp, open-saas)

The Upsideboard site and app, rebuilt on the [open-saas](https://github.com/wasp-lang/open-saas) template (tag `wasp-v0.26-template`): Wasp 0.26.1, React 19, Node, Prisma. Payments, S3 upload, the AI demo, Google Analytics/Plausible and the cookie banner were removed; auth (email), the account page and a small admin are kept.

## Pages

| Path | What | Prerendered |
|---|---|---|
| `/` | upsideboard.com: landing (owner's real apps board, prompt, keys, free tools, pricing, FAQ, waitlist). Self-hosted: a plain page that points to sign-in | yes |
| `/demo/` | Dashboard demo, seven made-up apps (noindex) | yes |
| `/tools/` and three tools | Name checker, keyword field builder, funnel leak finder | yes |
| `/privacy/`, `/terms/` | Legal, upsideboard.com only | yes |
| `/login`, `/signup`, `/account`, `/admin` | Wasp auth, needs the server (phase 2) | no |

Public pages live in `src/site/`; routes in `src/site/site.wasp.ts`. upsideboard.com's own pages, waitlist and analytics live in `src/cloud/`, which the public repository replaces with stubs (see `src/cloud/README.md`). Brand tokens and styles: `src/site/site.css` (dark only) and the shadcn tokens in `src/client/Main.css`.

- Waitlist (upsideboard.com only): `src/cloud/WaitlistForm.tsx` posts the same JSON as the old static site to the Supabase Edge Function `waitlist` (see `../supabase/`).
- SEO: each page sets title, description, canonical and JSON-LD with `src/site/Seo.tsx`; `public/` holds upsideboard.com's `robots.txt`, `sitemap.xml`, `llms.txt`; a build without `robots.txt` (self-hosted) gets one that keeps crawlers out.
- Tools logic: `src/site/tools/aso.ts`, unit checks in `scripts/aso.test.mjs` (`npm test`).

## Run locally

Needs Node 24.22.1 and the Wasp CLI 0.26.1 (`npm i -g @wasp.sh/wasp-cli@0.26.1`), and a Postgres for the server.

```bash
cp .env.server.example .env.server   # set DATABASE_URL
wasp db migrate-dev
wasp start
```

## Build (static client)

```bash
wasp build
REACT_APP_API_URL=https://upsideboard.com/api npx vite build
node scripts/postbuild.mjs   # drops the duplicate app <title>, writes CSP hashes for inline scripts
```

Output: `.wasp/out/web-app/build/`, one `index.html` per prerendered path. Serving and deploy: `deploy/` and `../deploy/PLAN.md`.
