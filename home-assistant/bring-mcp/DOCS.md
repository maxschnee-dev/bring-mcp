# Bring! MCP

Serves your Bring! shopping lists to MCP clients (Claude Code, Cursor, MCP Inspector, …) over HTTP.

## Configuration

- **bring_email** / **bring_password**: your Bring! login.
- **Port**: change it under **Network** on this page (default `3000`).

## Connecting

On first start the app generates a bearer token and prints it in the **Log** tab. It stays the same across restarts and updates; uninstalling and reinstalling the app creates a new one.

The endpoint is `http://<home-assistant-host>:<port>/mcp`. Clients must send `Authorization: Bearer <token>`, for example:

```bash
claude mcp add --transport http bring http://homeassistant.local:3000/mcp --header "Authorization: Bearer <token>"
```

Anyone with the token can read and change your lists. Don't expose the port to the internet without HTTPS in front of it.
