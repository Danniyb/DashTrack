FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Caddy serves the PWA, proxies /api to the backend, and gets HTTPS certificates automatically
# when SITE_ADDRESS is a real domain name.
FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
