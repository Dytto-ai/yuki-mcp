#!/usr/bin/env node
/** Yuki MCP server — exposes every Yuki SOAP operation as an MCP tool. */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z, type ZodTypeAny } from "zod";
import { OPERATIONS, type Operation, type OpParam } from "./operations.generated.js";
import { loadConfig } from "./config.js";
import { SessionManager } from "./session.js";
import { callOperation, SoapFault } from "./soap.js";

const config = loadConfig();
const session = new SessionManager(config);

const isDomainParam = (name: string) => /domain/i.test(name);

function describeParam(p: OpParam): string {
  const bits: string[] = [];
  if (!p.required) bits.push("optional");
  if (p.sample) {
    bits.push(
      p.sample.length > 200
        ? `template:\n${p.sample}`
        : `example: ${p.sample}`,
    );
  }
  return bits.join(" — ");
}

/** Build a zod schema for one user/domain param (recursing into containers). */
function paramSchema(p: OpParam): ZodTypeAny {
  let schema: ZodTypeAny;
  if (p.children && p.children.length) {
    const shape: Record<string, ZodTypeAny> = {};
    for (const c of p.children) shape[c.name] = paramSchema(c);
    schema = z.object(shape);
  } else {
    schema = z.string();
  }
  const desc = describeParam(p);
  if (desc) schema = schema.describe(desc);
  // Domain params are always optional (env default fallback); user params
  // follow the collection's required flag.
  if (p.role === "domain" || !p.required) schema = schema.optional();
  return schema;
}

/** ZodRawShape for an operation — only user and domain params are exposed. */
function inputSchema(op: Operation): Record<string, ZodTypeAny> {
  const shape: Record<string, ZodTypeAny> = {};
  for (const p of op.params) {
    if (p.role === "session" || p.role === "apikey") continue;
    shape[p.name] = paramSchema(p);
  }
  return shape;
}

/** Resolve auth/domain params and run the call, retrying once on a stale session. */
async function execute(
  op: Operation,
  userArgs: Record<string, unknown>,
): Promise<unknown> {
  const hasSession = op.params.some((p) => p.role === "session");

  const buildArgs = async (): Promise<Record<string, unknown>> => {
    const args: Record<string, unknown> = { ...userArgs };
    for (const p of op.params) {
      if (p.role === "session") {
        args[p.name] = await session.getSession();
      } else if (p.role === "apikey") {
        args[p.name] = config.apiKey;
      } else if (p.role === "domain") {
        if (args[p.name] === undefined || args[p.name] === "") {
          const def = isDomainParam(p.name)
            ? config.defaultDomainId
            : config.defaultAdministrationId;
          if (def) {
            args[p.name] = def;
          } else if (p.required) {
            const envVar = isDomainParam(p.name)
              ? "YUKI_DEFAULT_DOMAIN_ID"
              : "YUKI_DEFAULT_ADMINISTRATION_ID";
            throw new Error(
              `Missing "${p.name}" — pass it explicitly or set ${envVar}.`,
            );
          }
        }
      }
    }
    return args;
  };

  try {
    return await callOperation(op, await buildArgs(), config.baseUrl);
  } catch (e) {
    if (hasSession && e instanceof SoapFault && /session/i.test(e.message)) {
      session.invalidate();
      return await callOperation(op, await buildArgs(), config.baseUrl);
    }
    throw e;
  }
}

const server = new McpServer({ name: "yuki", version: "1.0.0" });

const visibleOps = config.readOnly
  ? OPERATIONS.filter((o) => !o.mutating)
  : OPERATIONS;

for (const op of visibleOps) {
  const description =
    op.description ||
    `Yuki ${op.wrapper} operation (${op.service.replace(/\.asmx$/, "")} webservice).`;

  server.registerTool(
    op.toolName,
    { description, inputSchema: inputSchema(op) },
    async (args: Record<string, unknown>) => {
      try {
        const result = await execute(op, args ?? {});
        const text =
          typeof result === "string"
            ? result
            : JSON.stringify(result, null, 2);
        return { content: [{ type: "text" as const, text: text || "(empty result)" }] };
      } catch (e) {
        return {
          content: [
            { type: "text" as const, text: `Error: ${(e as Error).message}` },
          ],
          isError: true,
        };
      }
    },
  );
}

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(
  `yuki-mcp ready — ${visibleOps.length}/${OPERATIONS.length} tools` +
    (config.readOnly ? " (read-only)" : "") +
    `, base ${config.baseUrl}`,
);
