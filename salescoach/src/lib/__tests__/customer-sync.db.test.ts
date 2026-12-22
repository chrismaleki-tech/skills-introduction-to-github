import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { runCustomerConnection, scheduleCustomerConnection } from "../customer-context/sync";
import type { PullInput, SourceAdapter } from "../customer-context/contract";

test("customer sync checkpoints survive failure and stale jobs cannot restore a revoked connection", {
  skip: process.env.USAGE_TEST_DB !== "1",
}, async () => {
  const db = new PrismaClient();
  const org = await db.org.create({ data: { name: "Synthetic sync", slug: randomUUID() } });
  const previous = {
    CUSTOMER_CONTEXT_WORKSPACES: process.env.CUSTOMER_CONTEXT_WORKSPACES,
    CUSTOMER_CONTEXT_SOURCES: process.env.CUSTOMER_CONTEXT_SOURCES,
  };
  process.env.CUSTOMER_CONTEXT_WORKSPACES = org.id;
  process.env.CUSTOMER_CONTEXT_SOURCES = JSON.stringify({ fixture: { orgId: org.id, provider: "SALESFORCE" } });
  const conn = await db.customerConnection.create({ data: {
    orgId: org.id, provider: "SALESFORCE", name: "Synthetic Salesforce", credentialsKey: "fixture",
  } });
  const now = new Date();
  const accountRef = { system: "SALESFORCE", kind: "ACCOUNT", id: "acct" } as const;
  try {
    const calls: PullInput[] = [];
    const mock: SourceAdapter = async (input) => {
      calls.push(input);
      if (input.cursor === "second" && calls.length === 2) throw new Error("upstream timeout");
      if (input.cursor === "second") return { records: [{
        id: "deal", kind: "DEAL", title: "Open deal without a recorded call",
        refs: [accountRef, { system: "SALESFORCE", kind: "DEAL", id: "deal" }],
      }] };
      return { nextCursor: "second", records: [{ id: "acct", kind: "ACCOUNT", title: "Account", refs: [accountRef] }] };
    };
    assert.ok(await scheduleCustomerConnection(db, org.id, conn.id, now));
    await runCustomerConnection(db, org.id, conn.id, { now, adapter: mock });
    const error = await db.customerConnection.findUniqueOrThrow({ where: { id: conn.id } });
    assert.equal(error.status, "ERROR");
    assert.equal(error.cursor, "second");
    assert.equal(error.windowStart?.toISOString(), new Date(0).toISOString());
    assert.doesNotMatch(error.error ?? "", /timeout/);
    const retry = new Date(now.getTime() + 2 * 60_000);
    await runCustomerConnection(db, org.id, conn.id, { now: retry, adapter: mock });
    assert.equal(calls.length, 3);
    assert.equal(calls[0].until, calls[2].until);
    assert.equal(calls[2].cursor, "second");
    assert.equal(await db.customerRecord.count({ where: { orgId: org.id, matchStatus: "MATCHED" } }), 2);
    assert.equal((await db.customerConnection.findUniqueOrThrow({ where: { id: conn.id } })).status, "READY");

    await scheduleCustomerConnection(db, org.id, conn.id, retry);
    await runCustomerConnection(db, org.id, conn.id, {
      now: retry, adapter: async () => {
        await db.customerConnection.update({ where: { id: conn.id }, data: { status: "REVOKED", leaseId: null } });
        return { records: [{ id: "late", kind: "ACCOUNT", title: "Late response", refs: [accountRef] }] };
      },
    });
    assert.equal(await db.customerRecord.count({ where: { orgId: org.id } }), 2);
    assert.equal((await db.customerConnection.findUniqueOrThrow({ where: { id: conn.id } })).status, "REVOKED");
  } finally {
    for (const [key, val] of Object.entries(previous)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    await db.customerRecord.deleteMany({ where: { orgId: org.id } });
    await db.customerEntity.deleteMany({ where: { orgId: org.id } });
    await db.customerConnection.deleteMany({ where: { orgId: org.id } });
    await db.org.delete({ where: { id: org.id } });
    await db.$disconnect();
  }
});
