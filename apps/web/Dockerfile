# Build do front (Vite) servido por nginx, que também faz proxy de /api para a API.
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci -w apps/web
COPY apps/web apps/web
RUN npm run build -w apps/web

FROM nginx:1.27-alpine
# Padrões do compose; o Render sobrescreve PORT, API_SCHEME e API_HOST.
ENV PORT=80 API_SCHEME=http API_HOST=api:3000
# A imagem do nginx gera /etc/nginx/conf.d/default.conf a partir deste template.
COPY apps/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 80
