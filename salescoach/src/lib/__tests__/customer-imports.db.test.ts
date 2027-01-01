import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createWarehousePull } from "../customer-context/imports/warehouse";

const connectionString = process.env.EROTA_TEST_WAREHOUSE_PG_URL;
const caPath = process.env.EROTA_TEST_WAREHOUSE_PG_CA_FILE;

// Separate opt-in fixture with a role that may select only the export view.
test("warehouse PostgreSQL view works with verified TLS and microsecond keyset ties", {
  skip: !connectionString,
}, async () => {
  const ca = caPath ? await readFile(caPath, "utf8") : undefined;
  const pull = createWarehousePull({ feed: () => ({ type: "postgres", connectionString, ca }) });
  const input = {
    config: { feed: "test", pageSize: 1 }, credentials: {},
    since: "2026-04-01", until: "2026-04-03",
  };
  const first = await pull(input);
  assert.equal(first.records[0].title, "Quarterly renewal");
  assert.equal(first.records[0].updatedAt, "2026-04-02T00:00:00.123400Z");
  assert.ok(first.nextCursor);
  const second = await pull({ ...input, cursor: first.nextCursor });
  assert.equal(second.records[0].title, "Renewal confirmed");
  assert.equal(second.records[0].updatedAt, "2026-04-02T00:00:00.123401Z");
  assert.equal(second.nextCursor, undefined);
});
