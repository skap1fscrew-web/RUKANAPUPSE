FROM node:22-bookworm-slim AS build
WORKDIR /app
ARG NODE_OPTIONS=--max-old-space-size=768
ENV NODE_OPTIONS=$NODE_OPTIONS
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY server/package.json server/package-lock.json ./server/
RUN npm --prefix server ci --ignore-scripts
COPY . .
ENV VITE_DATA_PROVIDER=timeweb
RUN npm run build && npm --prefix server run build && npm --prefix server prune --omit=dev --ignore-scripts
FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/server ./server
COPY --from=build --chown=node:node /app/src/lib/ozonEconomics.js ./src/lib/ozonEconomics.js
COPY --from=build --chown=node:node /app/src/lib/wbEconomics.js ./src/lib/wbEconomics.js
COPY --from=build --chown=node:node /app/src/lib/yandexEconomics.js ./src/lib/yandexEconomics.js
COPY --from=build --chown=node:node /app/src/lib/marketSummary.js /app/src/lib/ozonOrderStats.js /app/src/lib/ozonJournalFilter.js /app/src/lib/ozonJournalAds.js /app/src/lib/summaryChart.js /app/src/lib/jobState.js ./src/lib/
USER node
EXPOSE 3000
CMD ["node", "server/index.mjs"]
