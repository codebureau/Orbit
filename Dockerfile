FROM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:26-slim
ENV NODE_ENV=production ORBIT_HOST=0.0.0.0 ORBIT_DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY --from=build /app/dist ./dist
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8460
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:8460/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# Last, so a new version alone rebuilds nothing.
ARG ORBIT_VERSION= ORBIT_COMMIT=
ENV ORBIT_VERSION=$ORBIT_VERSION ORBIT_COMMIT=$ORBIT_COMMIT
CMD ["node", "server/src/main.ts"]
