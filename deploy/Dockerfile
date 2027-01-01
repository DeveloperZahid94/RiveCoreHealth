# Production images (docs 11). From the repository root:
#   docker build -f deploy/Dockerfile --target api -t rivecorehealth/api:42 .
#   docker build -f deploy/Dockerfile --target web --build-arg BUILD_NUMBER=42 -t rivecorehealth/web:42 .
#   docker build -f deploy/Dockerfile --target ops -t rivecorehealth/ops:42 .
FROM node:24-alpine AS build
WORKDIR /src
RUN npm install -g npm@12.0.2
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NX_DAEMON=false NX_TUI=false
RUN npx nx run-many -t build -p api web

# ---- The API and its background worker ----
FROM node:24-alpine AS api
ENV NODE_ENV=production API_PORT=3100
WORKDIR /app
COPY --from=build /src/dist/apps/api/package.json /src/dist/apps/api/package-lock.json ./
RUN npm install -g npm@12.0.2 && npm ci --omit=dev && npm cache clean --force
COPY --from=build /src/dist/apps/api/main.js ./
RUN mkdir /files /clinic-backups && chown node:node /files /clinic-backups
ENV FILES_DIR=/files BACKUPS_DIR=/clinic-backups
VOLUME ["/files", "/clinic-backups"]
USER node
EXPOSE 3100
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:3100/ready || exit 1
CMD ["node", "main.js"]

# ---- The web app, and the way to the API ----
FROM nginxinc/nginx-unprivileged:stable-alpine AS web
ARG BUILD_NUMBER=0
USER root
COPY --from=build /src/dist/apps/web/browser /usr/share/nginx/html
RUN sed -i "s/name=\"rc-build\" content=\"0\"/name=\"rc-build\" content=\"${BUILD_NUMBER}\"/" /usr/share/nginx/html/index.html
# One live-update stream for every open tab, and each takes two connections.
RUN sed -i -E 's/worker_connections +[0-9]+/worker_connections 16384/' /etc/nginx/nginx.conf && grep -q 'worker_connections 16384' /etc/nginx/nginx.conf
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/security-headers.conf /etc/nginx/security-headers.conf
ENV API_UPSTREAM=api:3100 HOME_CLINIC=
USER nginx
EXPOSE 8080

# ---- Migrations, first Super Admin, backups, restore ----
FROM node:24-alpine AS ops
RUN apk add --no-cache postgresql18-client tar
WORKDIR /app
COPY deploy/ops/package.json deploy/ops/package-lock.json ./
RUN npm ci --ignore-scripts
COPY db db
COPY tools/db/migrate.mjs tools/db/
COPY tools/platform tools/platform
COPY tools/ops tools/ops
COPY apps/api/src/infrastructure/database/migrator.ts apps/api/src/infrastructure/database/
COPY apps/api/src/infrastructure/exports/clinic-restore.ts apps/api/src/infrastructure/exports/
USER node
CMD ["node", "tools/db/migrate.mjs", "--status"]
