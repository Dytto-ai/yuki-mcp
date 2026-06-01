/** Environment configuration for the Yuki MCP server. */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/** Minimal .env loader for local dev (tests, smoke). The MCP client normally
 *  supplies env directly, so this only fills in vars that are not already set. */
export function loadDotEnv(): void {
  const path = join(process.cwd(), ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1];
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

export interface Config {
  apiKey: string;
  baseUrl: string;
  defaultAdministrationId?: string;
  defaultDomainId?: string;
  /** When true, mutating operations are not registered as tools at all. */
  readOnly: boolean;
}

export function loadConfig(): Config {
  loadDotEnv();
  const apiKey = process.env.YUKI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "YUKI_API_KEY is not set. Provide it via the MCP server's env config " +
        "(or a .env file for local runs).",
    );
  }
  const baseUrl = (
    process.env.YUKI_BASE_URL?.trim() || "https://api.yukiworks.be/ws"
  ).replace(/\/+$/, "");
  const readOnly = /^(1|true|yes)$/i.test(process.env.YUKI_READ_ONLY?.trim() ?? "");
  return {
    apiKey,
    baseUrl,
    defaultAdministrationId:
      process.env.YUKI_DEFAULT_ADMINISTRATION_ID?.trim() || undefined,
    defaultDomainId: process.env.YUKI_DEFAULT_DOMAIN_ID?.trim() || undefined,
    readOnly,
  };
}
