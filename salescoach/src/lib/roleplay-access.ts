import { getCustomerBriefForUser, visibleCustomerBrief } from "@/lib/customer-context/access";
import { db } from "./db";
import { isManagerRole, type AppUser } from "./session";

type Viewer = NonNullable<AppUser>;
type SessionScope = { orgId: string; repId: string; scenarioId: string; customerBriefId: string | null };

// Keep existing team review of generic practice. A customer session is private
// to its owner and requires live access to every source of the immutable brief.
export async function resolveRoleplayAccess(session: SessionScope, user: Viewer, allowManager = false) {
  if (session.orgId !== user.orgId) return { kind: "hidden" } as const;
  if (session.customerBriefId !== null) {
    if (session.repId !== user.id || user.removedAt) return { kind: "hidden" } as const;
    const brief = await getCustomerBriefForUser(db, user, session.customerBriefId);
    if (!brief || brief.scenarioId !== session.scenarioId) return { kind: "hidden" } as const;
    return { kind: "grounded", brief } as const;
  }
  if (session.repId !== user.id && !(allowManager && isManagerRole(user.role))) {
    return { kind: "forbidden" } as const;
  }
  return { kind: "generic" } as const;
}

// Used on both history and the final write after model work. Unlike a read
// followed by update by ID, this guard refuses the write if the source became
// inaccessible during the model request.
export function visibleGroundedRoleplay(user: Viewer) {
  return {
    orgId: user.orgId,
    repId: user.id,
    customerBrief: { is: visibleCustomerBrief(user) },
  };
}
