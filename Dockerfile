FROM node:20-alpine AS base
RUN apk add --no-cache ca-certificates openssl
WORKDIR /app

FROM base AS build
RUN apk add --no-cache python3 make g++
COPY package.json package-lock.json ./
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma7.config.ts ./
RUN npm ci
RUN npx --no-install prisma generate --config prisma7.config.ts
COPY nest-cli.json tsconfig*.json ./
COPY src ./src
RUN npm run build && test -f dist/main.js
# The one-off migration service shares this image. Keep the locked Prisma CLI.
RUN npm pkg set "dependencies.prisma=$(node -p "require('./package-lock.json').packages['node_modules/prisma'].version")" \
    && npm pkg delete devDependencies.prisma \
    && npm prune --omit=dev \
    && test -x node_modules/.bin/prisma \
    && node -e "if (!require('@prisma/client').Prisma.dmmf.datamodel.models.length) process.exit(1)"

FROM base AS runtime
ENV NODE_ENV=production PORT=4000
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma/migrations ./prisma/migrations
COPY prisma7.config.ts ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=45s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4000/health/live').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "dist/main.js"]
