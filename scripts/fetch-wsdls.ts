/**
 * Fetch the live WSDL for every Yuki webservice and cache it locally.
 *
 * The Postman collection committed at collection/yuki-collection.json is the
 * curated set Yuki publishes for integrators, but the live services expose a
 * handful of additional operations not documented there. Caching the WSDLs
 * lets generate-operations.ts merge those in without network access at build
 * time.
 *
 * Run: npm run fetch-wsdls
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "collection", "wsdl");
mkdirSync(outDir, { recursive: true });

const BASE = process.env.YUKI_BASE_URL ?? "https://api.yukiworks.be/ws";

const SERVICES = [
  "Accounting",
  "AccountingInfo",
  "Archive",
  "Sales",
  "Pettycash",
  "Contact",
  "Vat",
  "Domains",
  "FiscalTable",
  "Backoffice",
  "Projects",
  "ChangeDigest",
  "Integration",
];

async function main() {
  for (const svc of SERVICES) {
    const url = `${BASE}/${svc}.asmx?WSDL`;
    process.stdout.write(`  ${svc.padEnd(18)} `);
    try {
      const res = await fetch(url);
      const xml = await res.text();
      if (!res.ok || !xml.includes("wsdl:definitions")) {
        console.log(`✘ HTTP ${res.status} (${xml.slice(0, 80)})`);
        continue;
      }
      writeFileSync(join(outDir, `${svc}.asmx.wsdl`), xml);
      console.log(`✔ ${xml.length} bytes`);
    } catch (e) {
      console.log(`✘ ${(e as Error).message}`);
    }
  }
}

main();
