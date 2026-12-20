import type { Prisma } from "@prisma/client";
import { customerContextEnabled } from "./config";

type Viewer = { id: string; orgId: string; org?: { slug: string }; removedAt?: Date | null };
export type ContextDb = Prisma.TransactionClient;

export function usableConnection(user: Viewer): Prisma.CustomerConnectionWhereInput {
  return {
    orgId: user.orgId,
    status: { in: ["READY", "QUEUED", "SYNCING"] },
    grants: { some: { orgId: user.orgId, userId: user.id, user: { removedAt: null } } },
  };
}

export function visibleRecord(user: Viewer): Prisma.CustomerRecordWhereInput {
  return { orgId: user.orgId, deletedAt: null, connection: usableConnection(user) };
}

export function visibleCustomerBrief(user: Viewer): Prisma.CustomerBriefWhereInput {
  if (user.removedAt || !customerContextEnabled(user.orgId, user.org?.slug)) return { id: { in: [] } };
  return {
    orgId: user.orgId,
    userId: user.id,
    invalidatedAt: null,
    user: { removedAt: null },
    evidence: {
      some: {},
      every: { record: { ...visibleRecord(user), matchStatus: { in: ["MATCHED", "MANUAL"] } } },
    },
  };
}

export function getCustomerBriefForUser(db: ContextDb, user: Viewer, id: string) {
  return db.customerBrief.findFirst({
    where: { id, ...visibleCustomerBrief(user) },
    select: { id: true, scenarioId: true, title: true, objective: true, buyerJson: true, sellerJson: true },
  });
}

export function canManageContext(role: string) {
  return role === "ADMIN" || role === "MANAGER";
}
