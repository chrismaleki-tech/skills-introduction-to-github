import assert from "node:assert/strict";
import { it } from "node:test";
import { db } from "../db";
import { gradeRoleplay, RoleplayAccessError } from "../pipeline";
import { resolveRoleplayAccess, visibleGroundedRoleplay } from "../roleplay-access";
import { buyerFixture, objectiveFixture, sellerFixture } from "./fixtures/grounded-roleplay";

const enabled = process.env.USAGE_TEST_DB === "1" && Boolean(process.env.DATABASE_URL) && !process.env.OPENAI_API_KEY;

it("keeps a published rehearsal owner-only and revokes turn writes and score access when its source grant changes", {
  skip: enabled ? false : "Needs a disposable DATABASE_URL, USAGE_TEST_DB=1, and no OpenAI API key",
}, async () => {
  const suffix = Date.now().toString(36);
  const org = await db.org.create({ data: { name: "Grounded practice", slug: `grounded-${suffix}` } });
  const previous = process.env.CUSTOMER_CONTEXT_WORKSPACES;
  process.env.CUSTOMER_CONTEXT_WORKSPACES = org.id;
  try {
    const [rep, manager, methodology] = await Promise.all([
      db.user.create({ data: { orgId: org.id, name: "Seller", role: "REP", email: `seller-${suffix}@example.test` }, include: { org: true } }),
      db.user.create({ data: { orgId: org.id, name: "Manager", role: "MANAGER", email: `manager-${suffix}@example.test` }, include: { org: true } }),
      db.methodology.create({ data: { orgId: org.id, name: "Rubric", dimensionsJson: "[]" } }),
    ]);
    const scenario = await db.scenario.create({
      data: { orgId: org.id, title: "Team discovery template", personaJson: "{}", callType: "discovery", methodologyId: methodology.id },
    });
    const connection = await db.customerConnection.create({ data: { orgId: org.id, name: "Synthetic Gong", provider: "GONG" } });
    await db.customerConnectionGrant.createMany({
      data: [rep, manager].map((user) => ({ orgId: org.id, connectionId: connection.id, userId: user.id })),
    });
    const record = await db.customerRecord.create({
      data: { orgId: org.id, connectionId: connection.id, kind: "CALL", externalId: "demo", title: "Synthetic rehearsal source", matchStatus: "MATCHED" },
    });
    const brief = await db.customerBrief.create({
      data: {
        orgId: org.id,
        userId: rep.id,
        scenarioId: scenario.id,
        title: "Private practice",
        objective: objectiveFixture,
        buyerJson: JSON.stringify(buyerFixture),
        sellerJson: JSON.stringify(sellerFixture),
      },
    });
    await db.customerBriefEvidence.create({ data: { orgId: org.id, briefId: brief.id, recordId: record.id } });
    const common = { orgId: org.id, repId: rep.id, scenarioId: scenario.id };
    const privateSession = await db.roleplaySession.create({
      data: {
        ...common,
        customerBriefId: brief.id,
        status: "COMPLETED",
        messagesJson: JSON.stringify([
          { role: "rep", text: "Who sets the weekend schedule?", atMs: 1000 },
          { role: "prospect", text: "Our operations lead.", atMs: 5000 },
          { role: "rep", text: "Could we meet with them Friday?", atMs: 8000 },
        ]),
      },
    });
    const generic = await db.roleplaySession.create({ data: common });
    const assignment = await db.assignment.create({
      data: { orgId: org.id, assignedById: manager.id, assignedToId: rep.id, type: "ROLEPLAY", scenarioId: scenario.id },
    });

    assert.equal((await resolveRoleplayAccess(privateSession, rep)).kind, "grounded");
    assert.equal((await resolveRoleplayAccess(privateSession, manager, true)).kind, "hidden");
    assert.equal((await resolveRoleplayAccess({ ...privateSession, orgId: "other-org" }, rep)).kind, "hidden");
    assert.equal((await resolveRoleplayAccess({ ...privateSession, scenarioId: "different-template" }, rep)).kind, "hidden");
    assert.equal((await resolveRoleplayAccess(generic, manager, true)).kind, "generic");

    await assert.rejects(gradeRoleplay(privateSession.id, manager), RoleplayAccessError);
    await gradeRoleplay(privateSession.id, rep);
    const grade = await db.grade.findUniqueOrThrow({ where: { roleplayId: privateSession.id } });
    assert.ok(grade.overallScore > 0);
    assert.match(grade.dimensionScoresJson, /Who sets the weekend schedule/);
    assert.doesNotMatch(JSON.stringify(grade), /INTERNAL_PUSH_TO_Q4|Bright Harbor runs 14 warehouses/);
    assert.equal((await db.assignment.findUniqueOrThrow({ where: { id: assignment.id } })).doneCount, 0);

    await db.customerConnectionGrant.deleteMany({ where: { userId: rep.id, connectionId: connection.id } });
    assert.equal((await resolveRoleplayAccess(privateSession, rep)).kind, "hidden");
    const projection = await db.roleplaySession.findMany({
      where: { orgId: org.id, OR: [{ customerBriefId: null }, visibleGroundedRoleplay(rep)] },
      select: { id: true },
    });
    assert.deepEqual(projection, [{ id: generic.id }]);
    const deniedWrite = await db.roleplaySession.updateMany({
      where: { id: privateSession.id, ...visibleGroundedRoleplay(rep) },
      data: { messagesJson: "[]" },
    });
    assert.equal(deniedWrite.count, 0);
    await assert.rejects(gradeRoleplay(privateSession.id, rep), RoleplayAccessError);
  } finally {
    if (previous === undefined) delete process.env.CUSTOMER_CONTEXT_WORKSPACES;
    else process.env.CUSTOMER_CONTEXT_WORKSPACES = previous;
    const where = { orgId: org.id };
    await db.grade.deleteMany({ where });
    await db.assignment.deleteMany({ where });
    await db.roleplaySession.deleteMany({ where });
    await db.customerBrief.deleteMany({ where });
    await db.customerRecord.deleteMany({ where });
    await db.customerConnection.deleteMany({ where });
    await db.scenario.deleteMany({ where });
    await db.methodology.deleteMany({ where });
    await db.user.deleteMany({ where });
    await db.org.delete({ where: { id: org.id } });
    await db.$disconnect();
  }
});
