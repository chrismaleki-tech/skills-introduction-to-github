import { db } from "@/lib/db";
import { isManagerRole } from "@/lib/session";
import { parseCompanyProfile } from "@/lib/types";

export interface GettingStartedStep {
  title: string;
  description: string;
  href: string;
  action: string;
  complete: boolean;
}

function hasCompanyProfile(profileJson?: string) {
  if (!profileJson) return false;
  const profile = parseCompanyProfile(profileJson);
  return Boolean(
    profile.description.trim() ||
      profile.valueProps.length ||
      profile.products.length ||
      profile.personas.length ||
      profile.objections.length ||
      profile.competitors.length ||
      profile.talkTracks.length ||
      profile.pricingNotes.trim(),
  );
}

export async function getGettingStartedSteps(user: {
  id: string;
  orgId: string;
  role: string;
  org: { activeMethodologyId: string | null };
}): Promise<GettingStartedStep[]> {
  const manager = isManagerRole(user.role);

  if (manager) {
    const [company, scenarioCount, roleplayCount, callCount] = await Promise.all([
      db.companyContext.findUnique({
        where: { orgId: user.orgId },
        select: { profileJson: true },
      }),
      db.scenario.count({ where: { orgId: user.orgId } }),
      db.roleplaySession.count({
        where: { orgId: user.orgId, repId: user.id, status: "GRADED", customerBriefId: null },
      }),
      db.call.count({ where: { orgId: user.orgId } }),
    ]);

    return [
      {
        title: "Describe your company",
        description: "Add your products, buyers, objections, and what makes the offer useful.",
        href: "/company",
        action: "Complete profile",
        complete: hasCompanyProfile(company?.profileJson),
      },
      {
        title: "Confirm how calls are scored",
        description: "Each kind of call has its own scorecard. An uploaded call with no call type uses the team's scorecard.",
        href: "/rubrics",
        action: "Review scorecards",
        complete: Boolean(user.org.activeMethodologyId),
      },
      {
        title: "Create a practice scenario",
        description: "Build a buyer persona manually or generate one from your company profile.",
        href: "/scenarios/new",
        action: "Create scenario",
        complete: scenarioCount > 0,
      },
      {
        title: "Try your first role-play",
        description: "Practice the conversation, end the session, and review your coaching feedback.",
        href: "/roleplay",
        action: "Start role-play",
        complete: roleplayCount > 0,
      },
      {
        title: "Add a real sales call",
        description: "Upload audio or paste a transcript to receive a score and coaching notes.",
        href: "/calls/upload",
        action: "Upload call",
        complete: callCount > 0,
      },
    ];
  }

  const [scenarioCount, roleplayCount, callCount] = await Promise.all([
    db.scenario.count({ where: { orgId: user.orgId } }),
    db.roleplaySession.count({
      where: { orgId: user.orgId, repId: user.id, status: "GRADED", customerBriefId: null },
    }),
    db.call.count({ where: { orgId: user.orgId, repId: user.id } }),
  ]);

  return [
    {
      title: "Choose a practice scenario",
      description: "Open the scenario library and pick a buyer conversation to practice.",
      href: "/scenarios",
      action: "View scenarios",
      complete: scenarioCount > 0,
    },
    {
      title: "Complete a role-play call",
      description: "Talk to the AI prospect out loud (or by text), end the call when finished, and get your score.",
      href: "/roleplay",
      action: "Start role-play",
      complete: roleplayCount > 0,
    },
    {
      title: "Add a sales call",
      description: "Upload a recording or paste a transcript for coaching on a real conversation.",
      href: "/calls/upload",
      action: "Upload call",
      complete: callCount > 0,
    },
    {
      title: "Review your performance",
      description: "See which skill improved, which skill needs practice, and the next practice to start.",
      href: "/home",
      action: "Open Home",
      complete: roleplayCount > 0 || callCount > 0,
    },
  ];
}
