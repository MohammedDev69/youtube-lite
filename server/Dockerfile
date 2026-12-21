# NestJS API image (with bundled FFmpeg/FFprobe). Build from the repository
# root because the server imports shared code from ../src/lib:
#   docker build -f server/Dockerfile -t youtube-lite-api .

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY src/lib ./src/lib
COPY server ./server
WORKDIR /app/server
RUN npm ci
RUN npx prisma generate && npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app/server
ENV NODE_ENV=production
COPY --from=build /app/src/lib /app/src/lib
COPY --from=build /app/server ./
RUN mkdir -p /app/server/.data/storage && chown -R node:node /app/server/.data
USER node
EXPOSE 4000
# Apply committed migrations before starting the API.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server/src/main.js"]
