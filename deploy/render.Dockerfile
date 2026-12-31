# Web server and API in one container, for Render (docs 11.10): live updates and videos do not pass a second proxy, and there is one address.
# Render always builds the last stage and gives no build number, so this is a file of its own. Other servers use deploy/Dockerfile.
FROM node:24-alpine AS build
WORKDIR /src
RUN npm install -g npm@12.0.2
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NX_DAEMON=false NX_TUI=false
RUN npx nx run-many -t build -p api web
# The time of the build is the release number: it always grows, and open pages see that there is an update.
RUN date +%s > /build-number && sed -i "s/name=\"rc-build\" content=\"0\"/name=\"rc-build\" content=\"$(cat /build-number)\"/" dist/apps/web/browser/index.html

FROM node:24-alpine AS api
WORKDIR /app
COPY --from=build /src/dist/apps/api/package.json /src/dist/apps/api/package-lock.json ./
RUN npm install -g npm@12.0.2 && npm ci --omit=dev
COPY --from=build /src/dist/apps/api/main.js ./

FROM nginxinc/nginx-unprivileged:stable-alpine
USER root
RUN apk add --no-cache libstdc++
COPY --from=api /usr/local/bin/node /usr/local/bin/node
COPY --from=api /app /app
COPY --from=build /build-number /app/build-number
COPY --from=build /src/dist/apps/web/browser /usr/share/nginx/html
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/security-headers.conf /etc/nginx/security-headers.conf
COPY deploy/render-start.mjs /app/render-start.mjs
# One small machine: one process, with room for the live updates of a few hundred open tabs.
RUN sed -i -E 's/worker_processes +auto/worker_processes 1/; s/worker_connections +[0-9]+/worker_connections 4096/' /etc/nginx/nginx.conf \
 && grep -q 'worker_processes 1' /etc/nginx/nginx.conf && grep -q 'worker_connections 4096' /etc/nginx/nginx.conf \
 && mkdir -p /data && chown nginx:nginx /data
ENV NODE_ENV=production API_PORT=3100 FILES_DIR=/data/files BACKUPS_DIR=/data/clinic-backups TRUST_PROXY=1
USER nginx
WORKDIR /app
EXPOSE 8080
ENTRYPOINT []
CMD ["node", "render-start.mjs"]
