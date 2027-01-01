import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { currentUser, isManagerRole } from "@/lib/session";
import { Card, EmptyState, PageHeader, ScoreBadge, Stat, fmtDate } from "@/components/ui";
import { ChartLegend, TrendArrow, WeeklyTrendChart, type WeekPoint } from "@/components/dashboard/charts";
import { SkillHeatmap, type HeatmapRow } from "@/components/dashboard/heatmap";
import { GettingStartedChecklist } from "@/components/getting-started-checklist";
import { getGettingStartedSteps } from "@/lib/getting-started";
import { trialStatus } from "@/lib/usage";
import { TrialStatusCard } from "@/components/billing/trial-status";
import { assignmentDueAt, pacificCalendarDaysFrom } from "@/lib/pacific-time";
import {
  activityDate,
  avg,
  daysAgo,
  dimensionAverages,
  effectiveScore,
  skillGroups,
  monthStart,
  prevMonthStart,
  roundOrNull,
  weakestDimension,
  weekMonday,
} from "@/components/dashboard/insights";
import { pickPracticeScenario } from "@/lib/coaching-home";
import { AssignPracticeButton } from "@/components/dashboard/assign-practice-button";

export default async function DashboardPage() {
  const user = await currentUser();
  if (!isManagerRole(user.role)) redirect("/home");

  const now = new Date();
  const mStart = monthStart(now);
  const pStart = prevMonthStart(now);
  const trendStart = pacificCalendarDaysFrom(weekMonday(now), -7 * 7); // Monday of the earliest of 8 weeks
  const last30 = daysAgo(now, 30);
  const last14 = daysAgo(now, 14);
  const earliest = new Date(Math.min(pStart.getTime(), trendStart.getTime(), last30.getTime()));

  const [members, grades, monthCalls, activeAssignments, gettingStartedSteps, trial, scenarios] = await Promise.all([
    db.user.findMany({ where: { orgId: user.orgId, removedAt: null }, orderBy: { name: "asc" } }),
    // Time windows use the activity date (call date / role-play start), since
    // grade rows can be created later than the activity they score.
    db.grade.findMany({
      where: {
        orgId: user.orgId,
        // Private customer practice is only available from the owner's guarded history.
        OR: [{ call: { callDate: { gte: earliest } } }, { roleplay: { startedAt: { gte: earliest }, customerBriefId: null } }],
      },
      include: {
        call: { select: { repId: true, prospectName: true, callDate: true, callType: true } },
        roleplay: { select: { repId: true, startedAt: true, retryOfId: true, scenarioId: true, scenario: { select: { title: true, callType: true } } } },
        methodology: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    db.call.findMany({
      where: { orgId: user.orgId, callDate: { gte: mStart } },
      select: { repId: true, samplingStatus: true },
    }),
    db.assignment.findMany({
      where: { orgId: user.orgId, status: { not: "COMPLETED" } },
      select: { dueDate: true },
    }),
    getGettingStartedSteps(user),
    trialStatus(user.org),
    db.scenario.findMany({
      where: { orgId: user.orgId },
      select: { id: true, title: true, callType: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const fullScore = (g: (typeof grades)[number]) => !g.roleplay?.retryOfId;

  const reps = members.filter((member) => member.role === "REP");
  const repOf = (g: (typeof grades)[number]) => g.call?.repId ?? g.roleplay?.repId ?? null;
  const repById = new Map(members.map((member) => [member.id, member]));
  const gradedPersonIds = new Set(grades.map((grade) => repOf(grade)).filter((id): id is string => Boolean(id)));
  // Reps stay on the board. Anyone else appears once they have a graded call or role-play,
  // so an admin practicing alone is not told the workspace has no graded activity.
  const boardPeople = members.filter((member) => member.role === "REP" || gradedPersonIds.has(member.id));

  // ----- Stat row -----
  const monthGrades = grades.filter((g) => activityDate(g) >= mStart && fullScore(g));
  const prevGrades = grades.filter((g) => activityDate(g) >= pStart && activityDate(g) < mStart && fullScore(g));
  const teamAvg = roundOrNull(avg(monthGrades.map(effectiveScore)));
  const prevAvg = roundOrNull(avg(prevGrades.map(effectiveScore)));
  const avgDelta =
    teamAvg != null && prevAvg != null ? `${teamAvg - prevAvg >= 0 ? "+" : ""}${teamAvg - prevAvg} vs last month` : "no grades last month";
  const monthCallGrades = monthGrades.filter((g) => g.subjectType === "CALL").length;
  const prevCallGrades = prevGrades.filter((g) => g.subjectType === "CALL").length;
  const monthRoleplayGrades = monthGrades.filter((g) => g.subjectType === "ROLEPLAY").length;
  const prevRoleplayGrades = prevGrades.filter((g) => g.subjectType === "ROLEPLAY").length;
  const overdue = activeAssignments.filter((a) => a.dueDate != null && assignmentDueAt(a.dueDate) < now).length;

  // ----- Weekly trend (last 8 ISO-ish weeks) -----
  const weeks: WeekPoint[] = [];
  for (let i = 7; i >= 0; i--) {
    const ws = pacificCalendarDaysFrom(weekMonday(now), -i * 7);
    const we = pacificCalendarDaysFrom(ws, 7);
    const inWeek = grades.filter((g) => activityDate(g) >= ws && activityDate(g) < we && fullScore(g));
    weeks.push({
      label: fmtDate(ws),
      call: avg(inWeek.filter((g) => g.subjectType === "CALL").map(effectiveScore)),
      roleplay: avg(inWeek.filter((g) => g.subjectType === "ROLEPLAY").map(effectiveScore)),
    });
  }
  const trendHasData = weeks.some((w) => w.call != null || w.roleplay != null);

  // ----- Skill heatmaps (last 30 days), grouped by the rubric that scored the work -----
  const grades30 = grades.filter((g) => activityDate(g) >= last30 && fullScore(g));
  const heatmaps = skillGroups(
    grades30.map((grade) => ({
      subjectType: grade.subjectType,
      dimensionScoresJson: grade.dimensionScoresJson,
      personId: repOf(grade),
      methodologyId: grade.methodology.id,
      methodologyName: grade.methodology.name,
    })),
  ).map((group) => {
    const people = boardPeople.filter((person) => group.grades.some((grade) => grade.personId === person.id));
    const rows: HeatmapRow[] = people.map((person) => {
      const personDims = dimensionAverages(
        group.grades.filter((grade) => grade.personId === person.id).map((grade) => grade.dimensionScoresJson),
      );
      return {
        name: person.name,
        sub: person.role === "REP" ? person.title : person.role.toLowerCase(),
        href: `/team/${person.id}`,
        cells: group.dimensions.map((dimension) => personDims.get(dimension.key) ?? null),
      };
    });
    const teamDims = dimensionAverages(group.grades.map((grade) => grade.dimensionScoresJson));
    rows.push({
      name: "Team average",
      isAverage: true,
      cells: group.dimensions.map((dimension) => teamDims.get(dimension.key) ?? null),
    });
    return { ...group, rows };
  });

  // ----- Leaderboard (this month, trend vs prior month) -----
  const leaderboard = boardPeople
    .map((rep) => {
      const mine = monthGrades.filter((g) => repOf(g) === rep.id);
      const prior = prevGrades.filter((g) => repOf(g) === rep.id);
      const score = roundOrNull(avg(mine.map(effectiveScore)));
      const priorScore = roundOrNull(avg(prior.map(effectiveScore)));
      return {
        rep,
        score,
        count: mine.length,
        delta: score != null && priorScore != null ? score - priorScore : null,
      };
    })
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));

  // ----- Coverage strip (sampling transparency, this month) -----
  const GRADED_STATUSES = ["SAMPLED", "WITHIN_THRESHOLD", "MANUAL_UPLOAD", "MANAGER_REQUESTED"];
  const coverage = reps.map((rep) => {
    const mine = monthCalls.filter((c) => c.repId === rep.id);
    return {
      rep,
      ingested: mine.length,
      graded: mine.filter((c) => GRADED_STATUSES.includes(c.samplingStatus)).length,
      flagged: mine.filter((c) => c.samplingStatus === "REP_FLAGGED").length,
      skipped: mine.filter((c) => c.samplingStatus === "BELOW_MIN_DURATION").length,
    };
  });

  // ----- Needs coaching (last 14 days, effective score < 60) -----
  const needsCoachingAll = grades
    .filter((g) => activityDate(g) >= last14 && effectiveScore(g) < 60 && repOf(g) != null && fullScore(g))
    .sort((a, b) => activityDate(b).getTime() - activityDate(a).getTime());
  const NEEDS_COACHING_LIMIT = 15;
  const needsCoaching = needsCoachingAll.slice(0, NEEDS_COACHING_LIMIT);

  return (
    <div>
      <PageHeader
        title="Team Dashboard"
        subtitle={`See how ${user.org.name} is scoring, which skills need work, and which calls were scored this month. If a manager changed a score, that score is the one shown.`}
      />

      <GettingStartedChecklist steps={gettingStartedSteps} compact manager />

      {trial && (
        <div className="mb-6">
          <TrialStatusCard status={trial} manager />
        </div>
      )}

      <div className="mb-6 grid grid-cols-1 gap-4 min-[360px]:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Team avg this month"
          value={teamAvg != null ? <ScoreBadge score={teamAvg} size="lg" /> : "–"}
          sub={teamAvg != null ? avgDelta : "no scores yet this month"}
        />
        <Stat label="Scored calls" value={monthCallGrades} sub={`this month · ${prevCallGrades} last month`} />
        <Stat label="Scored role-plays" value={monthRoleplayGrades} sub={`this month · ${prevRoleplayGrades} last month`} />
        <Stat
          label="Active assignments"
          value={activeAssignments.length}
          sub={overdue > 0 ? `${overdue} overdue` : "none overdue"}
        />
      </div>

      <Card title="Score trend · last 8 weeks" action={<ChartLegend />} className="mb-6">
        {trendHasData ? (
          <WeeklyTrendChart weeks={weeks} />
        ) : (
          <EmptyState title="No scores in the last 8 weeks" hint="Scores appear here after a call or practice call is scored." />
        )}
      </Card>

      <Card title="Skill scores · last 30 days" className="mb-6">
        <p className="text-sm text-muted mb-4">
          Each number is the average skill score from 1 to 5. Practice calls and real calls are averaged separately, using the scorecard that scored them.
        </p>
        {heatmaps.length === 0 ? (
          <EmptyState
            title="No skill scores in the last 30 days"
            hint="Averages appear after a call or practice call is scored."
          />
        ) : (
          <div className="space-y-6">
            {heatmaps.map((heatmap) => (
              <div key={heatmap.id}>
                <h3 className="text-sm font-medium mb-2">{heatmap.title}</h3>
                <SkillHeatmap dimensions={heatmap.dimensions} rows={heatmap.rows} />
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="grid lg:grid-cols-2 gap-6 mb-6">
        <Card title="Leaderboard · this month">
          {leaderboard.every((r) => r.score == null) ? (
            <EmptyState
              title="No scores this month yet"
              hint={
                reps.length === 0
                  ? "The leaderboard lists reps, plus anyone else after they have a scored call or practice call. This workspace has no reps yet."
                  : "Scores appear here after a rep's call or practice call is scored."
              }
            />
          ) : (
            <ul className="divide-y divide-line">
              {leaderboard.map((entry, i) => (
                <li key={entry.rep.id} className="flex items-center gap-3 py-2.5">
                  <span className="w-5 text-sm text-muted tabular-nums">{i + 1}</span>
                  <div className="flex-1 min-w-0">
                    <Link href={`/team/${entry.rep.id}`} className="text-sm font-medium hover:text-brand transition-colors">
                      {entry.rep.name}
                    </Link>
                    <div className="text-xs text-muted">
                      {entry.count} scored {entry.count === 1 ? "call or practice" : "calls and practice"}
                    </div>
                  </div>
                  <TrendArrow delta={entry.delta} />
                  {entry.score != null ? <ScoreBadge score={entry.score} size="sm" /> : <span className="text-sm text-muted">–</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Call coverage · this month">
          {coverage.every((c) => c.ingested === 0) ? (
            <EmptyState
              title={reps.length === 0 ? "No reps on the team yet" : "No calls this month"}
              hint={
                reps.length === 0
                  ? "Call coverage lists reps. Practice scores still appear in the scored practice count and on My Performance."
                  : "Coverage shows which of each rep's calls were scored this month, and why the rest were not."
              }
            />
          ) : (
            <ul className="divide-y divide-line">
              {coverage.map((c) => (
                <li key={c.rep.id} className="flex flex-wrap items-center gap-2 py-2.5 sm:flex-nowrap sm:gap-3">
                  <Link
                    href={`/team/${c.rep.id}`}
                    className="w-full text-sm font-medium hover:text-brand sm:w-32 sm:shrink-0 sm:truncate"
                  >
                    {c.rep.name}
                  </Link>
                  <div className="order-3 flex h-2 w-full overflow-hidden rounded-full bg-surface-2 sm:order-none sm:w-auto sm:flex-1">
                    {c.ingested > 0 && (
                      <>
                        <div className="h-full bg-emerald-500" style={{ width: `${(c.graded / c.ingested) * 100}%` }} />
                        <div className="h-full bg-brand" style={{ width: `${(c.flagged / c.ingested) * 100}%` }} />
                        <div className="h-full bg-slate-500/70" style={{ width: `${(c.skipped / c.ingested) * 100}%` }} />
                      </>
                    )}
                  </div>
                  <span className="text-xs text-muted tabular-nums sm:whitespace-nowrap">
                    {c.ingested} {c.ingested === 1 ? "call" : "calls"} · {c.graded} scored · {c.flagged} requested · {c.skipped} too short
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Needs coaching · last 14 days">
        {needsCoaching.length === 0 ? (
          <EmptyState title="Nobody scored below 60 in the last 14 days" hint="Low-scoring calls and role-plays land here for follow-up." />
        ) : (
          <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <table className="min-w-[38rem] w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted uppercase tracking-wider">
                <th className="pb-2 font-medium">Rep</th>
                <th className="pb-2 font-medium">Date</th>
                <th className="pb-2 font-medium">Type</th>
                <th className="pb-2 font-medium">Score</th>
                <th className="pb-2 font-medium">Lowest skill</th>
                <th className="pb-2 font-medium">Practice</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {needsCoaching.map((g) => {
                const rep = repById.get(repOf(g) ?? "");
                const weakest = weakestDimension(g.dimensionScoresJson);
                const href = g.callId ? `/calls/${g.callId}` : `/roleplay/${g.roleplayId}`;
                const repId = repOf(g);
                const scenario = g.roleplay
                  ? scenarios.find((item) => item.id === g.roleplay?.scenarioId) ?? null
                  : g.call?.callType
                    ? pickPracticeScenario(scenarios, g.call.callType)
                    : null;
                return (
                  <tr key={g.id}>
                    <td className="py-2.5 font-medium">{rep?.name ?? "Unknown rep"}</td>
                    <td className="py-2.5 text-muted">{fmtDate(activityDate(g))}</td>
                    <td className="py-2.5 text-muted">{g.subjectType === "CALL" ? "Call" : "Role-play"}</td>
                    <td className="py-2.5">
                      <ScoreBadge score={effectiveScore(g)} size="sm" />
                    </td>
                    <td className="py-2.5 text-muted">
                      {weakest ? `${weakest.name} (${weakest.score}/5)` : "–"}
                    </td>
                    <td className="py-2.5 text-right">
                      {repId && scenario ? (
                        <AssignPracticeButton
                          assignedToId={repId}
                          scenarioId={scenario.id}
                          note={weakest ? `Practice ${weakest.name} after a score below 60.` : "Practice after a score below 60."}
                        />
                      ) : (
                        <span className="text-xs text-muted">No matching scenario</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
                      <Link href={href} className="text-brand hover:underline text-xs font-medium">
                        Review
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
        {needsCoachingAll.length > NEEDS_COACHING_LIMIT && (
          <div className="text-xs text-muted mt-3">
            Showing the {NEEDS_COACHING_LIMIT} most recent of {needsCoachingAll.length} below-60 grades in the last 14 days.
          </div>
        )}
      </Card>
    </div>
  );
}
