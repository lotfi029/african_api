# africa_api — production image for the Hostinger VPS (deploy/vps/).
#
# One image, two roles in deploy/vps/docker-compose.yml: the API (`node dist/main.js`) and
# ad-hoc schema work (`node scripts/migrate.mjs`, and the fresh-install SQL that deploy.sh
# `init` copies out of /app/scripts). That is why the runtime stage keeps the full
# node_modules: migrate.mjs needs dotenv, a devDependency (.npmrc include=dev, same as the
# Hostinger build). Pruning is a size optimisation, not a correctness one.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# extra_ca (optional BuildKit secret): a TLS-inspecting proxy's CA, for building behind one
# (`--secret id=extra_ca,src=<ca.pem>`). Absent in CI; never stored in a layer.
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca npm_config_cafile=/run/secrets/extra_ca; fi; \
    npm ci
COPY . .
# write-build-info.mjs (postbuild) reads the commit from git, else COMMIT_SHA: .git is not in
# the build context, so the workflow passes it in. /health shows it as `commit`.
ARG COMMIT_SHA=unknown
ENV COMMIT_SHA=${COMMIT_SHA}
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    STORAGE_ROOT=/data/assets
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/migrations ./migrations
COPY --from=build /app/scripts ./scripts
# The uploads volume is mounted at /data/assets. Creating it owned by `node` makes a fresh named
# volume inherit that ownership, so the non-root process can write uploads.
RUN mkdir -p /data/assets && chown -R node:node /data
USER node
EXPOSE 3000
# /health/ready checks the database, storage and schema; a 503 marks the container unhealthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Exactly one process: the in-memory cache and the throttler are per process.
CMD ["node", "dist/main.js"]
