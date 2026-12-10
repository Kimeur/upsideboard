#!/bin/sh
# nginx is the main process: the public site stays up even if the database or the
# Wasp server is down (then /api answers 502). The server applies pending migrations
# (schema `app` only) and starts; if it exits, it is restarted after 10 s.
# Served over plain http (a self-hosted install on a LAN, or localhost): drop HSTS and
# upgrade-insecure-requests, which would send browsers to an https that isn't there.
case "${WASP_WEB_CLIENT_URL:-}" in
  http://*) sed -i -e '/Strict-Transport-Security/d' -e 's/; upgrade-insecure-requests//' /etc/nginx/upsideboard-headers.conf ;;
esac
if [ -f /proc/net/if_inet6 ]; then echo 'listen [::]:3000;' > /etc/nginx/listen-v6.conf; else : > /etc/nginx/listen-v6.conf; fi
nginx -g 'daemon off;' &
nginx_pid=$!

(
  cd /app/.wasp/out/server || exit 1
  while true; do
    npm run --silent db-migrate-prod && PORT=3001 node --enable-source-maps -r dotenv/config bundle/server.js
    echo "upsideboard: server exited ($?), restarting in 10 s" >&2
    sleep 10
  done
) &
server_loop=$!

trap 'kill -TERM "$server_loop" 2>/dev/null; pkill -TERM -f bundle/server.js; nginx -s quit; exit 0' TERM INT
wait "$nginx_pid"
exit 1
