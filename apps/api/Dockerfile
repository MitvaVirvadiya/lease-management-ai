# Build context is the repo ROOT (npm workspaces share one lockfile):
#   docker build -f apps/api/Dockerfile -t lease-api .

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/agents/package.json apps/agents/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci -w @lease-os/api
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/
COPY apps/api/src apps/api/src
RUN npm run build -w @lease-os/api

FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/agents/package.json apps/agents/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# Dev dependencies are kept ON PURPOSE: the same image runs the one-off jobs `npm run db:migrate` (drizzle-kit)
# and `npm run db:seed-admin` (tsx). NODE_ENV=production would make npm skip them, hence --include=dev. A smaller image would need a second "tools" image; not worth it for a demo.
RUN npm ci -w @lease-os/api --include=dev && npm cache clean --force
COPY apps/api/tsconfig.json apps/api/drizzle.config.ts apps/api/
COPY apps/api/drizzle apps/api/drizzle
COPY apps/api/src apps/api/src
COPY --from=build /app/apps/api/dist apps/api/dist
WORKDIR /app/apps/api
USER node
EXPOSE 4005
ENV API_PORT=4005
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+process.env.API_PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
