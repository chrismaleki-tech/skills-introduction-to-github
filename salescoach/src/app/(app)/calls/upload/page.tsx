import { db } from "@/lib/db";
import { currentUser, isManagerRole } from "@/lib/session";
import { Card, PageHeader } from "@/components/ui";
import { UploadForm } from "@/components/calls/upload-form";
import { allowance, startBlockReason } from "@/lib/usage";
import { parseIngestionPolicy } from "@/lib/types";

const WEBHOOK_EXAMPLE = `curl -X POST https://your-host/api/ingest/webhook \\
  -H "Content-Type: application/json" \\
  -d '{
    "secret": "<org webhook secret>",
    "repEmail": "rep@yourcompany.com",
    "externalId": "provider-call-8421",
    "durationSec": 540,
    "direction": "outbound",
    "callType": "discovery",
    "prospectName": "Acme Logistics",
    "callDate": "2026-07-01T15:04:00Z",
    "transcript": "REP: Hi, this is Jordan...\\nPROSPECT: Go ahead."
  }'`;

export default async function UploadCallPage() {
  const user = await currentUser();
  const reps = isManagerRole(user.role)
    ? await db.user.findMany({
        where: { orgId: user.orgId, role: "REP", removedAt: null },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      })
    : [];
  const [callReview, block] = await Promise.all([
    allowance(user.org, user.id, "call_review"),
    startBlockReason(user.org, user.id, "call_review"),
  ]);
  const policy = parseIngestionPolicy(user.org.ingestionPolicyJson);
  const subtitle = policy.gradeManualUploads
    ? "Add a recording or paste a transcript. Calls that are long enough are scored when processing finishes."
    : "Add a recording or paste a transcript. Uploaded calls are saved without a score. Open the call to ask for scoring.";

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Upload a call"
        subtitle={subtitle}
      />

      <Card>
        <UploadForm
          reps={reps}
          currentUserId={user.id}
          allowance={{
            remainingSeconds: callReview.remainingSeconds,
            limitSeconds: callReview.limitSeconds,
            basis: callReview.basis,
          }}
          blockedReason={block?.reason ?? null}
          manager={isManagerRole(user.role)}
        />
      </Card>

      <Card title="Automatic call import" className="mt-6">
        <details>
          <summary className="cursor-pointer text-sm text-muted hover:text-foreground transition-colors">
            Connect a phone system so finished calls arrive automatically
          </summary>
          <div className="mt-3 space-y-3 text-sm text-muted">
            <p>
              Your phone system or recorder can send finished calls to the address below. Each call is
              matched to a rep by email, then scored according to your team&apos;s call-scoring rules.
              The response says whether the call was scored and why. A transcript is optional; calls
              with audio are transcribed automatically.
            </p>
            <pre className="rounded-lg border border-line bg-surface-2 p-4 text-xs overflow-x-auto text-foreground/90">
              {WEBHOOK_EXAMPLE}
            </pre>
            <p>The import secret for your organization lives in Settings.</p>
          </div>
        </details>
      </Card>
    </div>
  );
}
