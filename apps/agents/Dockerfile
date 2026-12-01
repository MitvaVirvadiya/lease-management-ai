# Build context is the repo ROOT (npm workspaces share one lockfile):
#   docker build -f apps/agents/Dockerfile -t lease-agents .

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/agents/package.json apps/agents/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci -w @lease-os/agents
COPY apps/agents/tsconfig.json apps/agents/tsconfig.build.json apps/agents/
COPY apps/agents/src apps/agents/src
RUN npm run build -w @lease-os/agents

FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/agents/package.json apps/agents/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# production dependencies only; no dev tools, no source, no tests in the final image
RUN npm ci -w @lease-os/agents --omit=dev && npm cache clean --force
COPY --from=build /app/apps/agents/dist apps/agents/dist
WORKDIR /app/apps/agents
USER node
EXPOSE 8080
ENV PORT=8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
