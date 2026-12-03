# syntax=docker/dockerfile:1.7
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
RUN npm ci --no-audit --no-fund
COPY apps/api apps/api
RUN npm run build -w @supplysphere/api

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache tini
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY apps/api/migrations ./apps/api/migrations
COPY openapi.yaml ./openapi.yaml
COPY docker/api-entrypoint.sh ./docker/api-entrypoint.sh
EXPOSE 4100
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh", "/app/docker/api-entrypoint.sh"]
