import type { Metadata } from "next";
import Link from "next/link";
import { MarketingTopicPage } from "@/components/marketing/topic-page";

export const metadata: Metadata = {
  title: "AI sales role-play",
  description:
    "Practice sales calls out loud with Erota Sales Intelligence. Talk with realistic AI prospects, handle objections, and get scored before the real customer call.",
  alternates: { canonical: "/ai-sales-roleplay" },
};

export default function AiSalesRoleplayPage() {
  return (
    <MarketingTopicPage
      eyebrow="Erota Sales Intelligence"
      title="AI sales role-play for the call you have next"
      lede="Erota Sales Intelligence lets reps practice spoken sales conversations with AI prospects who push back, then scores the call on the rubric for that call type."
    >
      <section>
        <h2 className="text-lg font-semibold">What you can practice</h2>
        <p className="mt-2 text-muted">
          Cold calls, discovery, demos, follow-ups, objection handling, pricing conversations, closing, and renewals.
          Start from a ready-made scenario, build your own buyer, or draft a fictional prospect from a public company
          website.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">How a session works</h2>
        <p className="mt-2 text-muted">
          You talk through the browser microphone. The prospect answers out loud, stays in role, and raises objections
          when they fit. After you hang up, the scorecard quotes what you actually said and names one change for the
          next attempt.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">Who it is for</h2>
        <p className="mt-2 text-muted">
          Sales teams use it to coach without sitting on every call. Individual reps use it to rehearse tomorrow&apos;s
          conversation. See{" "}
          <Link href="/for-sales-teams" className="font-semibold text-brand hover:underline">
            sales teams
          </Link>{" "}
          and{" "}
          <Link href="/for-reps" className="font-semibold text-brand hover:underline">
            reps
          </Link>
          .
        </p>
      </section>
    </MarketingTopicPage>
  );
}
