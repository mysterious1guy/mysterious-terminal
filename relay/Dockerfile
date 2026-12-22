# Micro-relais réseau stateless Wisp (WebSocket -> TCP) pour Mysterious Terminal
# Compatible Render Free Tier (Web Service Docker) & déploiement local.

FROM node:20-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund \
  && npm cache clean --force

COPY server.mjs ./

USER node

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/health >/dev/null 2>&1 || exit 1

CMD ["node", "server.mjs"]
