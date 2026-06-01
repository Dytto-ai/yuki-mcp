import { test } from "node:test";
import assert from "node:assert/strict";
import { OPERATIONS } from "../src/operations.generated.js";

const byName = (n: string) => {
  const op = OPERATIONS.find((o) => o.toolName === n);
  assert.ok(op, `operation ${n} should exist`);
  return op!;
};

test("manifest covers all Postman + WSDL-discovered operations", () => {
  // 84 from the Postman collection + 18 discovered from live WSDLs
  assert.equal(OPERATIONS.length, 102);
});

test("tool names are unique and valid MCP identifiers", () => {
  const names = OPERATIONS.map((o) => o.toolName);
  assert.equal(new Set(names).size, names.length);
  for (const n of names) assert.match(n, /^[a-z0-9_]{1,64}$/);
});

test("every operation has a wrapper and SOAPAction", () => {
  for (const op of OPERATIONS) {
    assert.ok(op.wrapper, `${op.toolName} wrapper`);
    assert.equal(op.soapAction, `http://www.theyukicompany.com/${op.wrapper}`);
    assert.match(op.service, /\.asmx$/);
  }
});

test("ProcessSalesInvoice maps to the plural wrapper", () => {
  const op = byName("sales_process_sales_invoice");
  assert.equal(op.wrapper, "ProcessSalesInvoices");
});

test("xmlDoc param is raw, has no parsed child tree, carries the template", () => {
  const op = byName("sales_process_sales_invoice");
  const xmlDoc = op.params.find((p) => p.name === "xmlDoc");
  assert.ok(xmlDoc);
  assert.equal(xmlDoc!.raw, true);
  assert.equal(xmlDoc!.children, undefined);
  assert.match(xmlDoc!.sample ?? "", /<SalesInvoices/);
});

test("auth/domain roles are classified correctly", () => {
  const bal = byName("accounting_gl_account_balance");
  const session = bal.params.find((p) => p.name === "sessionID");
  const admin = bal.params.find((p) => p.name === "administrationID");
  const date = bal.params.find((p) => p.name === "transactionDate");
  assert.equal(session!.role, "session");
  assert.equal(admin!.role, "domain");
  assert.equal(date!.role, "user");
});

test("default-xmlns body (Integration) parses", () => {
  const op = byName("integration_get_administration_data");
  assert.equal(op.wrapper, "GetAdministrationData");
  assert.deepEqual(
    op.params.map((p) => p.name),
    ["sessionId", "administrationId"],
  );
});

test("malformed GetCustomPaymentMethods body parses without the stray child", () => {
  const op = byName("accountinginfo_get_custom_payment_methods");
  assert.equal(op.wrapper, "GetCustomPaymentMethods");
  assert.deepEqual(
    op.params.map((p) => p.name),
    ["sessionID", "administrationID"],
  );
});

test("UpdateProject exposes the nested project container", () => {
  const op = byName("project_update_project");
  const project = op.params.find((p) => p.name === "project");
  assert.ok(project!.children && project!.children.length > 0);
  const childNames = project!.children!.map((c) => c.name);
  assert.ok(childNames.includes("Description"));
  assert.ok(childNames.includes("BudgetCosts"));
});

test("optional params are flagged from <!--Optional:--> markers", () => {
  const op = byName("archive_search_documents");
  const searchText = op.params.find((p) => p.name === "searchText");
  assert.equal(searchText!.required, false);
});

test("the Authenticate operation exists for the session manager", () => {
  assert.ok(OPERATIONS.some((o) => o.wrapper === "Authenticate"));
});

test("mutating ops are flagged by verb prefix + explicit overrides", () => {
  const mutating = OPERATIONS.filter((o) => o.mutating).map((o) => o.toolName).sort();
  assert.deepEqual(mutating, [
    "accounting_process_journal",
    "archive_upload_document",
    "archive_upload_document_with_attachment",
    "archive_upload_document_with_data",
    "contact_update_contact",
    "domains_add_domain_user",
    "domains_create_domain",
    "domains_create_trial_domain",
    "domains_lyanthe_recognition_engine",
    "domains_update_domain_functions",
    "pettycash_import_single_statement_line",
    "pettycash_import_single_statement_project_line",
    "pettycash_import_statement",
    "project_update_project",
    "sales_process_recognized_sales_invoices",
    "sales_process_sales_invoice",
  ]);
  // Authenticate, Get*, and Set* are not mutating
  assert.equal(OPERATIONS.find((o) => o.toolName === "general_authenticate")!.mutating, false);
  assert.equal(OPERATIONS.find((o) => o.toolName === "general_set_current_domain")!.mutating, false);
});

test("WSDL-discovered operations are present", () => {
  const wsdlExpected = [
    "accounting_outstanding_creditor_with_payment_reference",
    "accounting_outstanding_debtor_with_payment_reference",
    "accountinginfo_get_contact_default_values",
    "accountinginfo_get_financial_year_modified_date",
    "archive_document_download_url",
    "archive_upload_document",
    "sales_process_recognized_sales_invoices",
    "sales_get_sales_items",
    "domains_create_domain",
    "domains_add_domain_user",
  ];
  for (const name of wsdlExpected) {
    assert.ok(
      OPERATIONS.some((o) => o.toolName === name),
      `expected WSDL-discovered op ${name}`,
    );
  }
});
