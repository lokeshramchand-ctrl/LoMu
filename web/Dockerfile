FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS run
WORKDIR /app
# Patch the base image's OS packages at build time.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*

# No secret is baked into the image. Set these in Coolify (Environment Variables, mark as secret):
#   LOMU_SETUP_CODE   code needed to create the first account. Unset: a one-time code is printed in the container log at startup.
#   LOMU_JWT_SECRET   32+ characters, signs sessions. Unset: a key is generated and kept in the /data volume.
#   LOMU_PROXY_HOPS   proxies in front of the app. Coolify's Traefik alone is 1 (the default); behind Cloudflare or a tunnel as well it is 2.
#                     If the log shows "proxy_hops_mismatch", this value is wrong and every visitor shares one rate-limit bucket.
#   LOMU_RATE_SCALE   optional, 2 doubles the API request budgets if normal use ever gets a 429.
# Persistent storage: mount a volume at /data (accounts, sessions and daily backups live there).
# Do not publish port 4100 directly; let Coolify's proxy terminate TLS.
# In Coolify "Custom Docker Options" you can also add: --cap-drop=ALL --security-opt=no-new-privileges
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=4100 \
    HOSTNAME=0.0.0.0 \
    LOMU_DATA_DIR=/data \
    LOMU_CACHE_DIR=/cache \
    LOMU_SECURE_COOKIES=1 \
    LOMU_REQUIRE_HTTPS=1 \
    LOMU_REGION=IN
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
RUN mkdir -p /data /cache /app/.next/cache && chmod 700 /data && chown -R node:node /data /cache /app
USER node
VOLUME ["/data"]
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4100/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# umask 077: everything the app writes (database, backups, audio cache) is readable by the app user only.
CMD ["sh", "-c", "umask 077 && exec node --max-http-header-size=131072 server.js"]
