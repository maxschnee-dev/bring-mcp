#!/bin/sh
set -e

OPTIONS=/data/options.json
TOKEN_FILE=/data/auth_token

read_option() {
  node -e "process.stdout.write(String(require('$OPTIONS')['$1'] ?? ''))"
}

export BRING_EMAIL="$(read_option bring_email)"
export BRING_PASSWORD="$(read_option bring_password)"

# Generate a bearer token on first start and keep it across restarts/updates.
if [ ! -s "$TOKEN_FILE" ]; then
  node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))" > "$TOKEN_FILE"
  chmod 600 "$TOKEN_FILE"
fi
export MCP_AUTH_TOKEN="$(cat "$TOKEN_FILE")"

echo "Bearer token for MCP clients: ${MCP_AUTH_TOKEN}"
echo "Connect to http://<home-assistant-host>:<port>/mcp (port is set under the app's Network settings)"

exec node /app/build/src/index.js
