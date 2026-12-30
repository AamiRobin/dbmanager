# syntax=docker/dockerfile:1

FROM node:24-alpine AS deps
RUN apk add --no-cache libc6-compat python3 make g++
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:24-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build \
  && ARCH="$(uname -m)" \
  && case "$ARCH" in \
       x86_64) KEEP="linuxmusl-x64.node" ;; \
       aarch64|arm64) KEEP="linuxmusl-arm64.node" ;; \
       *) KEEP="" ;; \
     esac \
  && if [ -n "$KEEP" ] && [ -f ".next/standalone/node_modules/better-sqlite3/prebuilds/$KEEP" ]; then \
       find .next/standalone/node_modules/better-sqlite3/prebuilds -type f ! -name "$KEEP" -delete; \
       rm -rf .next/standalone/node_modules/better-sqlite3/build; \
     fi \
  && rm -rf .next/standalone/node_modules/sharp .next/standalone/node_modules/@img

FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV DATA_DIR=/app/data
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_OPTIONS="--max-old-space-size=384"

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs \
  && mkdir -p /app/data/backups \
  && chown -R nextjs:nodejs /app/data

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
