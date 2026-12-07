import { db } from "./db";

const ROLES: Record<string, string> = {
  "sales-leader": "Sales leader",
  enablement: "Sales enablement",
  "frontline-manager": "Frontline manager",
  founder: "Founder",
  other: "Other",
};

const TEAM_SIZES: Record<string, string> = {
  "1-5": "1–5 reps",
  "6-20": "6–20 reps",
  "21-50": "21–50 reps",
  "51+": "51+ reps",
};

/** The homepage form stores role and team size in Lead.source as website-team-demo|role|size. */
export function describeDemoRequest(source: string) {
  const [kind, role, teamSize] = source.split("|");
  if (kind !== "website-team-demo") {
    return { role: "—", teamSize: "—", channel: source || "—" };
  }
  return {
    role: ROLES[role] ?? (role || "—"),
    teamSize: TEAM_SIZES[teamSize] ?? (teamSize || "—"),
    channel: "Homepage form",
  };
}

export async function countDemoRequests() {
  return db.lead.count();
}

export async function listDemoRequests(limit = 200) {
  const leads = await db.lead.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return leads.map((lead) => ({
    id: lead.id,
    createdAt: lead.createdAt,
    name: lead.name,
    email: lead.email,
    company: lead.company,
    ...describeDemoRequest(lead.source),
  }));
}
