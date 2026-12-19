# ESC AI Connectivity

## Supported user paths

ESC supports two product-facing paths:

1. **MCP** for external AI clients.
   - OAuth: `https://admin.esc.vn/wp-json/mcp/mcp-oauth-server`
   - ESC API key: `https://admin.esc.vn/wp-json/mcp/esc-ai-content`
   - WordPress UI: **Công cụ → Kết nối MCP**
2. **ESC AI in WordPress Admin** for ordinary customers.
   - Shared company/site model configuration.
   - Per-WordPress-user authorization for every write.
   - Chat, private image attachments, model priority/fallback, and confirmed editorial actions.

The former GitHub encrypted publishing bridge is retired. Customers are not required to have a GitHub account.

## Role of GitHub Actions

GitHub Actions remains infrastructure for:
- controlled deployment,
- production QA / Playwright,
- build operations,
- explicitly designed heavy asynchronous jobs.

Post CRUD from the built-in WordPress assistant does **not** hop through GitHub Actions.

## Security boundary

- MCP identity and WordPress Admin identity remain separate authenticated entry paths.
- Both ultimately respect WordPress capabilities.
- LLM API keys are stored only by the encrypted server-side key vault.
- WordPress Admin REST calls use the logged-in cookie session plus `X-WP-Nonce`.
- AI-proposed writes require a server-side one-time action token and an explicit confirmation click.
