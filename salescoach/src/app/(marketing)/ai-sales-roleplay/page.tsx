import Link from "next/link";
import { MarketingTopicPage } from "@/components/marketing/topic-page";
import { marketingMetadata } from "@/lib/seo";

export const metadata = marketingMetadata({
  title: "AI sales role-play",
  description:
    "Practice sales calls out loud with Erota Sales Intelligence. Talk with realistic AI prospects, handle objections, and get scored before the real customer call.",
  alternates: { canonical: "/ai-sales-roleplay" },
});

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
        <h2 className="text-lg font-semibold">Cold call practice: “We already have a vendor”</h2>
        <p className="mt-2 text-muted">
          Set up a cold call with a busy VP of Sales. Make the existing vendor the main objection.
          Your goal is to learn what would make the buyer reconsider, not to pitch every feature.
        </p>
        <blockquote className="my-4 border-l-2 border-brand bg-marketing-wash px-4 py-3">
          “That makes sense. When you last renewed, what did you wish the vendor did better?”
        </blockquote>
        <p className="text-muted">
          Try that question, then listen for a specific problem. If the buyer mentions slow onboarding,
          ask how long a new rep takes to make a first call. Check the scorecard for the moment you
          earned a next step or lost the buyer. Run the same scenario again with a different follow-up.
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
      <section>
        <h2 className="text-lg font-semibold">Compare AI sales role-play tools</h2>
        <p className="mt-2 text-muted">
          Try the same objection in each tool. Compare how the buyer responds, which parts of the
          conversation the scorecard cites, and what it costs to add your team.
        </p>
        <ul className="mt-3 space-y-2 font-semibold text-brand">
          <li><Link href="/compare/hyperbound" className="hover:underline">Hyperbound: plans and call scoring</Link></li>
          <li><Link href="/compare/second-nature" className="hover:underline">Second Nature: training and certification</Link></li>
          <li><Link href="/compare/yoodli" className="hover:underline">Yoodli: delivery and sales coaching</Link></li>
        </ul>
      </section>
    </MarketingTopicPage>
  );
}
