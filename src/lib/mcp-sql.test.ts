import test from "node:test";
import assert from "node:assert/strict";
import { assertSafeMcpSql, MCP_SQL_ALLOWED_TABLES, mcpSqlSchemaPayload } from "@/lib/mcp-sql";

test("allows plain SELECT on transactions", () => {
  const sql = assertSafeMcpSql(
    `SELECT t.date, t.amount FROM transactions t WHERE t.amount < 0 LIMIT 10`,
  );
  assert.match(sql, /FROM transactions/i);
});

test("allows WITH … SELECT and ignores CTE name in allowlist check", () => {
  const sql = assertSafeMcpSql(`WITH leaf AS (
  SELECT t.* FROM transactions t WHERE t.deleted_at IS NULL
)
SELECT COUNT(*) AS n FROM leaf`);
  assert.match(sql, /^WITH/i);
});

test("rejects writes", () => {
  assert.throws(
    () => assertSafeMcpSql(`UPDATE transactions SET notes = 'x' WHERE id = 1`),
    /Only SELECT/,
  );
  assert.throws(
    () =>
      assertSafeMcpSql(
        `SELECT id FROM transactions; DELETE FROM transactions WHERE id = 1`,
      ),
    /single SELECT/i,
  );
});

test("rejects settings and other non-allowlisted tables", () => {
  assert.throws(
    () => assertSafeMcpSql(`SELECT key, value FROM settings`),
    /not allowed/i,
  );
  for (const t of MCP_SQL_ALLOWED_TABLES) {
    assertSafeMcpSql(`SELECT * FROM ${t} LIMIT 1`);
  }
});

test("rejects PRAGMA", () => {
  assert.throws(() => assertSafeMcpSql(`PRAGMA table_info(transactions)`), /Only SELECT/);
});

test("schema payload exposes field definitions for every allowed table", () => {
  const schema = mcpSqlSchemaPayload();
  assert.ok(schema.tables.transactions.fields.some((f) => f.name === "amount"));
  assert.ok(schema.tables.transactions.fields.some((f) => f.name === "asset_code"));
  assert.ok(schema.tables.categories.fields.some((f) => f.name === "excluded"));
  assert.ok(schema.tables.accounts.fields.some((f) => f.name === "payment_due_date"));
  assert.ok(schema.tables.account_provider_links.fields.some((f) => f.name === "provider_account_id"));
  assert.ok(Array.isArray(schema.relationships) && schema.relationships.length > 0);
  assert.equal(typeof schema.common_expressions.spent, "string");
  assert.equal(typeof schema.leaf_rows.filter, "string");
  for (const name of MCP_SQL_ALLOWED_TABLES) {
    assert.ok(schema.tables[name], `missing table ${name}`);
    assert.ok(schema.tables[name]!.fields.length > 0, `no fields for ${name}`);
    for (const field of schema.tables[name]!.fields) {
      assert.ok(field.name);
      assert.ok(field.type);
      assert.ok(field.description);
    }
  }
});
