/** Opt-in live smoke test against a real Yuki environment.
 *  Run with:  YUKI_SMOKE=1 npm run smoke   (needs a valid YUKI_API_KEY) */
import { loadConfig, loadDotEnv } from "../src/config.js";
import { SessionManager } from "../src/session.js";
import { callOperation } from "../src/soap.js";
import { OPERATIONS } from "../src/operations.generated.js";

loadDotEnv();

if (!process.env.YUKI_SMOKE) {
  console.log("Skipped — set YUKI_SMOKE=1 (and YUKI_API_KEY) to run the live smoke test.");
  process.exit(0);
}

const config = loadConfig();
const session = new SessionManager(config);

const op = (name: string) => {
  const found = OPERATIONS.find((o) => o.toolName === name);
  if (!found) throw new Error(`operation ${name} not found`);
  return found;
};

async function main() {
  console.log(`Base URL: ${config.baseUrl}`);

  const sessionId = await session.getSession();
  console.log(`✔ Authenticate -> session ${sessionId}`);

  const admins = await callOperation(
    op("general_administrations"),
    { sessionID: sessionId },
    config.baseUrl,
  );
  console.log("✔ Administrations:", JSON.stringify(admins, null, 2));

  const domains = await callOperation(
    op("general_domains"),
    { sessionID: sessionId },
    config.baseUrl,
  );
  console.log("✔ Domains:", JSON.stringify(domains, null, 2));
}

main().catch((e) => {
  console.error("✘ Smoke test failed:", e);
  process.exit(1);
});
