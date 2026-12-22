import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { getCustomerBriefForUser } from "../customer-context/access";
import { applySourceRecord, removeRecords } from "../customer-context/records";
import { customerTimeline, draftCustomerBrief } from "../customer-context/workspace";
import type { ExternalRef } from "../customer-context/contract";

const enabled = process.env.USAGE_TEST_DB === "1";
const ref = (kind: ExternalRef["kind"], id: string): ExternalRef => ({ system: "SALESFORCE", kind, id });

test("customer role-play context isolates contacts, deals, grants and deleted evidence", { skip: !enabled }, async () => {
  const db = new PrismaClient();
  const key = randomUUID();
  const org = await db.org.create({ data: { name: "Synthetic workspace", slug: key } });
  const previous = process.env.CUSTOMER_CONTEXT_WORKSPACES;
  process.env.CUSTOMER_CONTEXT_WORKSPACES = [previous, org.id].filter(Boolean).join(",");
  let sessionId: string | undefined;
  try {
    const [rep, peer] = await Promise.all(["rep", "peer"].map((handle) =>
      db.user.create({ data: { orgId: org.id, name: handle, role: "REP", email: `${handle}-${key}@example.test` } })));
    const crm = await db.customerConnection.create({
      data: { orgId: org.id, name: "Synthetic CRM", provider: "SALESFORCE", grants: { create: [{ userId: rep.id }, { userId: peer.id }] } },
    });
    const gong = await db.customerConnection.create({
      data: { orgId: org.id, name: "Synthetic Gong", provider: "GONG", grants: { create: [{ userId: rep.id }] } },
    });
    const accountRef = ref("ACCOUNT", "company_1");
    const buyerRef = ref("CONTACT", "buyer_1");
    const dealRef = ref("DEAL", "deal_1");
    const otherDeal = ref("DEAL", "deal_2");
    const account = await applySourceRecord(db, crm, { kind: "ACCOUNT", id: "company_1", title: "Northgate", refs: [accountRef] });
    const buyer = await applySourceRecord(db, crm, { kind: "CONTACT", id: "buyer_1", title: "Riley", fields: { title: "IT director" }, refs: [accountRef, buyerRef] });
    const deal = await applySourceRecord(db, crm, {
      kind: "DEAL", id: "deal_1", title: "Security rollout", refs: [accountRef, dealRef], fields: { stage: "Procurement", forecastRisk: "internal only" },
    });
    const second = await applySourceRecord(db, crm, { kind: "DEAL", id: "deal_2", title: "Independent expansion", refs: [accountRef, otherDeal] });
    const evidence = await applySourceRecord(db, gong, {
      kind: "EVIDENCE", id: "call_1", title: "Technical follow-up", visibility: "BUYER",
      refs: [accountRef, dealRef, buyerRef], text: "We won't start the pilot until security signs off.",
    });
    const retry = await applySourceRecord(db, gong, {
      kind: "EVIDENCE", id: "call_1", title: "Technical follow-up", visibility: "BUYER",
      refs: [accountRef, dealRef, buyerRef], text: "We won't start the pilot until security signs off.",
    });
    assert.equal(retry.id, evidence.id);
    await applySourceRecord(db, gong, {
      kind: "EVIDENCE", id: "call_3", title: "Unlinked meeting", visibility: "BUYER", refs: [accountRef, buyerRef],
      text: "We cannot proceed without a PO for the other expansion.",
    });
    const ambiguous = await applySourceRecord(db, gong, {
      kind: "EVIDENCE", id: "call_2", title: "Ambiguous call", visibility: "BUYER",
      refs: [accountRef, dealRef, otherDeal], text: "We can't accept the revised rate for either deal.",
    });
    assert.equal(ambiguous.matchStatus, "UNMATCHED");
    assert.ok(account.accountId && deal.dealId && buyer.contactId && second.dealId);
    const scope = { accountId: account.accountId, dealId: deal.dealId, contactId: buyer.contactId };
    const draft = await draftCustomerBrief(db, rep, scope);
    assert.match(draft.objective, /approval/);
    assert.match(draft.buyer.situation, /approval discussion/);
    assert.equal((await db.scenario.findUniqueOrThrow({ where: { id: draft.scenarioId } })).callType, "negotiation");
    assert.deepEqual(draft.buyer.objections, ["We won't start the pilot until security signs off."]);
    assert.equal(draft.buyer.personaTitle, "IT director");
    assert.doesNotMatch(JSON.stringify(draft.buyer), /internal only|other expansion|either deal/);
    assert.match(JSON.stringify(draft.seller), /internal only/);
    assert.ok(draft.evidenceIds.includes(evidence.id));
    const before = await customerTimeline(db, rep, scope);
    assert.ok(before.evidence.some((row) => row.id === evidence.id));
    const noCalls = await draftCustomerBrief(db, rep, { ...scope, dealId: second.dealId });
    assert.deepEqual(noCalls.buyer.facts, []);
    assert.notEqual(noCalls.objective, draft.objective);
    assert.notEqual(noCalls.buyer.situation, draft.buyer.situation);
    const excluded = await draftCustomerBrief(db, peer, scope);
    assert.deepEqual(excluded.buyer.facts, []);
    await assert.rejects(() => customerTimeline(db, { ...peer, orgId: "other-workspace" }, scope), { status: 404 });

    const brief = await db.customerBrief.create({
      data: {
        orgId: org.id, userId: rep.id, scenarioId: draft.scenarioId, title: draft.title,
        objective: draft.objective, buyerJson: JSON.stringify(draft.buyer), sellerJson: JSON.stringify(draft.seller),
        evidence: { createMany: { data: draft.evidenceIds.map((recordId) => ({ recordId })) } },
      },
    });
    const session = await db.roleplaySession.create({
      data: { orgId: org.id, repId: rep.id, scenarioId: draft.scenarioId, customerBriefId: brief.id, messagesJson: "[\"derived buyer details\"]" },
    });
    sessionId = session.id;
    assert.ok(await getCustomerBriefForUser(db, rep, brief.id));
    assert.equal(await getCustomerBriefForUser(db, peer, brief.id), null);
    await db.customerConnection.update({ where: { id: gong.id }, data: { status: "ERROR", error: "permission check failed" } });
    assert.equal(await getCustomerBriefForUser(db, rep, brief.id), null);
    await db.customerConnection.update({ where: { id: gong.id }, data: { status: "READY", error: null } });
    await db.$transaction((tx) => removeRecords(tx, org.id, [evidence.id], new Date(), true));
    assert.equal(await getCustomerBriefForUser(db, rep, brief.id), null);
    assert.equal((await db.customerBrief.findUniqueOrThrow({ where: { id: brief.id } })).buyerJson, "{}");
    assert.equal((await db.roleplaySession.findUniqueOrThrow({ where: { id: session.id } })).messagesJson, "[]");
    const tombstone = await applySourceRecord(db, gong, { kind: "EVIDENCE", id: "call_1", title: "Replayed import", refs: [accountRef, dealRef] });
    assert.ok(tombstone.deletedAt);
    assert.equal(tombstone.text, null);
  } finally {
    if (previous === undefined) delete process.env.CUSTOMER_CONTEXT_WORKSPACES;
    else process.env.CUSTOMER_CONTEXT_WORKSPACES = previous;
    if (sessionId) await db.roleplaySession.deleteMany({ where: { id: sessionId } });
    await db.customerBrief.deleteMany({ where: { orgId: org.id } });
    await db.customerRecord.deleteMany({ where: { orgId: org.id } });
    await db.customerEntity.deleteMany({ where: { orgId: org.id } });
    await db.customerConnection.deleteMany({ where: { orgId: org.id } });
    await db.scenario.deleteMany({ where: { orgId: org.id } });
    await db.user.deleteMany({ where: { orgId: org.id } });
    await db.org.delete({ where: { id: org.id } });
    await db.$disconnect();
  }
});
