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
export const DEMO_REQUEST_SOURCE_PREFIX = "website-team-demo";
export const DEMO_REQUEST_PAGE_SIZE = 200;

function homepageDemoWhere() {
  return { source: { startsWith: DEMO_REQUEST_SOURCE_PREFIX } };
}

export function demoRequestSummary(shown: number, total: number) {
  if (total > shown) {
    return `Showing ${shown} of ${total} homepage form submissions, newest first. Older requests remain in the database.`;
  }
  return `${total} from the homepage form, newest first. Stored in the same database as the rest of this dashboard.`;
}

export function describeDemoRequest(source: string) {
  const [kind, role, teamSize] = source.split("|");
  if (kind !== DEMO_REQUEST_SOURCE_PREFIX) {
    return { role: "—", teamSize: "—", channel: source || "—" };
  }
  return {
    role: ROLES[role] ?? (role || "—"),
    teamSize: TEAM_SIZES[teamSize] ?? (teamSize || "—"),
    channel: "Homepage form",
  };
}

export async function countDemoRequests() {
  return db.lead.count({ where: homepageDemoWhere() });
}

export async function listDemoRequests(limit = DEMO_REQUEST_PAGE_SIZE) {
  const leads = await db.lead.findMany({
    where: homepageDemoWhere(),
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
