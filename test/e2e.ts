/** Opt-in end-to-end test: spawns the built MCP server over stdio, lists the
 *  tools, and calls one against the live API.
 *  Run with:  YUKI_SMOKE=1 npm run e2e   (needs a valid YUKI_API_KEY) */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { loadDotEnv } from "../src/config.js";

loadDotEnv();

if (!process.env.YUKI_SMOKE) {
  console.log("Skipped — set YUKI_SMOKE=1 (and YUKI_API_KEY) to run the e2e test.");
  process.exit(0);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function main() {
  const transport = new StdioClientTransport({
    command: "node",
    args: [join(root, "build", "index.js")],
    env: {
      YUKI_API_KEY: process.env.YUKI_API_KEY!,
      YUKI_BASE_URL: process.env.YUKI_BASE_URL ?? "https://api.yukiworks.be/ws",
    },
  });
  const client = new Client({ name: "e2e", version: "1.0.0" });
  await client.connect(transport);

  const { tools } = await client.listTools();
  console.log(`✔ tools/list -> ${tools.length} tools`);
  // 84 Postman + 18 WSDL-discovered = 102 in full mode.
  if (tools.length !== 102) throw new Error(`expected 102 tools, got ${tools.length}`);

  const res = await client.callTool({ name: "general_domains", arguments: {} });
  const text = (res.content as { type: string; text: string }[])[0].text;
  console.log(`✔ general_domains ->\n${text}`);
  if (res.isError) throw new Error("general_domains returned an error");
  if (!/Domain/.test(text)) throw new Error("unexpected general_domains result");

  await client.close();
  console.log("✔ e2e passed");
}

main().catch((e) => {
  console.error("✘ e2e failed:", e);
  process.exit(1);
});
