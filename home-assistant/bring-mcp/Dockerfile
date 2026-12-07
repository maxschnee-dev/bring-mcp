# Home Assistant builds apps from this folder only, so the source is cloned
# from GitHub. Bump `version` in config.yaml to make Home Assistant rebuild.
FROM node:22-alpine AS build
ARG BRING_MCP_REPO=https://github.com/maxschnee-dev/bring-mcp.git
ARG BRING_MCP_REF=main
RUN apk add --no-cache git
RUN git clone --depth 1 --branch "${BRING_MCP_REF}" "${BRING_MCP_REPO}" /app
WORKDIR /app
RUN npm ci --ignore-scripts && npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    MCP_TRANSPORT=http \
    MCP_HOST=0.0.0.0 \
    PORT=3000
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY run.sh /run.sh
RUN chmod +x /run.sh
CMD ["/run.sh"]
