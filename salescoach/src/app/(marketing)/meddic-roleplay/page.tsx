import Link from "next/link";
import { MarketingTopicPage } from "@/components/marketing/topic-page";
import { marketingMetadata } from "@/lib/seo";

export const metadata = marketingMetadata({
  title: "MEDDIC role-play",
  description:
    "Practice MEDDIC discovery questions with an AI buyer. Explore six ways to uncover business impact, decision criteria and who can approve a deal.",
  alternates: { canonical: "/meddic-roleplay" },
});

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
      <section>
        <h2 className="text-lg font-semibold">Six MEDDIC questions to rehearse</h2>
        <p className="mt-2 text-muted">
          Imagine a sales leader says new hires take too long to ramp. Pick a question that fits their
          last answer. These are practice prompts, not a list of automatic scoring criteria.
        </p>
        <ul className="mt-3 space-y-2 text-muted">
          <li><strong>Metrics:</strong> How long does it take a new rep to book a first meeting today?</li>
          <li><strong>Economic buyer:</strong> Who can approve the training budget?</li>
          <li><strong>Decision criteria:</strong> What would a pilot need to prove?</li>
          <li><strong>Decision process:</strong> What happens between a successful pilot and a purchase?</li>
          <li><strong>Identify pain:</strong> What work gets delayed when managers have to coach every call?</li>
          <li><strong>Champion:</strong> Who would make the case for a change when we’re not in the room?</li>
        </ul>
      </section>
    </MarketingTopicPage>
  );
}
