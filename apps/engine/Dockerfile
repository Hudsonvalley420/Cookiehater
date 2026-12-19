FROM mcr.microsoft.com/playwright:v1.49.0-jammy

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/engine/package.json apps/engine/

RUN npm install --workspace=@cookie-audit/shared --workspace=@cookie-audit/engine

COPY packages/shared packages/shared
COPY apps/engine apps/engine

RUN npm run build:shared && npm run build:engine

ENV NODE_ENV=production
ENV PORT=3001
ENV DB_PATH=/data/cookie-audit.db

EXPOSE 3001
CMD ["node", "apps/engine/dist/server.js"]
