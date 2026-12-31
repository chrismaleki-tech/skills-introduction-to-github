import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { rubricForCallType } from "@/lib/call-type-rubrics";
import { currentUser, isManagerRole } from "@/lib/session";
import { PageHeader } from "@/components/ui";
import { ReadOnlyDimensions } from "@/components/settings/rubric-readonly";

export default async function CallTypeRubricPage({ params }: { params: Promise<{ callType: string }> }) {
  const { callType } = await params;
  const user = await currentUser();
  if (!isManagerRole(user.role)) redirect("/me");

  const rubric = rubricForCallType(callType);
  if (!rubric) notFound();

  return (
    <div>
      <PageHeader
        title={rubric.name}
        subtitle={rubric.description}
        actions={
          <Link href="/rubrics" className="text-sm text-muted hover:text-foreground transition-colors">
            Back to rubrics
          </Link>
        }
      />
      <p className="text-sm text-muted mb-6 -mt-4">
        This scores role-plays and uploaded calls of this kind. It is built in, so it is not edited here. An uploaded call
        with no call type uses your team&apos;s active rubric instead.
      </p>
      <ReadOnlyDimensions dims={rubric.dimensions} />
    </div>
  );
}
