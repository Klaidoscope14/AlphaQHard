# Next.js dashboard as a standalone server.
FROM node:24-bookworm-slim AS build
WORKDIR /src
COPY dashboard/package.json dashboard/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline
COPY dashboard ./
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build /src/.next/standalone ./
COPY --from=build /src/.next/static ./.next/static
# Where Next.js keeps resized images; without it every visit resizes them again.
RUN mkdir -p .next/cache && chown node:node .next/cache
USER node
EXPOSE 3000
# Set here, not with ENV: Fargate puts its own HOSTNAME in, and the server would
# then not answer on 127.0.0.1, where the health check asks.
CMD ["sh", "-c", "HOSTNAME=0.0.0.0 exec node server.js"]
