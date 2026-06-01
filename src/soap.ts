/** Generic SOAP engine: builds envelopes from the operation manifest,
 *  calls the Yuki webservices, and parses the responses. */
import { XMLParser } from "fast-xml-parser";
import type { Operation, OpParam } from "./operations.generated.js";

const YUKI_NS = "http://www.theyukicompany.com/";

export class SoapFault extends Error {
  constructor(
    message: string,
    readonly faultCode?: string,
  ) {
    super(message);
    this.name = "SoapFault";
  }
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Render a single param element (recursing into container params). */
function renderParam(param: OpParam, value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (param.children && param.children.length) {
    if (typeof value !== "object") {
      throw new Error(`Param "${param.name}" expects an object`);
    }
    const inner = param.children
      .map((c) => renderParam(c, (value as Record<string, unknown>)[c.name]))
      .join("");
    return `<${param.name}>${inner}</${param.name}>`;
  }
  const content = param.raw ? String(value) : escapeXml(String(value));
  return `<${param.name}>${content}</${param.name}>`;
}

/** Build the full SOAP 1.1 envelope for an operation call. */
export function buildEnvelope(
  op: Operation,
  args: Record<string, unknown>,
): string {
  const body = op.params.map((p) => renderParam(p, args[p.name])).join("");
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soap:Body>` +
    `<${op.wrapper} xmlns="${YUKI_NS}">${body}</${op.wrapper}>` +
    `</soap:Body></soap:Envelope>`
  );
}

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
});

const keyEndingWith = (obj: object, suffix: RegExp): string | undefined =>
  Object.keys(obj).find((k) => suffix.test(k));

/** Parse a SOAP response, throwing SoapFault on faults, returning the result. */
export function parseResponse(xml: string): unknown {
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml);
  } catch {
    throw new Error(`Could not parse Yuki response as XML:\n${xml.slice(0, 500)}`);
  }

  const envKey = keyEndingWith(doc, /(^|:)Envelope$/);
  if (!envKey) {
    throw new Error(`Unexpected Yuki response:\n${xml.slice(0, 500)}`);
  }
  const env = doc[envKey] as Record<string, unknown>;
  const bodyKey = keyEndingWith(env, /(^|:)Body$/);
  if (!bodyKey) throw new Error("SOAP response had no Body");
  const body = env[bodyKey] as Record<string, unknown>;

  const faultKey = keyEndingWith(body, /(^|:)Fault$/);
  if (faultKey) {
    const fault = body[faultKey] as Record<string, unknown>;
    const msg =
      (fault.faultstring as string) ||
      (fault.Reason as string) ||
      JSON.stringify(fault);
    throw new SoapFault(String(msg), fault.faultcode as string | undefined);
  }

  // The single remaining child is the <OperationResponse> wrapper.
  const respKey = Object.keys(body)[0];
  if (!respKey) return null;
  const resp = body[respKey];
  if (typeof resp !== "object" || resp === null) return resp;

  const resultKey = keyEndingWith(resp, /Result$/);
  let result: unknown = resultKey
    ? (resp as Record<string, unknown>)[resultKey]
    : resp;

  // Some results are themselves an XML document returned as a string.
  if (typeof result === "string" && /^\s*</.test(result)) {
    try {
      result = parser.parse(result);
    } catch {
      /* keep the raw string */
    }
  }
  return result;
}

/** Call a Yuki operation and return the parsed result. */
export async function callOperation(
  op: Operation,
  args: Record<string, unknown>,
  baseUrl: string,
): Promise<unknown> {
  const url = `${baseUrl}/${op.service}`;
  const envelope = buildEnvelope(op, args);

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        SOAPAction: `"${op.soapAction}"`,
      },
      body: envelope,
    });
  } catch (e) {
    throw new Error(`Network error calling ${url}: ${(e as Error).message}`);
  }

  const text = await res.text();
  // ASMX returns HTTP 500 with a SOAP fault body; parse regardless of status.
  if (!text.trim()) {
    throw new Error(`Empty response from ${url} (HTTP ${res.status})`);
  }
  if (!/<[^>]*Envelope/.test(text)) {
    throw new Error(
      `HTTP ${res.status} from ${url} — non-SOAP response:\n${text.slice(0, 500)}`,
    );
  }
  return parseResponse(text);
}
