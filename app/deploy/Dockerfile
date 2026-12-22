# Upsideboard, one image: nginx serves the prerendered site on port 3000 and proxies
# /api/ to the Wasp server, which runs in the same container on 127.0.0.1:3001.
# Build context: the `app/` folder (Coolify: base directory /app, Dockerfile deploy/Dockerfile).
# Runtime env (Coolify, never in git): DATABASE_URL, JWT_SECRET, WASP_WEB_CLIENT_URL,
# WASP_SERVER_URL, ADMIN_EMAILS, SIGNUP_ALLOWLIST, SMTP_HOST, SMTP_PORT, SMTP_USERNAME, SMTP_PASSWORD,
# ENCRYPTION_KEY (store keys at rest; optional, keys can't be saved without it),
# GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (only when googleSignIn is on in src/cloud/cloud.wasp.ts).
#
# Build args. The defaults build upsideboard.com; self-hosted installs set them
# (see ../SELF_HOSTING.md and ../docker-compose.yml):
#   PUBLIC_URL   address people open, no trailing slash; the client calls PUBLIC_URL/api.
#   EMAIL_FROM   sender of sign-up and password emails; the SMTP server must allow it.
#   SOURCE_URL   where this code's source is published (AGPL-3.0, section 13).

# 1. Wasp build (server sources + client), client bundle with the public API URL, CSP hashes.
FROM node:24.22.1-alpine3.23 AS wasp
ARG PUBLIC_URL=https://upsideboard.com
ARG EMAIL_FROM=hello@upsideboard.com
ARG SOURCE_URL=https://github.com/Kimeur/upsideboard
ENV WASP_TELEMETRY_DISABLE=1 \
    REACT_APP_SITE_URL=$PUBLIC_URL \
    REACT_APP_SOURCE_URL=$SOURCE_URL \
    UPSIDEBOARD_EMAIL_FROM=$EMAIL_FROM
RUN npm i -g @wasp.sh/wasp-cli@0.26.1
WORKDIR /src
COPY . .
RUN wasp install && wasp build
RUN REACT_APP_API_URL="$PUBLIC_URL/api" npx vite build \
 && node scripts/postbuild.mjs .wasp/out/web-app/build /tmp/csp-script-hashes.conf \
 && rm -f .wasp/out/web-app/build/csp-script-hashes.conf
# No robots.txt in public/ (the public repository, for self-hosted installs): keep crawlers out.
RUN [ -f public/robots.txt ] || printf 'User-agent: *\nDisallow: /\n' > .wasp/out/web-app/build/robots.txt
# Pages cached before the dashboard imported the opportunities rules as a module still load them as a classic
# script from this address: serve the same file there (one source, src/shared/opportunities.js).
RUN cp src/shared/opportunities.js .wasp/out/web-app/build/dashboard-ui/opportunities.js

# 2. Server bundle (mirrors the Dockerfile that `wasp build` writes to .wasp/out/Dockerfile).
FROM node:24.22.1-alpine3.23 AS server-builder
RUN apk add --no-cache openssl python3 build-base libtool autoconf automake
WORKDIR /app
COPY --from=wasp /src/.wasp/out/src ./src
COPY --from=wasp /src/.wasp/out/package.json /src/.wasp/out/package-lock.json /src/.wasp/out/tsconfig.src.json ./
COPY --from=wasp /src/.wasp/out/server .wasp/out/server
COPY --from=wasp /src/.wasp/out/sdk .wasp/out/sdk
COPY --from=wasp /src/.wasp/out/types .wasp/out/types
COPY --from=wasp /src/.wasp/out/libs .wasp/out/libs
RUN npm install && cd .wasp/out/server && npm install
COPY --from=wasp /src/.wasp/out/db/schema.prisma .wasp/out/db/
RUN cd .wasp/out/server && npx prisma generate --schema='../db/schema.prisma' && npm run bundle
RUN mkdir -p ./.wasp/out/server/node_modules

# 3. Runtime: Node + nginx.
FROM node:24.22.1-alpine3.23
RUN apk --no-cache -U upgrade && apk add --no-cache openssl nginx tini \
 && rm -f /etc/nginx/http.d/default.conf && mkdir -p /run/nginx /usr/share/nginx/html \
 && touch /etc/nginx/listen-v6.conf
ENV NODE_ENV=production PORT=3001
# Supabase's root CA (Supabase Root 2021 CA, valid until 2031), so the job queue's database connection (node-pg,
# which treats sslmode=require as verify-full) can verify a Supabase Postgres certificate. Prisma is unaffected.
# Only adds one trusted root; installs on their own Postgres don't need it.
COPY deploy/supabase-root-2021.crt /etc/ssl/certs/supabase-root-2021.crt
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/supabase-root-2021.crt
WORKDIR /app
COPY --from=server-builder /app/node_modules ./node_modules
COPY --from=server-builder /app/.wasp/out/server/node_modules .wasp/out/server/node_modules
COPY --from=server-builder /app/.wasp/out/server/bundle .wasp/out/server/bundle
COPY --from=server-builder /app/.wasp/out/server/package*.json .wasp/out/server/
COPY --from=wasp /src/.wasp/out/db/ .wasp/out/db/
COPY deploy/nginx.conf /etc/nginx/http.d/upsideboard.conf
COPY deploy/headers.conf /etc/nginx/upsideboard-headers.conf
COPY deploy/cloud.conf /etc/nginx/upsideboard-cloud.conf
COPY --from=wasp /tmp/csp-script-hashes.conf /etc/nginx/csp-script-hashes.conf
COPY --from=wasp /src/.wasp/out/web-app/build/ /usr/share/nginx/html/
COPY deploy/start.sh /start.sh
RUN chmod +x /start.sh
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:3000/health || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/start.sh"]
