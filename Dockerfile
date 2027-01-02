# One image for the backend, the Discord bot and the Docker helper: compose.yaml gives each its own command.
FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS base
WORKDIR /app
# The rights here and below are fixed, or a clone made with a strict umask gives files that Specula cannot read.
COPY --chmod=755 .npmrc package.json package-lock.json ./
COPY --chmod=755 frontend/package.json frontend/
COPY --chmod=755 backend/package.json backend/
COPY --chmod=755 bot/package.json bot/

FROM base AS web
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY scripts scripts
COPY shared shared
COPY frontend frontend
RUN npm run build -w @specula/frontend

FROM base AS packages
RUN npm ci --no-audit --no-fund --omit=dev -w @specula/backend -w @specula/bot

FROM base
LABEL org.opencontainers.image.source="https://github.com/JennyTheGem/Specula" org.opencontainers.image.licenses="AGPL-3.0-only"
# Not 1000: that is often the first real user of the machine.
RUN groupadd --gid 10001 specula \
  && useradd --uid 10001 --gid 10001 --no-create-home --home-dir /tmp --shell /usr/sbin/nologin specula \
  && install -d -m 700 -o 10001 -g 10001 /data
# npm, for the commands in package.json, writes nowhere else and asks nobody for updates.
ENV NODE_ENV=production DATA_DIR=/data npm_config_cache=/tmp/.npm npm_config_update_notifier=false
COPY --from=packages /app/ ./
COPY --chmod=755 LICENSE ./
COPY --chmod=755 frontend/src/components/beyond/LICENSE licenses/BeyondUI.txt
COPY --chmod=755 shared shared
COPY --chmod=755 backend/src backend/src
COPY --chmod=755 bot/src bot/src
COPY --from=web --chmod=755 /app/frontend/dist frontend/dist
USER 10001:10001
CMD ["node", "backend/src/main.ts"]
