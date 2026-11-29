# IMPEX as an always-on container: `npm run agent` (every configured interface + scheduled tasks).
# Settings come from the host's environment variables (the same names as .env); .env is never copied in.
# Mount a persistent volume at /data: memory, sessions, schedule, usage and the files workspace live there.
FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV IMPEX_DATA_DIR=/data NODE_ENV=production
# The files MCP server works in ./workspace; keep that on the volume too.
CMD ["sh", "-c", "mkdir -p /data/workspace && ln -sfn /data/workspace /app/workspace && exec node src/cli/agent.ts"]
