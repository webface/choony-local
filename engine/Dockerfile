# The Choony sandbox image: the gates and Alchemy deploys run in here (user nobody, no network
# unless the deploy broker is attached, no keys). The studio starts each container with its own command.
FROM node:24-bookworm-slim
ENV NODE_ENV=production NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
WORKDIR /app
# workerd (alchemy dev and the Cloudflare runtime) refuses to start without system CA certificates.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

# The template every app is built in, with its packages installed (Alchemy main builds are remote tarballs).
COPY engine/template/package.json engine/template/package-lock.json /app/template/
RUN cd /app/template && npm ci --allow-remote=all --include=dev --no-audit --legacy-peer-deps \
 && mkdir -p node_modules/.vite node_modules/.vitest && chmod 1777 node_modules/.vite node_modules/.vitest
COPY engine/template/ /app/template/
RUN cd /app/template && node server/pack.mjs && mkdir -p .proofbox

COPY engine/runner/package.json engine/runner/package-lock.json /app/runner/
RUN cd /app/runner && npm ci --no-audit
COPY engine/runner/src /app/runner/src

ENV PROOFBOX_TEMPLATE=/app/template PROOFBOX_JOBS=/tmp/jobs
CMD ["node", "/app/runner/src/sandbox.mjs"]
