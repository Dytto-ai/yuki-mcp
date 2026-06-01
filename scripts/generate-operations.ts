/**
 * Codegen: emits src/operations.generated.ts — the typed manifest of all Yuki
 * SOAP operations.
 *
 * Two sources are merged:
 *   1. collection/yuki-collection.json — Yuki's curated Postman collection
 *      (rich descriptions, sample bodies; the SOAP bodies are inconsistent
 *      enough that we use a tolerant tokenizer rather than a strict XML parser).
 *   2. collection/wsdl/*.asmx.wsdl — cached WSDLs from each live webservice.
 *      The live services expose ~15 operations not documented in the Postman
 *      collection (Outstanding…WithPaymentReference, ProcessRecognizedSalesInvoices,
 *      UploadDocument, CreateDomain, …); these get folded in from WSDL.
 *
 * Postman wins on overlap (it has descriptions and example values); WSDL fills
 * the gaps.
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { XMLParser } from "fast-xml-parser";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const collection = JSON.parse(
  readFileSync(join(root, "collection", "yuki-collection.json"), "utf8"),
);

type TokKind = "open" | "close" | "selfclose" | "comment" | "text";
interface Tok {
  kind: TokKind;
  local?: string;
  text?: string;
}

const localName = (qName: string) => qName.replace(/^[^:]+:/, "");

function tokenize(xml: string): Tok[] {
  const re =
    /<!--([\s\S]*?)-->|<\/\s*([A-Za-z_][\w.:-]*)\s*>|<\s*([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)\s*(\/?)>|([^<]+)/g;
  const toks: Tok[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    if (m[1] !== undefined) toks.push({ kind: "comment", text: m[1].trim() });
    else if (m[2] !== undefined) toks.push({ kind: "close", local: localName(m[2]) });
    else if (m[3] !== undefined)
      toks.push({ kind: m[5] === "/" ? "selfclose" : "open", local: localName(m[3]) });
    else if (m[6] !== undefined) {
      const t = m[6].trim();
      if (t) toks.push({ kind: "text", text: m[6] });
    }
  }
  return toks;
}

interface ParsedParam {
  name: string;
  required: boolean;
  sample?: string;
  children: ParsedParam[];
}

/** Walk tokens of a SOAP body and return the wrapper element name + param tree. */
function parseBody(raw: string): { wrapper: string; params: ParsedParam[] } {
  const toks = tokenize(raw);
  const bodyIdx = toks.findIndex((t) => t.kind === "open" && t.local === "Body");
  if (bodyIdx === -1) throw new Error("no soap Body found");

  // First element after Body is the operation wrapper.
  let i = bodyIdx + 1;
  while (i < toks.length && toks[i].kind !== "open" && toks[i].kind !== "selfclose") i++;
  if (i >= toks.length) throw new Error("no wrapper element found");
  const wrapper = toks[i].local!;
  if (toks[i].kind === "selfclose") return { wrapper, params: [] };

  const rootParam: ParsedParam = { name: wrapper, required: true, children: [] };
  const stack: ParsedParam[] = [rootParam];
  let pendingOptional = false;

  for (let j = i + 1; j < toks.length; j++) {
    const t = toks[j];
    const top = stack[stack.length - 1];
    if (t.kind === "comment") {
      if (/optional/i.test(t.text ?? "")) pendingOptional = true;
      continue;
    }
    if (t.kind === "text") {
      top.sample = ((top.sample ?? "") + t.text!).trim() || undefined;
      continue;
    }
    if (t.kind === "open" || t.kind === "selfclose") {
      // The malformed GetCustomPaymentMethods re-opens the wrapper; stop there.
      if (t.local === wrapper) break;
      const p: ParsedParam = {
        name: t.local!,
        required: !pendingOptional,
        children: [],
      };
      pendingOptional = false;
      top.children.push(p);
      if (t.kind === "open") stack.push(p);
      continue;
    }
    if (t.kind === "close") {
      if (t.local === "Body" || t.local === "Envelope") break;
      if (stack.length > 1 && t.local === top.name) stack.pop();
      continue;
    }
  }
  return { wrapper, params: rootParam.children };
}

const SESSION_NAMES = new Set(["sessionid"]);
const APIKEY_NAMES = new Set(["accesskey"]);
const DOMAIN_NAMES = new Set(["administrationid", "domainid", "domain"]);

function roleOf(name: string): "session" | "apikey" | "domain" | "user" {
  const n = name.toLowerCase();
  if (SESSION_NAMES.has(n)) return "session";
  if (APIKEY_NAMES.has(n)) return "apikey";
  if (DOMAIN_NAMES.has(n)) return "domain";
  return "user";
}

const isPlaceholder = (s?: string) => !!s && /^\{\{.*\}\}$/.test(s.trim());

