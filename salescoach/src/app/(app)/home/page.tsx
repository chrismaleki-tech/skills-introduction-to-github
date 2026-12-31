import Link from "next/link";
import { db } from "@/lib/db";
import { currentUser, isManagerRole } from "@/lib/session";
import { activityDate } from "@/components/dashboard/insights";
import { coachingPlan, formatSkillScore, pickPracticeScenario } from "@/lib/coaching-home";
import { Card, LinkButton, PageHeader } from "@/components/ui";
import { fmtCallType } from "@/components/roleplay/difficulty-pill";

export default async function HomePage() {
  const user = await currentUser();
  const manager = isManagerRole(user.role);

  const [grades, scenarios] = await Promise.all([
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
  const practiceLabel = matchingScenario ? `Open ${matchingScenario.title}` : plan.practice.title;

  return (
    <div>
      <PageHeader
        title="Home"
        subtitle="The skill that moved, the skill that is still weak, and one practice to start."
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Skill that moved">
          {plan.moved ? (
            <div>
              <div className="text-lg font-semibold tracking-tight">{plan.moved.name}</div>
              <p className="mt-1 text-sm text-muted">{plan.moved.rubricName}</p>
              <p className="mt-4 text-sm">
                {formatSkillScore(plan.moved.from)} → {formatSkillScore(plan.moved.to)}
                <span className="text-muted"> on a 1 to 5 scale</span>
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted">
              {plan.gradeCount === 0
                ? "No graded conversation yet, so no skill has moved."
                : "No skill has moved up yet. A later score needs to beat the earlier average on the same rubric."}
            </p>
          )}
        </Card>

        <Card title="Skill still weak">
          {plan.weak ? (
            <div>
              <div className="text-lg font-semibold tracking-tight">{plan.weak.name}</div>
              <p className="mt-1 text-sm text-muted">{plan.weak.rubricName}</p>
              <p className="mt-4 text-sm">
                {formatSkillScore(plan.weak.score)}
                <span className="text-muted">
                  {" "}
                  average from {plan.weak.samples} {plan.weak.samples === 1 ? "score" : "scores"}
                </span>
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted">A weak skill appears after the first graded conversation.</p>
          )}
        </Card>

        <Card title="Practice to start">
          <div className="text-lg font-semibold tracking-tight">{plan.practice.title}</div>
          <p className="mt-2 text-sm text-muted">{plan.practice.detail}</p>
          {matchingScenario && plan.practice.callType && (
            <p className="mt-2 text-sm text-muted">{fmtCallType(plan.practice.callType)} · {matchingScenario.title}</p>
          )}
          <div className="mt-4">
            <LinkButton href={practiceHref}>{practiceLabel}</LinkButton>
          </div>
        </Card>
      </div>

      <p className="mt-6 text-sm text-muted">
        Full scores stay on{" "}
        <Link href="/me" className="font-medium text-brand hover:underline">
          My Performance
        </Link>
        {manager ? (
          <>
            . Team trends stay on{" "}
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
