# Build context is the repo ROOT:
#   docker build -f apps/web/Dockerfile -t lease-web .
# Next.js "standalone" output: the build copies only the files the server needs, so the final image has no dev tools.

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/agents/package.json apps/agents/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# The source is copied BEFORE npm ci because the web package's "prepare" script (panda codegen) runs during install and needs panda.config.ts.
COPY apps/web apps/web
RUN npm ci -w @lease-os/web
RUN npm run build -w @lease-os/web

FROM node:22-slim AS runtime
ENV NODE_ENV=production PORT=3015 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static apps/web/.next/static
USER node
EXPOSE 3015
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
