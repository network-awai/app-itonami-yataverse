# Yataverse torrent peer Container image (linux/amd64).
#
# Webseed-only peer. The image carries the pure-TypeScript torrent core
# (src/*.mts) plus the noble curves/hashes runtime it needs, and runs the
# Container HTTP server. Plaintext lives only in process memory.
# Build context is the repository root:
#   docker build -f container/Dockerfile -t yataverse-torrent-peer:local .
# Wrangler uses image_build_context .. in container/wrangler.jsonc.
FROM node:22-alpine

WORKDIR /app

COPY container/package.json ./package.json
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund

COPY container/torrent-peer-server.mts ./container/torrent-peer-server.mts
COPY src/ ./src/

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

USER node
CMD ["node", "container/torrent-peer-server.mts"]
