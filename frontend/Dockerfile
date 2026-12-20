FROM docker.io/node:26.15.0-alpine AS builder

WORKDIR /usr/src/app

ARG VITE_BACKEND_HTTP_URL
ARG VITE_BACKEND_WS_URL
ENV VITE_BACKEND_HTTP_URL=$VITE_BACKEND_HTTP_URL
ENV VITE_BACKEND_WS_URL=$VITE_BACKEND_WS_URL

COPY package*.json .dockerignore .containerignore ./
COPY vendor/y-leveldb-empty ./vendor/y-leveldb-empty
RUN npm ci --legacy-peer-deps

WORKDIR /tmp/frontend-src
COPY . .

WORKDIR /usr/src/app
RUN cp -R /tmp/frontend-src/. /usr/src/app/ \
	&& rm -rf /tmp/frontend-src \
	&& sh -lc 'ulimit -n 65536 >/dev/null 2>&1 || true; npm run build'

FROM docker.io/nginx:alpine

COPY --from=builder /usr/src/app/dist /usr/share/nginx/html

COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
