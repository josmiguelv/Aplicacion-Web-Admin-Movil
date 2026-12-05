# Node 22 / pnpm 11: reproducible frontend build and API runtime.
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
# Focused checks for catalog video metadata, admin attachment, HTTP range and default Android JSON.
# No GitHub Actions and no unrelated checkout/WhatsApp test suite.
RUN node --check server/catalog-videos.mjs \
 && node --check server/catalog-video-routes.mjs \
 && node --check server/index.mjs \
 && node --check scripts/apply-acceptance-settings-migration.mjs \
 && node scripts/bootstrap-empty-admin-db.mjs \
 && node --test server/catalog-videos.test.mjs \
 && node --test server/catalog-video-routes.test.mjs \
 && node --check server/kitchen-print-form.mjs \
 && node --test server/kitchen-print-form.test.mjs \
 && node --test --test-name-pattern='PRINT FORM S2S|MOBILE_APP FORM posts exact' server/tuverso-mobile-connector.test.mjs
RUN pnpm build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
# Include the reviewed one-time PostgreSQL 17 initializer for the first deployment.
# No migration is invoked automatically by the application process.
COPY --from=build /app/scripts/bootstrap-empty-admin-db.mjs ./scripts/bootstrap-empty-admin-db.mjs
COPY --from=build /app/scripts/apply-acceptance-settings-migration.mjs ./scripts/apply-acceptance-settings-migration.mjs
USER node
EXPOSE 4000
CMD ["sh", "-c", "node scripts/apply-acceptance-settings-migration.mjs && node server/index.mjs"]
