import { test } from "node:test";
import assert from "node:assert/strict";
import { buildEnvelope, parseResponse, SoapFault } from "../src/soap.js";
import { OPERATIONS } from "../src/operations.generated.js";

const byName = (n: string) => OPERATIONS.find((o) => o.toolName === n)!;

test("buildEnvelope emits the wrapper in the Yuki namespace", () => {
  const env = buildEnvelope(byName("accounting_gl_account_balance"), {
    sessionID: "SID",
    administrationID: "ADM",
    transactionDate: "2024-12-31",
  });
  assert.match(env, /<GLAccountBalance xmlns="http:\/\/www\.theyukicompany\.com\/">/);
  assert.match(env, /<sessionID>SID<\/sessionID>/);
  assert.match(env, /<transactionDate>2024-12-31<\/transactionDate>/);
});

test("buildEnvelope omits unset optional params", () => {
  const env = buildEnvelope(byName("archive_search_documents"), {
    sessionID: "SID",
    searchOption: "All",
  });
  assert.doesNotMatch(env, /<searchText>/);
  assert.match(env, /<searchOption>All<\/searchOption>/);
});

test("buildEnvelope keeps xmlDoc content unescaped", () => {
  const env = buildEnvelope(byName("sales_process_sales_invoice"), {
    sessionId: "SID",
    administrationId: "ADM",
    xmlDoc: "<SalesInvoices><SalesInvoice/></SalesInvoices>",
  });
  assert.match(env, /<xmlDoc><SalesInvoices><SalesInvoice\/><\/SalesInvoices><\/xmlDoc>/);
});

test("buildEnvelope escapes ordinary text params", () => {
  const env = buildEnvelope(byName("accounting_check_outstanding_item"), {
    sessionID: "SID",
    Reference: "A & B <test>",
  });
  assert.match(env, /<Reference>A &amp; B &lt;test&gt;<\/Reference>/);
});

test("buildEnvelope renders nested container params", () => {
  const env = buildEnvelope(byName("project_update_project"), {
    sessionID: "SID",
    administrationID: "ADM",
    project: { Description: "My Project", Code: "P1" },
  });
  assert.match(env, /<project><Description>My Project<\/Description><Code>P1<\/Code><\/project>/);
});

test("parseResponse extracts a simple result value", () => {
  const xml = `<?xml version="1.0"?>
    <soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
      <soap:Body>
        <AuthenticateResponse xmlns="http://www.theyukicompany.com/">
          <AuthenticateResult>a00912fb-558c-4165-a521-d3a095f88cc7</AuthenticateResult>
        </AuthenticateResponse>
      </soap:Body>
    </soap:Envelope>`;
  assert.equal(parseResponse(xml), "a00912fb-558c-4165-a521-d3a095f88cc7");
});

test("parseResponse throws SoapFault on a fault response", () => {
  const xml = `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
      <soap:Body>
        <soap:Fault>
          <faultcode>soap:Server</faultcode>
          <faultstring>API-key has no rights to access this web service</faultstring>
        </soap:Fault>
      </soap:Body>
    </soap:Envelope>`;
  assert.throws(
    () => parseResponse(xml),
    (e: unknown) =>
      e instanceof SoapFault && /no rights/.test((e as Error).message),
  );
});

test("parseResponse re-parses a result that is itself escaped XML", () => {
  const xml = `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
      <soap:Body>
        <DomainsResponse xmlns="http://www.theyukicompany.com/">
          <DomainsResult>&lt;Domains&gt;&lt;Domain&gt;Acme&lt;/Domain&gt;&lt;/Domains&gt;</DomainsResult>
        </DomainsResponse>
      </soap:Body>
    </soap:Envelope>`;
  const result = parseResponse(xml) as { Domains: { Domain: string } };
  assert.equal(result.Domains.Domain, "Acme");
});
