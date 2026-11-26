# TOPIC: Multi-stage Docker build -> small, non-root production image.
# Stage 1: install all deps + compile TypeScript
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Stage 2: runtime only (no compiler, no dev deps, no source)
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://localhost:3000/health/live || exit 1
# Same image runs API or worker: override CMD with ["node","dist/worker/main.js"]
CMD ["node", "dist/api/server.js"]
