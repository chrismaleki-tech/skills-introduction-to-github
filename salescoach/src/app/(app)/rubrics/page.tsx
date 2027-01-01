import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { CALL_TYPE_RUBRICS } from "@/lib/call-type-rubrics";
import { presetDescription } from "@/lib/presets";
import { ensureGlobalPresets } from "@/lib/provision";
import { currentUser, isManagerRole } from "@/lib/session";
import { parseDimensions } from "@/lib/types";
import { Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { ActivateRubricButton, CloneRubricButton, CreateRubricButton } from "@/components/settings/rubric-actions";

function fmtWeight(total: number): string {
  return total % 1 === 0 ? String(total) : total.toFixed(1);
}

export default async function RubricsPage() {
  const user = await currentUser();
  if (!isManagerRole(user.role)) redirect("/me");

  await ensureGlobalPresets();
  const [orgRubrics, presets] = await Promise.all([
    db.methodology.findMany({
      where: { orgId: user.orgId, isPreset: false },
      orderBy: { createdAt: "asc" },
    }),
    db.methodology.findMany({ where: { isPreset: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const activeId = user.org.activeMethodologyId;

  return (
    <div>
      <PageHeader
        title="Scorecards"
        subtitle="These scorecards decide how practice calls and real calls are scored. A known call type uses that call's scorecard. An uploaded call with no call type uses your team's scorecard."
        actions={<CreateRubricButton />}
      />

      <h2 className="text-sm font-medium text-muted uppercase tracking-wider mb-3">Scorecards by call type</h2>
      <p className="text-sm text-muted mb-4">
        A practice call or uploaded call is scored on the scorecard for that kind of call. These are built in.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {CALL_TYPE_RUBRICS.map((rubric) => (
          <Card key={rubric.callType}>
            <Link
              href={`/rubrics/call-types/${rubric.callType}`}
              className="font-medium hover:text-brand transition-colors"
            >
              {rubric.name}
            </Link>
            <p className="text-sm text-muted mt-1.5">{rubric.description}</p>
            <p className="text-xs text-muted mt-3">{rubric.dimensions.map((dimension) => dimension.name).join(" · ")}</p>
            <div className="mt-4">
              <LinkButton href={`/rubrics/call-types/${rubric.callType}`} variant="secondary">
                View
              </LinkButton>
            </div>
          </Card>
        ))}
      </div>

      <h2 className="text-sm font-medium text-muted uppercase tracking-wider mb-3 mt-10">Your team scorecards</h2>
      <p className="text-sm text-muted mb-4">
        Create one from scratch, or copy a preset and edit it. The active scorecard scores an uploaded call
        that has no call type.
      </p>
      {orgRubrics.length === 0 ? (
        <Card>
          <EmptyState
            title="No team scorecards yet"
            hint="Create a scorecard from scratch, or copy a preset from the library below."
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {orgRubrics.map((rubric) => {
            const dims = parseDimensions(rubric.dimensionsJson);
            const totalWeight = dims.reduce((s, d) => s + d.weight, 0);
            const isActive = rubric.id === activeId;
            return (
              <Card key={rubric.id}>
                <div className="flex items-start justify-between gap-3">
                  <Link
                    href={`/rubrics/${rubric.id}`}
                    className="font-medium hover:text-brand transition-colors"
                  >
                    {rubric.name}
                  </Link>
                  {isActive && (
                    <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 shrink-0">
                      Team scorecard
                    </span>
                  )}
                </div>
                {rubric.description && <p className="text-sm text-muted mt-1.5">{rubric.description}</p>}
                <p className="text-xs text-muted mt-3 tabular-nums">
                  {dims.length} skills · total weight {fmtWeight(totalWeight)}
                </p>
                <div className="flex items-center gap-2 mt-4">
                  <Link
                    href={`/rubrics/${rubric.id}`}
                    className="inline-flex items-center rounded-lg px-3.5 py-2 text-sm font-medium bg-accent hover:bg-accent-hover text-white shadow-sm transition-colors"
                  >
                    Edit
                  </Link>
                  {!isActive && <ActivateRubricButton id={rubric.id} />}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <h2 className="text-sm font-medium text-muted uppercase tracking-wider mb-3 mt-10">Preset library</h2>
      <p className="text-sm text-muted mb-4">
        Presets are read-only starting points. Copying one creates an editable scorecard for your team.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {presets.map((preset) => {
          const dims = parseDimensions(preset.dimensionsJson);
          const description = presetDescription(preset.name, preset.description);
          return (
            <Card key={preset.id}>
              <Link
                href={`/rubrics/${preset.id}`}
                className="font-medium hover:text-brand transition-colors"
              >
                {preset.name}
              </Link>
              {description && <p className="text-sm text-muted mt-1.5">{description}</p>}
              <p className="text-xs text-muted mt-3 tabular-nums">{dims.length} skills</p>
              <div className="mt-4">
                <CloneRubricButton id={preset.id} variant="secondary" />
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
