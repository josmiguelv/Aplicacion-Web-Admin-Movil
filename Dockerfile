# Node 22 / pnpm 11: reproducible frontend build and API runtime.
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
# Only the image-chat contract and directly affected route/connector checks.
# Fail the candidate image build before touching the production database.
RUN node --check server/mobile-chat-image.mjs \
 && node --check server/mobile-tuverso-routes.mjs \
 && node --check server/mobile-interaction-ws.mjs \
 && node --check server/tuverso-mobile-connector.mjs \
 && node --check server/index.mjs \
 && node --check scripts/apply-acceptance-settings-migration.mjs \
 && node scripts/bootstrap-empty-admin-db.mjs \
 && node --test server/mobile-chat-image.test.mjs \
 && node --test --test-name-pattern='chat image' server/mobile-tuverso-routes.test.mjs \
 && node --test --test-name-pattern='explicit TEXT sends|Android sends title|payment receipt sends|receipt upload stores|both receipt routes block' server/mobile-tuverso-routes.test.mjs \
 && node --test --test-name-pattern='IMAGE S2S' server/tuverso-mobile-connector.test.mjs \
 && node --test --test-name-pattern='outbound IMAGE S2S conversation' server/tuverso-mobile-connector.test.mjs \
 && node --test server/mobile-agent-image-relay.test.mjs \
 && node --test --test-name-pattern='outbound IMAGE status' server/mobile-tuverso-routes.test.mjs \
 && node --test server/mobile-interaction-ws.test.mjs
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