function snake(s: string): string {
  return s
    .trim()
    .replace(/[\s]+/g, "_")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .toLowerCase();
}

interface OutParam {
  name: string;
  role: "session" | "apikey" | "domain" | "user";
  required: boolean;
  raw?: boolean;
  sample?: string;
  children?: OutParam[];
}
interface OutOp {
  toolName: string;
  service: string;
  wrapper: string;
  soapAction: string;
  description: string;
  /** True for data-mutating operations (Process/Update/Upload/Import verbs).
   *  Used to filter the tool list when YUKI_READ_ONLY is set. */
  mutating: boolean;
  params: OutParam[];
}

const MUTATING_VERB = /^(Process|Update|Upload|Import|Create|Add)/;
// Operations that mutate but don't start with one of the verbs above.
const MUTATING_EXTRA = new Set<string>([
  "LyantheRecognitionEngine", // toggles the Lyanthe OCR engine for a domain
]);

function convertParam(p: ParsedParam): OutParam {
  const out: OutParam = {
    name: p.name,
    role: roleOf(p.name),
    required: p.required,
  };
  if (p.name.toLowerCase() === "xmldoc") out.raw = true;
  if (p.sample && !isPlaceholder(p.sample)) out.sample = p.sample;
  if (p.children.length) out.children = p.children.map(convertParam);
  return out;
}

const items: any[] = collection.collection.item;
const ops: OutOp[] = [];
const usedNames = new Set<string>();

for (const item of items) {
  const rawBody: string = item.request?.body?.raw ?? "";
  if (!rawBody.trim()) {
    console.warn(`SKIP (no body): ${item.name}`);
    continue;
  }
  let parsed;
  try {
    parsed = parseBody(rawBody);
  } catch (e) {
    console.warn(`SKIP (parse failed: ${(e as Error).message}): ${item.name}`);
    continue;
  }

  const dashIdx = item.name.indexOf("-");
  const servicePart = dashIdx >= 0 ? item.name.slice(0, dashIdx) : "general";
  const opPart = dashIdx >= 0 ? item.name.slice(dashIdx + 1) : item.name;

  let toolName = `${snake(servicePart)}_${snake(opPart)}`;
  if (usedNames.has(toolName)) {
    let n = 2;
    while (usedNames.has(`${toolName}_${n}`)) n++;
    toolName = `${toolName}_${n}`;
  }
  usedNames.add(toolName);

  // .asmx filename from the request URL path.
  const pathSegs: string[] = item.request?.url?.path ?? [];
  const asmx = pathSegs[pathSegs.length - 1] ?? "Sales.asmx";

  // Drop self-referential children (malformed-body artifact).
  const params = parsed.params
    .filter((p) => p.name !== parsed.wrapper)
    .map(convertParam);

  // xmlDoc params carry a nested XML document. Treat the whole document as a
  // single raw string param; its sample value is the template from the
  // collection (not a parsed child tree).
  for (const p of params) {
    if (p.name.toLowerCase() === "xmldoc") {
      const m = rawBody.match(/<[\w.:-]*xmlDoc>([\s\S]*?)<\/[\w.:-]*xmlDoc>/i);
      p.raw = true;
      delete p.children;
      p.sample = m ? m[1].trim() : undefined;
    }
  }

  ops.push({
    toolName,
    service: asmx,
    wrapper: parsed.wrapper,
    soapAction: `http://www.theyukicompany.com/${parsed.wrapper}`,
    description: (item.request?.description ?? "").trim(),
    mutating: MUTATING_VERB.test(parsed.wrapper) || MUTATING_EXTRA.has(parsed.wrapper),
    params,
  });
}

// ─── WSDL merge: fold in operations the live services expose but Postman omits.

interface WsdlOp {
  service: string;
  wrapper: string;
  params: { name: string; required: boolean }[];
}

