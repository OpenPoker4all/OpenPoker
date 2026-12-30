# Production image for the OpenPlayers implementation of OpenPoker.
# Build context: repository root (see deploy/compose.yml).
FROM node:26-bookworm-slim AS build

RUN npm install -g pnpm@10.32.1
WORKDIR /src
COPY tools ./tools
COPY LICENSE THIRD-PARTY-NOTICES.txt ./
COPY LICENSES ./LICENSES
COPY app/package.json app/pnpm-lock.yaml ./app/
WORKDIR /src/app
RUN pnpm install --frozen-lockfile
COPY app/ ./
# The commit being deployed; written to dist/version.json and reported by /healthz.
ARG GIT_SHA=""
ARG SOURCE_REPOSITORY
ENV SOURCE_REPOSITORY=$SOURCE_REPOSITORY
RUN : "${SOURCE_REPOSITORY:?Set SOURCE_REPOSITORY to the repository containing GIT_SHA}" \
    && export GIT_SHA && pnpm build && node tools/verify-source-build.mjs

FROM node:26-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=5198 \
    GGPOKER_DATA=/data

# Give freed memory back to the system. By default glibc keeps it, and each mass disconnect left the
# process about 100 MB larger although that memory was free. Fixed sizes switch off its growing threshold.
ENV MALLOC_ARENA_MAX=2 \
    MALLOC_MMAP_THRESHOLD_=131072 \
    MALLOC_TRIM_THRESHOLD_=131072

RUN npm install -g pnpm@10.32.1
WORKDIR /app
COPY app/package.json app/pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile --ignore-scripts
COPY --from=build /src/app/server ./server
COPY --from=build /src/app/dist ./dist
COPY --from=build /src/app/public ./public
COPY --from=build /src/app/tools/daily-integrity-audit.mjs ./tools/daily-integrity-audit.mjs

RUN mkdir -p /data && chown -R node:node /app /data
USER node
VOLUME ["/data"]
EXPOSE 5198

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5198/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
