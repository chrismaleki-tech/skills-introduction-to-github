import type { Metadata } from "next";
import Link from "next/link";
import { MarketingTopicPage } from "@/components/marketing/topic-page";

export const metadata: Metadata = {
  title: "MEDDIC role-play",
  description:
    "Practice MEDDIC discovery with Erota Sales Intelligence. Run a spoken sales call, then get scored on metrics, economic buyer, decision criteria, decision process, identify pain, and champion.",
  alternates: { canonical: "/meddic-roleplay" },
};

export default function MeddicRoleplayPage() {
  return (
    <MarketingTopicPage
      eyebrow="Erota Sales Intelligence"
      title="MEDDIC role-play you can run out loud"
      lede="Erota Sales Intelligence scores practice on the rubric for that call type. An uploaded call with no call type can use MEDDIC, SPIN, Challenger, discovery fundamentals, or a custom rubric."
    >
      <section>
        <h2 className="text-lg font-semibold">What gets scored</h2>
        <p className="mt-2 text-muted">
          A discovery role-play is scored on discovery skills: opening the meeting, specific questions, impact and who
          decides, listening, and a dated next step. MEDDIC can be the team&apos;s active rubric for an uploaded call
          with no call type. The scorecard points to the moments behind each score, not a generic speaking grade.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">Practice before the live deal</h2>
        <p className="mt-2 text-muted">
          Build a discovery prospect that withholds budget, process, or pain until the rep asks. Managers can assign
          that scenario and later grade a real discovery call on the same discovery rubric. See{" "}
          <Link href="/call-review" className="font-semibold text-brand hover:underline">
            call review
          </Link>
          .
        </p>
      </section>
    </MarketingTopicPage>
  );
}