function loadWsdlOps(): WsdlOp[] {
  const wsdlDir = join(root, "collection", "wsdl");
  if (!existsSync(wsdlDir)) return [];

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    removeNSPrefix: true,
  });

  const out: WsdlOp[] = [];
  for (const f of readdirSync(wsdlDir)) {
    if (!f.endsWith(".wsdl")) continue;
    const xml = readFileSync(join(wsdlDir, f), "utf8");
    const service = f.replace(/\.wsdl$/, ""); // e.g. "Sales.asmx"
    let doc: Record<string, unknown>;
    try {
      doc = parser.parse(xml) as Record<string, unknown>;
    } catch {
      continue;
    }
    const defs = doc.definitions as Record<string, unknown> | undefined;
    const types = defs?.types as Record<string, unknown> | undefined;
    if (!types) continue;

    // Real operations are listed under <wsdl:portType><wsdl:operation>.
    // The schema also defines element type aliases (ArrayOf…, decimal, etc.)
    // as top-level elements — we filter those out using this whitelist.
    const portTypeRaw = defs?.portType;
    const portTypes = Array.isArray(portTypeRaw)
      ? portTypeRaw
      : portTypeRaw
        ? [portTypeRaw]
        : [];
    const realOps = new Set<string>();
    for (const pt of portTypes as Record<string, unknown>[]) {
      const opRaw = pt.operation;
      const ops2 = Array.isArray(opRaw) ? opRaw : opRaw ? [opRaw] : [];
      for (const o of ops2 as Record<string, unknown>[]) {
        const n = o["@_name"] as string | undefined;
        if (n) realOps.add(n);
      }
    }

    const schemaRaw = types.schema;
    const schemas = Array.isArray(schemaRaw) ? schemaRaw : schemaRaw ? [schemaRaw] : [];

    for (const s of schemas as Record<string, unknown>[]) {
      if (s["@_targetNamespace"] !== "http://www.theyukicompany.com/") continue;
      const elemRaw = s.element;
      const elems = Array.isArray(elemRaw) ? elemRaw : elemRaw ? [elemRaw] : [];

      for (const el of elems as Record<string, unknown>[]) {
        const name = el["@_name"] as string | undefined;
        if (!name || name.endsWith("Response")) continue;
        if (!realOps.has(name)) continue; // skip type aliases

        // Drill complexType > sequence > element[] for params.
        const complexType = el.complexType as Record<string, unknown> | undefined;
        const seq = complexType?.sequence as Record<string, unknown> | undefined;
        const childRaw = seq?.element;
        const children = Array.isArray(childRaw) ? childRaw : childRaw ? [childRaw] : [];

        const params = (children as Record<string, unknown>[]).map((p) => ({
          name: p["@_name"] as string,
          required: p["@_minOccurs"] !== "0",
        }));

        out.push({ service, wrapper: name, params });
      }
    }
  }
  return out;
}

const existingWrappers = new Set(ops.map((o) => o.wrapper));
const wsdlOps = loadWsdlOps();
let addedFromWsdl = 0;
for (const w of wsdlOps) {
  if (existingWrappers.has(w.wrapper)) continue;

  const servicePrefix = w.service.replace(/\.asmx$/i, "").toLowerCase();
  let toolName = `${servicePrefix}_${snake(w.wrapper)}`;
  if (usedNames.has(toolName)) {
    let n = 2;
    while (usedNames.has(`${toolName}_${n}`)) n++;
    toolName = `${toolName}_${n}`;
  }
  usedNames.add(toolName);

  const wsdlParams: OutParam[] = w.params.map((p) => {
    const out: OutParam = {
      name: p.name,
      role: roleOf(p.name),
      required: p.required,
    };
    if (p.name.toLowerCase() === "xmldoc") out.raw = true;
    return out;
  });

  ops.push({
    toolName,
    service: w.service,
    wrapper: w.wrapper,
    soapAction: `http://www.theyukicompany.com/${w.wrapper}`,
    description: `Yuki ${w.wrapper} operation on ${w.service} (discovered from the live WSDL; not in the curated Postman collection).`,
    mutating: MUTATING_VERB.test(w.wrapper) || MUTATING_EXTRA.has(w.wrapper),
    params: wsdlParams,
  });
  existingWrappers.add(w.wrapper);
  addedFromWsdl++;
}

ops.sort((a, b) => a.toolName.localeCompare(b.toolName));

const header = `// AUTO-GENERATED by scripts/generate-operations.ts — do not edit by hand.
// Regenerate with: npm run generate

export type ParamRole = "session" | "apikey" | "domain" | "user";

export interface OpParam {
  /** Exact SOAP element name (casing preserved). */
  name: string;
  role: ParamRole;
  required: boolean;
  /** When true the value is embedded unescaped (nested XML documents). */
  raw?: boolean;
  /** Example value from the Postman collection, if any. */
  sample?: string;
  /** Nested child elements for container params (e.g. UpdateProject's project). */
  children?: OpParam[];
}

export interface Operation {
  /** MCP tool name. */
  toolName: string;
  /** .asmx service filename, appended to YUKI_BASE_URL. */
  service: string;
  /** SOAP body wrapper element name. */
  wrapper: string;
  /** SOAPAction header value. */
  soapAction: string;
  description: string;
  /** True for data-mutating operations (Process/Update/Upload/Import verbs).
   *  Filtered out when the server runs with YUKI_READ_ONLY=1. */
  mutating: boolean;
  params: OpParam[];
}

export const OPERATIONS: Operation[] = ${JSON.stringify(ops, null, 2)};
`;

writeFileSync(join(root, "src", "operations.generated.ts"), header);
console.log(`Generated ${ops.length} operations -> src/operations.generated.ts`);
