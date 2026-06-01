# Yuki MCP

An [MCP](https://modelcontextprotocol.io) server that exposes the [Yuki](https://yuki.be)
accounting SOAP webservices as tools — **102 operations** across accounting,
archive, contacts, sales, VAT, domains and more.

The server does the SOAP plumbing for you: it authenticates with your API key,
caches the session, builds the XML envelopes, and parses responses into JSON.
You just call tools with plain arguments.

> By default every tool is available, including the 16 that mutate data. Set
> `YUKI_READ_ONLY=1` to expose only the read operations — see
> [Read-only mode](#read-only-mode).

## Requirements

- Node.js 18+
- A Yuki API key (administration-, domain-, or portal-level access key)

## Setup

```bash
git clone https://github.com/Dytto-ai/yuki-mcp.git
cd yuki-mcp
npm install
npm run build
```

This compiles the server to `build/index.js`.

## Install in Claude Code

Fastest path — register it with the Claude Code CLI, pointing at the absolute
path of the `build/index.js` you just built:

```bash
claude mcp add yuki \
  --env YUKI_API_KEY=your-api-key-here \
  -- node /absolute/path/to/yuki-mcp/build/index.js
```

Add `-s user` to make it available in every project; omit it to scope the
server to the current project. Restart Claude Code and the Yuki tools appear.

Prefer editing config by hand? Add this to `.mcp.json` (project) or
`~/.claude.json` (global):

```json
{
  "mcpServers": {
    "yuki": {
      "command": "node",
      "args": ["/absolute/path/to/yuki-mcp/build/index.js"],
      "env": {
        "YUKI_API_KEY": "your-api-key-here"
      }
    }
  }
}
```

## Install in Claude Desktop

Add the same `yuki` entry under `mcpServers` in `claude_desktop_config.json`,
then restart the app.

Optionally add `YUKI_DEFAULT_ADMINISTRATION_ID` / `YUKI_DEFAULT_DOMAIN_ID` to the
`env` block so you don't have to pass those IDs on every call.

## Configuration

Everything is configured through environment variables:

| Variable | Required | Description |
|---|---|---|
| `YUKI_API_KEY` | yes | Yuki access key (administration, domain, or portal level). |
| `YUKI_DEFAULT_ADMINISTRATION_ID` | no | Default `administrationID` for administration-scoped tools. |
| `YUKI_DEFAULT_DOMAIN_ID` | no | Default `domainID` for domain-scoped tools. |
| `YUKI_BASE_URL` | no | Webservice base URL. Default `https://api.yukiworks.be/ws` (works for both Yuki Belgium and Netherlands; use the `.nl` host if preferred). |
| `YUKI_READ_ONLY` | no | Set to `1` to hide the 16 data-mutating tools. |

For local runs (tests, smoke) you can put these in a `.env` file — see
[.env.example](.env.example).

## Read-only mode

By default all 102 tools are registered. Set `YUKI_READ_ONLY=1` and the 16
mutating tools below are not registered at all (they never appear in
`tools/list`):

`accounting_process_journal`, `archive_upload_document`,
`archive_upload_document_with_attachment`, `archive_upload_document_with_data`,
`contact_update_contact`, `domains_add_domain_user`, `domains_create_domain`,
`domains_create_trial_domain`, `domains_lyanthe_recognition_engine`,
`domains_update_domain_functions`, `pettycash_import_single_statement_line`,
`pettycash_import_single_statement_project_line`, `pettycash_import_statement`,
`project_update_project`, `sales_process_recognized_sales_invoices`,
`sales_process_sales_invoice`.

## Using the tools

Tools are named `<service>_<operation>` in snake_case, for example:

- `general_authenticate`, `general_administrations`, `general_domains`
- `accounting_gl_account_balance`, `accounting_outstanding_debtor_items`
- `accountinginfo_get_transactions`, `accountinginfo_get_gl_account_scheme`
- `archive_search_documents`, `archive_documents`
- `contact_search_contacts`, `contact_update_contact`
- `sales_process_sales_invoice`, `vat_active_vat_codes_list`

What you do **not** pass:

- **Session** — the server calls `Authenticate` with `YUKI_API_KEY` on demand,
  caches the session for 24h, and injects it automatically. It also
  re-authenticates and retries once if a session goes stale.
- **`administrationID` / `domainID`** — optional on every tool; if omitted they
  fall back to the `YUKI_DEFAULT_*` env vars. Pass them explicitly to override.

Operations that take a nested XML document (`sales_process_sales_invoice`,
`accounting_process_journal`, `contact_update_contact`) accept that document as a
single `xmlDoc` string parameter — the expected template is in the parameter's
description.

## Regenerating the operation manifest

`src/operations.generated.ts` is generated from two sources:

1. **Postman export** — `collection/yuki-collection.json`. Curated set with
   sample bodies and descriptions (84 operations).
2. **Live WSDLs** — `collection/wsdl/*.asmx.wsdl`. Operations the Postman
   collection omits (18 more) get folded in from these.

If Yuki updates either, regenerate:

```bash
npm run fetch-wsdls   # refresh the cached WSDLs (optional)
npm run generate      # rebuild src/operations.generated.ts
npm run build
```

## Testing

```bash
npm test                    # unit tests — manifest + SOAP envelope/parsing (no network)
YUKI_SMOKE=1 npm run smoke  # live: authenticate + read-only calls
YUKI_SMOKE=1 npm run e2e    # live: spawn the server over stdio, list + call tools
```

The live tests need a valid `YUKI_API_KEY` (via the environment or a local
`.env` file). `npm test` never touches the network.

## How it works

- `collection/yuki-collection.json` — committed Postman export, source of truth
  for descriptions and sample bodies.
- `collection/wsdl/*.asmx.wsdl` — cached Yuki WSDLs, source for operations the
  Postman collection omits.
- `scripts/generate-operations.ts` — parses both into a typed manifest.
- `src/operations.generated.ts` — generated manifest of all 102 operations.
- `src/soap.ts` — builds SOAP envelopes, calls the webservices, parses responses.
- `src/session.ts` — authenticates and caches the 24h session.
- `src/index.ts` — registers one MCP tool per operation.

## License

[MIT](LICENSE)
