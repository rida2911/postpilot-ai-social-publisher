# ---------- 1. build the React frontend ----------
FROM node:22-alpine AS web
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# ---------- 2. compile the TypeScript backend ----------
FROM node:22-alpine AS api
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci
COPY server/ ./
RUN npm run build

# ---------- 3. slim runtime image (API + worker + static web) ----------
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY server/package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=api /app/server/dist ./dist
COPY --from=web /app/web/dist ./public
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:${PORT:-4000}/api/health || exit 1
# Default: API (+ in-process worker). docker-compose runs a separate worker with `node dist/worker.js`.
CMD ["node", "dist/server.js"]
