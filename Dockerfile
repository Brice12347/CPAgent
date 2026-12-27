# Builds one service image. Usage: docker build --build-arg SERVICE=identity -t cpagent-identity .
# Node runs the TypeScript sources directly (type stripping), so there is no build step.
FROM node:26-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/service-kit/package.json packages/service-kit/
COPY services/identity/package.json services/identity/
COPY services/audit/package.json services/audit/
COPY services/case/package.json services/case/
COPY services/vault/package.json services/vault/
COPY services/consent/package.json services/consent/
RUN npm ci --omit=dev --ignore-scripts

FROM node:26-alpine
ARG SERVICE
RUN test -n "$SERVICE"
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    SERVICE=${SERVICE}
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/contracts/src packages/contracts/src
COPY packages/service-kit/package.json packages/service-kit/
COPY packages/service-kit/src packages/service-kit/src
COPY services/${SERVICE}/package.json services/${SERVICE}/
COPY services/${SERVICE}/src services/${SERVICE}/src
COPY services/${SERVICE}/migrations services/${SERVICE}/migrations
USER node
EXPOSE 8080
CMD ["sh", "-c", "exec node services/$SERVICE/src/main.ts"]
