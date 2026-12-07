# Bring! MCP for Home Assistant

An MCP server for your [Bring!](https://www.getbring.com/) shopping lists, running as a Home Assistant app. AI clients such as Claude can then read and edit your lists.

## 1. Install in Home Assistant

Requires Home Assistant OS or a Supervised install.

1. Go to **Settings → Apps → App Store**, open **⋮ → Repositories**, and add:
   ```
   https://github.com/maxschnee-dev/bring-mcp
   ```
2. Refresh the store, open **Bring! MCP**, and click **Install**.
3. On the **Configuration** tab, enter your Bring! email and password. Change the port under **Network** if you want (default `3000`).
4. Start the app, then open the **Log** tab and copy the token from the line:
   ```
   Bearer token for MCP clients: <token>
   ```

The server runs at `http://homeassistant.local:3000/mcp`. Every request must include the header `Authorization: Bearer <token>`.

## 2. Connect Claude with the bearer token

**Claude Code**

```bash
claude mcp add --transport http bring http://homeassistant.local:3000/mcp \
  --header "Authorization: Bearer <token>"
```

**Claude Desktop** (through [`mcp-remote`](https://www.npmjs.com/package/mcp-remote), which requires Node.js). Add this to `claude_desktop_config.json` and restart Claude:

```json
{
  "mcpServers": {
    "bring": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://homeassistant.local:3000/mcp",
        "--allow-http",
        "--header",
        "Authorization:${AUTH_HEADER}"
      ],
      "env": { "AUTH_HEADER": "Bearer <token>" }
    }
  }
}
```

Then ask something like "What's on my Bring! shopping list?"

Anyone with the token can read and change your lists. Don't expose the port to the internet without HTTPS in front of it.

## Disclaimer

This is a personal project. It is not affiliated with or endorsed by Bring! Labs AG, or by the author of the original bring-mcp project. It uses an **unofficial Bring! API**, which may change or be blocked at any time. If that happens, this server may stop working without notice.

## Thanks

- [Florian Wittkamp](https://github.com/florianwittkamp) for [bring-mcp](https://github.com/florianwittkamp/bring-mcp), which this project is forked from.
- [foxriver76](https://github.com/foxriver76) for [node-bring-api](https://github.com/foxriver76/node-bring-api) (`bring-shopping`), the unofficial Bring! API client this server uses.

MIT License.
