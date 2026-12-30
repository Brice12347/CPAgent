# Builds one service image. Usage: docker build --build-arg SERVICE=identity -t cpagent-identity .
# Node runs the TypeScript sources directly (type stripping), so there is no build step.
FROM node:26-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/service-kit/package.json packages/service-kit/
COPY packages/findings/package.json packages/findings/
COPY services/identity/package.json services/identity/
COPY services/audit/package.json services/audit/
COPY services/case/package.json services/case/
COPY services/vault/package.json services/vault/
COPY services/consent/package.json services/consent/
COPY services/llm-gateway/package.json services/llm-gateway/
COPY services/interview/package.json services/interview/
COPY services/documents/package.json services/documents/
COPY services/tax-engine/package.json services/tax-engine/
COPY services/forms/package.json services/forms/
COPY services/summary/package.json services/summary/
COPY services/messaging/package.json services/messaging/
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
COPY packages/findings/package.json packages/findings/
COPY packages/findings/src packages/findings/src
# The whole service folder: llm-gateway, tax-engine, forms and summary have no migrations, and tests are left out by .dockerignore.
COPY services/${SERVICE} services/${SERVICE}
USER node
EXPOSE 8080
CMD ["sh", "-c", "exec node services/$SERVICE/src/main.ts"]
