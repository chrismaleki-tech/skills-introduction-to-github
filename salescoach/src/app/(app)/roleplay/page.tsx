import Link from "next/link";
import { db } from "@/lib/db";
import { currentUser, isManagerRole } from "@/lib/session";
import { parsePersona } from "@/lib/types";
import { Card, EmptyState, LinkButton, PageHeader, ScoreBadge, StatusPill, fmtDateTime } from "@/components/ui";
import { DifficultyPill, fmtCallType } from "@/components/roleplay/difficulty-pill";
import { StartSessionButton } from "@/components/roleplay/start-session-button";
import { voiceAvailable } from "@/lib/roleplay";
import { visibleGroundedRoleplay } from "@/lib/roleplay-access";
import { allowance, fmtMinutes, LOW_ALLOWANCE_WARNING_SECONDS, startBlockReason } from "@/lib/usage";
import { rubricForCallType } from "@/lib/call-type-rubrics";

export default async function RoleplayPage() {
  const user = await currentUser();
  const manager = isManagerRole(user.role);
  const voice = voiceAvailable();

  const [scenarios, sessions, block, roleplayAllowance] = await Promise.all([
    db.scenario.findMany({
      where: { orgId: user.orgId },
      orderBy: { createdAt: "desc" },
    }),
    db.roleplaySession.findMany({
      where: {
        orgId: user.orgId,
        ...(manager ? {} : { repId: user.id }),
        OR: [{ customerBriefId: null }, visibleGroundedRoleplay(user)],
      },
      select: {
        id: true,
        mode: true,
        startedAt: true,
        status: true,
        scenario: { select: { title: true } },
        retryOfId: true,
        retrySkillName: true,
        customerBrief: { select: { title: true } },
        rep: { select: { name: true } },
        grade: { select: { overallScore: true, managerOverrideScore: true, gradedBy: true } },
      },
      orderBy: { startedAt: "desc" },
    }),
    startBlockReason(user.org, user.id, "roleplay"),
    allowance(user.org, user.id, "roleplay"),
  ]);
  const remaining = roleplayAllowance.remainingSeconds;
  const lowMinutes = remaining !== null && remaining > 0 && remaining <= LOW_ALLOWANCE_WARNING_SECONDS;

  return (
    <div>
      <PageHeader
        title="Role-Play"
        subtitle="Practice a sales conversation with an AI prospect. Each practice call is scored on the skills for that kind of call."
      />

      <section className="mb-10">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-muted uppercase tracking-wider">Start a role-play</h2>
          {manager && scenarios.length > 0 && (
            <Link href="/scenarios/new" className="text-sm text-brand hover:underline underline-offset-2">
              New scenario
            </Link>
          )}
        </div>
        {block && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
            {block.reason}{" "}
            {manager ? (
              <Link href="/billing" className="font-semibold underline underline-offset-2">
                Upgrade
              </Link>
            ) : (
              "Ask a workspace admin to upgrade."
            )}
          </div>
        )}
        {!block && remaining !== null && (
          <p className={`mb-4 text-sm ${lowMinutes ? "font-medium text-amber-700" : "text-muted"}`}>
            {roleplayAllowance.basis === "trial"
              ? `${fmtMinutes(remaining)} of AI Role Play left in your workspace's trial allowance (shared by everyone, for the full trial).`
              : `${fmtMinutes(remaining)} of AI Role Play left on your seat this billing period.`}
          </p>
        )}
        {scenarios.length === 0 ? (
          <Card>
            <EmptyState
              title="No scenarios yet"
              hint={
                manager
                  ? "Pick a ready-made call type and you can be practicing in under a minute."
                  : "Ask your manager to publish a scenario on the Scenarios page."
              }
              action={
                manager ? (
                  <LinkButton href="/scenarios/new">Create a scenario</LinkButton>
                ) : (
                  <LinkButton href="/getting-started" variant="secondary">View getting started guide</LinkButton>
                )
              }
            />
          </Card>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {scenarios.map((s) => {
              const persona = parsePersona(s.personaJson);
              return (
                <div key={s.id} className="bg-surface border border-line rounded-xl p-5 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/scenarios/${s.id}`} className="font-medium hover:text-brand transition-colors">
                      {s.title}
                    </Link>
                    <DifficultyPill difficulty={s.difficulty} />
                  </div>
                  <div className="text-sm text-muted flex-1">
                    <div>
                      {persona.name}
                      {persona.title && ` — ${persona.title}`}
                    </div>
                    {persona.company && <div>{persona.company}</div>}
                    <div className="mt-1 text-xs">
                      {fmtCallType(s.callType)}
                      {rubricForCallType(s.callType) ? ` · ${rubricForCallType(s.callType)?.name} scorecard` : ""}
                    </div>
                  </div>
                  <StartSessionButton scenarioId={s.id} voiceEnabled={voice} blockedReason={block?.reason ?? null} manager={manager} />
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section>
        <h2 className="text-sm font-medium text-muted uppercase tracking-wider mb-3">
          {manager ? "Team sessions" : "Your sessions"}
        </h2>
        <Card className="overflow-hidden">
          {sessions.length === 0 ? (
            <EmptyState
              title="No sessions yet"
              hint="Start a role-play above. Scored practice calls will show up here."
            />
          ) : (
            <div className="overflow-x-auto -m-5">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted uppercase tracking-wider border-b border-line">
                    <th className="px-5 py-3 font-medium">Date</th>
                    {manager && <th className="px-5 py-3 font-medium">Rep</th>}
                    <th className="px-5 py-3 font-medium">Scenario</th>
                    <th className="px-5 py-3 font-medium">Mode</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id} className="border-b border-line last:border-0 hover:bg-surface-2/50 transition-colors">
                      <td className="px-5 py-3 whitespace-nowrap">
                        <Link href={`/roleplay/${s.id}`} prefetch={s.customerBrief ? false : undefined} className="hover:text-brand transition-colors">
                          {fmtDateTime(s.startedAt)}
                        </Link>
                      </td>
                      {manager && <td className="px-5 py-3">{s.rep.name}</td>}
                      <td className="px-5 py-3">
                        <Link href={`/roleplay/${s.id}`} prefetch={s.customerBrief ? false : undefined} className="hover:text-brand transition-colors">
                          {s.customerBrief?.title ?? s.scenario.title}
                          {s.retryOfId ? ` · Retry${s.retrySkillName ? ` of ${s.retrySkillName}` : ""}` : ""}
                        </Link>
                      </td>
                      <td className="px-5 py-3 text-muted">{s.mode === "VOICE" ? "Voice" : "Text"}</td>
                      <td className="px-5 py-3">
                        <StatusPill status={s.status} />
                      </td>
                      <td className="px-5 py-3">
                        {s.grade ? (
                          <ScoreBadge score={s.grade.managerOverrideScore ?? s.grade.overallScore} size="sm" />
                        ) : (
                          <span className="text-muted text-xs">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </section>
    </div>
  );
}
