import Link from "next/link";
import { MarketingTopicPage } from "@/components/marketing/topic-page";
import { marketingMetadata } from "@/lib/seo";

export const metadata = marketingMetadata({
  title: "For sales teams",
  description:
    "Erota Sales Intelligence helps sales managers assign practice, score real calls, and coach a team without sitting on every conversation.",
  alternates: { canonical: "/for-sales-teams" },
});

export default function ForSalesTeamsPage() {
  return (
    <MarketingTopicPage
      eyebrow="Erota Sales Intelligence"
      title="Sales coaching for managers who cannot sit on every call"
      lede="Erota Sales Intelligence scores practice and live-call review on the rubric for that call type, plus a team view of score trends and skill gaps."
    >
      <section>
        <h2 className="text-lg font-semibold">What a manager can do</h2>
        <p className="mt-2 text-muted">
          Assign the scenario that targets a rep&apos;s gap. Grade an uploaded call on the rubric for that call type.
          Invite the team, manage seats, and watch whether the skill moves after practice.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">Start with a trial</h2>
        <p className="mt-2 text-muted">
          The 14-day trial includes up to 5 seats, 30 minutes of AI Role Play, and 2 hours of call review, shared
          across the workspace. Paid plans are published on the{" "}
          <Link href="/pricing" className="font-semibold text-brand hover:underline">
            pricing
          </Link>{" "}
          page: Pro $55 per seat per month, Max $100 per seat per month.
        </p>
      </section>
    </MarketingTopicPage>
  );
}
