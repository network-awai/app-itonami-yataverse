# Yataverse leak ingest image for VKE (linux/amd64).
# libtorrent with DHT downloads tracker-less torrents to PVC staging,
# then the TypeScript core streams wrapped sealing to B2.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-libtorrent ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY container/package.json ./package.json
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund
COPY src/ ./src/
COPY scripts/torrent-peer-sync.mts ./scripts/torrent-peer-sync.mts
COPY scripts/leak-resume-run.mts ./scripts/leak-resume-run.mts
COPY scripts/leak-epoch5-seal.mts ./scripts/leak-epoch5-seal.mts
COPY ops/vke/download.py /app/download.py
COPY ops/vke/seal-pin.mts /app/seal-pin.mts
COPY ops/vke/convert-pin.mts /app/convert-pin.mts
COPY ops/vke/reseal-pin.mts /app/reseal-pin.mts
COPY ops/vke/convert-job.yaml /app/convert-job.yaml
ENV NODE_ENV=production
RUN mkdir -p /work/sealed /work/config/yataverse && chown -R node:node /work /app
USER node
CMD ["node", "--version"]

