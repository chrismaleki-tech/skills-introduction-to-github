import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { processCustomerFile, registerCustomerFile, retainCustomerContext } from "../customer-context/files";
import { applySourceRecord } from "../customer-context/records";
import { customerTimeline } from "../customer-context/workspace";
import { storageBackend, verifyCustomerAsset } from "../storage";

test("customer upload becomes scoped cited evidence and its original is purged", {
  skip: process.env.USAGE_TEST_DB !== "1" || storageBackend() !== "local",
}, async () => {
  const db = new PrismaClient();
  const org = await db.org.create({ data: { name: "Synthetic file test", slug: randomUUID() } });
  const previous = process.env.CUSTOMER_CONTEXT_WORKSPACES;
  process.env.CUSTOMER_CONTEXT_WORKSPACES = org.id;
  let objectRef = "";
  const data = Buffer.from("The synthetic pilot requires a signed security addendum.");
  try {
    const user = await db.user.create({
      data: { orgId: org.id, name: "Synthetic rep", role: "REP", email: `${org.id}@example.test` },
    });
    const fixture = await db.customerConnection.create({
      data: { orgId: org.id, name: "Synthetic CSV", provider: "CSV", grants: { create: { userId: user.id } } },
    });
    const files = await db.customerConnection.create({
      data: { orgId: org.id, name: "Synthetic files", provider: "FILES", grants: { create: { userId: user.id } } },
    });
    const account = await applySourceRecord(db, fixture, {
      kind: "ACCOUNT", id: "acct", title: "Synthetic account", refs: [{ system: "CSV", kind: "ACCOUNT", id: "acct" }],
    });
    assert.ok(account.accountId);
    const scope = { accountId: account.accountId };
    const registered = await registerCustomerFile(db, user, scope, {
      name: "security-overview.txt", bytes: data.length, connectionId: files.id,
    }, data);
    const job = await db.customerFileJob.findUniqueOrThrow({ where: { id: registered.uploadId } });
    objectRef = job.objectRef;
    assert.equal(job.status, "QUEUED");
    const before = await customerTimeline(db, user, scope);
    assert.deepEqual(before.evidence, []);
    assert.ok(before.fileJobs.some((row) => row.id === job.id));
    await processCustomerFile(db, org.id, job.id);
    const after = await customerTimeline(db, user, scope);
    assert.equal(after.evidence[0]?.visibility, "SELLER");
    assert.match(after.evidence[0]?.text ?? "", /security addendum/);
    assert.equal(await verifyCustomerAsset(objectRef, org.id, data.length, "text/plain"), true);
    const inTenMinutes = new Date(Date.now() + 10 * 60_000);
    const retained = await retainCustomerContext(db, org.id, new Date(0), inTenMinutes);
    assert.equal(retained.customerOriginalsRemoved, 1);
    await assert.rejects(verifyCustomerAsset(objectRef, org.id, data.length, "text/plain"));
    assert.equal((await customerTimeline(db, user, scope)).evidence.length, 1);
  } finally {
    if (previous === undefined) delete process.env.CUSTOMER_CONTEXT_WORKSPACES;
    else process.env.CUSTOMER_CONTEXT_WORKSPACES = previous;
    await retainCustomerContext(db, org.id, new Date(Date.now() + 86_400_000), new Date(Date.now() + 86_400_000));
    await db.customerFileJob.deleteMany({ where: { orgId: org.id } });
    await db.customerRecord.deleteMany({ where: { orgId: org.id } });
    await db.customerEntity.deleteMany({ where: { orgId: org.id } });
    await db.customerConnection.deleteMany({ where: { orgId: org.id } });
    await db.user.deleteMany({ where: { orgId: org.id } });
    await db.org.delete({ where: { id: org.id } });
    await db.$disconnect();
  }
});
