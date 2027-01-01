import Link from "next/link";
import { db } from "@/lib/db";
import { currentUser, isManagerRole } from "@/lib/session";
import { activityDate } from "@/components/dashboard/insights";
import { coachingPlan, formatSkillScore, pickPracticeScenario, scorecardCaption, skillHelp } from "@/lib/coaching-home";
import { Card, LinkButton, PageHeader } from "@/components/ui";
import { fmtCallType } from "@/components/roleplay/difficulty-pill";

export default async function HomePage() {
  const user = await currentUser();
  const manager = isManagerRole(user.role);

  const [grades, scenarios, teamRubrics] = await Promise.all([
    db.grade.findMany({
      where: {
        orgId: user.orgId,
        OR: [{ call: { repId: user.id } }, { roleplay: { repId: user.id, customerBriefId: null } }],
      },
      include: {
        call: { select: { callDate: true } },
        roleplay: { select: { startedAt: true } },
        methodology: { select: { id: true, name: true } },
      },
    }),
    db.scenario.findMany({
      where: { orgId: user.orgId },
      select: { id: true, title: true, callType: true },
      orderBy: { createdAt: "desc" },
    }),
    db.methodology.findMany({
      where: { OR: [{ orgId: user.orgId }, { isPreset: true }] },
      select: { id: true, dimensionsJson: true },
    }),
  ]);

  const plan = coachingPlan(
    grades.map((grade) => ({
      subjectType: grade.subjectType,
      dimensionScoresJson: grade.dimensionScoresJson,
      methodologyId: grade.methodologyId,
      methodologyName: grade.methodology.name,
      activityAt: activityDate(grade),
    })),
  );

  const matchingScenario =
    plan.practice.kind === "roleplay" && plan.practice.callType
      ? pickPracticeScenario(scenarios, plan.practice.callType)
      : null;
  const practiceHref = matchingScenario ? `/scenarios/${matchingScenario.id}` : plan.practice.href;
  const practiceLabel = matchingScenario ? "Start this practice" : plan.practice.title;
  const movedHelp = plan.moved ? skillHelp(plan.moved.rubricId, plan.moved.key, teamRubrics) : null;
  const weakHelp = plan.weak ? skillHelp(plan.weak.rubricId, plan.weak.key, teamRubrics) : null;

  return (
    <div>
      <PageHeader
        title="Home"
        subtitle="See which skill improved, which skill needs practice, and the next practice to start."
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Skill that improved">
          {plan.moved ? (
            <div>
              <div className="text-lg font-semibold tracking-tight">{plan.moved.name}</div>
              <p className="mt-1 text-sm text-muted">{scorecardCaption(plan.moved.rubricId, plan.moved.rubricName)}</p>
              {movedHelp && <p className="mt-2 text-sm text-muted">{movedHelp}</p>}
              <p className="mt-4 text-sm">
                Compared with earlier scores, this skill went from {formatSkillScore(plan.moved.from)} to {formatSkillScore(plan.moved.to)} out of 5.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted">
              {plan.gradeCount === 0
                ? "Finish a scored practice call or sales call to see which skill improved."
                : "No skill has improved yet. A later score needs to be higher than the earlier average for the same skill."}
            </p>
          )}
        </Card>

        <Card title="Skill to practice">
          {plan.weak ? (
            <div>
              <div className="text-lg font-semibold tracking-tight">{plan.weak.name}</div>
              <p className="mt-1 text-sm text-muted">{scorecardCaption(plan.weak.rubricId, plan.weak.rubricName)}</p>
              {weakHelp && <p className="mt-2 text-sm text-muted">{weakHelp}</p>}
              <p className="mt-4 text-sm">
                Average score {formatSkillScore(plan.weak.score)} out of 5, from {plan.weak.samples}{" "}
                {plan.weak.samples === 1 ? "scored conversation" : "scored conversations"}.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted">The skill to practice appears after the first scored conversation.</p>
          )}
        </Card>

        <Card title="Practice this next">
          <div className="text-lg font-semibold tracking-tight">{plan.practice.title}</div>
          <p className="mt-2 text-sm text-muted">{plan.practice.detail}</p>
          {matchingScenario && plan.practice.callType && (
            <p className="mt-2 text-sm text-muted">
              Recommended practice: {fmtCallType(plan.practice.callType)} · {matchingScenario.title}
            </p>
          )}
          <div className="mt-4">
            <LinkButton href={practiceHref}>{practiceLabel}</LinkButton>
          </div>
        </Card>
      </div>

      <p className="mt-6 text-sm text-muted">
        See all of your scores on{" "}
        <Link href="/me" className="font-medium text-brand hover:underline">
          My Performance
        </Link>
        {manager ? (
          <>
            . Team results are on{" "}
            <Link href="/dashboard" className="font-medium text-brand hover:underline">
              Team Dashboard
            </Link>
          </>
        ) : null}
        .
      </p>
    </div>
  );
}
