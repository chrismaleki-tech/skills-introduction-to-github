import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { currentUser, isManagerRole } from "@/lib/session";
import { presetDescription } from "@/lib/presets";
import { ensureGlobalPresets } from "@/lib/provision";
import { parseDimensions } from "@/lib/types";
import { PageHeader } from "@/components/ui";
import { CloneRubricButton } from "@/components/settings/rubric-actions";
import { RubricEditor } from "@/components/settings/rubric-editor";
import { ReadOnlyDimensions } from "@/components/settings/rubric-readonly";

// Rubric detail: read-only for presets (clone to edit), full editor for
// org-owned rubrics.

export default async function RubricDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  if (!isManagerRole(user.role)) redirect("/me");

  await ensureGlobalPresets();
  const rubric = await db.methodology.findUnique({ where: { id } });
  if (!rubric || (!rubric.isPreset && rubric.orgId !== user.orgId)) notFound();

  const dims = parseDimensions(rubric.dimensionsJson);
  const isActive = rubric.id === user.org.activeMethodologyId;

  if (rubric.isPreset) {
    return (
      <div>
        <PageHeader
          title={rubric.name}
          subtitle={presetDescription(rubric.name, rubric.description)}
          actions={<CloneRubricButton id={rubric.id} label="Copy to edit" />}
        />
        <p className="text-sm text-muted mb-6 -mt-4">
          This is a read-only preset. Copy it to get an editable scorecard for your team.
        </p>
        <ReadOnlyDimensions dims={dims} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={rubric.name}
        subtitle={rubric.description}
        actions={
          isActive ? (
            <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
              Team scorecard
            </span>
          ) : undefined
        }
      />
      <p className="text-sm text-muted mb-6 -mt-4">
        Rename the skills, the five score levels, and the weights, then save. Once this scorecard is the team scorecard, it scores
        an uploaded call that has no call type. Role-plays keep using the scorecard for that kind of call.
      </p>
      <RubricEditor
        id={rubric.id}
        name={rubric.name}
        description={rubric.description}
        dimensions={dims}
      />
    </div>
  );
}
