FROM node:24-alpine AS build

RUN corepack enable \
    && apk add --no-cache python3 make g++

WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

FROM node:24-alpine AS runtime

RUN corepack enable \
    && apk add --no-cache ffmpeg

WORKDIR /app

ENV NODE_ENV=production

COPY --from=build /app/package.json /app/pnpm-lock.yaml ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Migrations e scripts operacionais (seed/sync) rodam como one-off no deploy
# via `docker compose run --rm api …`, reutilizando env_file e rede do serviço.
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/src ./src

EXPOSE 3333

CMD ["node", "dist/server.js"]
