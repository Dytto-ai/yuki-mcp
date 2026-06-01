/** Manages the Yuki session: authenticates with the API key and caches the
 *  session ID for its 24h lifetime. */
import { OPERATIONS } from "./operations.generated.js";
import { callOperation } from "./soap.js";
import type { Config } from "./config.js";

const AUTH_OP = OPERATIONS.find((o) => o.wrapper === "Authenticate");
if (!AUTH_OP) throw new Error("Authenticate operation missing from manifest");

const SESSION_TTL_MS = 23 * 60 * 60 * 1000; // 23h — conservative vs Yuki's 24h

export class SessionManager {
  private sessionId?: string;
  private expiresAt = 0;

  constructor(private readonly config: Config) {}

  async getSession(): Promise<string> {
    if (this.sessionId && Date.now() < this.expiresAt) return this.sessionId;
    return this.authenticate();
  }

  private async authenticate(): Promise<string> {
    const result = await callOperation(
      AUTH_OP!,
      { accessKey: this.config.apiKey },
      this.config.baseUrl,
    );
    const sid = String(result ?? "").trim();
    if (!/^[0-9a-f-]{20,}$/i.test(sid)) {
      throw new Error(
        `Authenticate did not return a session ID (response: ${JSON.stringify(result)}). ` +
          "Check that YUKI_API_KEY is valid.",
      );
    }
    this.sessionId = sid;
    this.expiresAt = Date.now() + SESSION_TTL_MS;
    return sid;
  }

  /** Drop the cached session so the next call re-authenticates. */
  invalidate(): void {
    this.sessionId = undefined;
    this.expiresAt = 0;
  }
}
