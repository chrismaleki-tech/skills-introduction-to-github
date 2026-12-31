import Link from "next/link";
import { MarketingTopicPage } from "@/components/marketing/topic-page";
import { marketingMetadata } from "@/lib/seo";

export const metadata = marketingMetadata({
  title: "For sales reps",
  description:
    "Erota Sales Intelligence lets individual reps rehearse the next sales call out loud, handle objections, and get a scorecard before the real conversation.",
  alternates: { canonical: "/for-reps" },
});

export default function ForRepsPage() {
  return (
    <MarketingTopicPage
      eyebrow="Erota Sales Intelligence"
      title="Practice the sales call before it counts"
      lede="Erota Sales Intelligence is for reps who want a spoken rehearsal with a prospect that pushes back, then a scorecard they can use on the next attempt."
    >
      <section>
        <h2 className="text-lg font-semibold">Use it before a real meeting</h2>
        <p className="mt-2 text-muted">
          Pick the call you are dreading: cold call, discovery, demo, objection, pricing, close, or renewal. Talk it
          through, read the feedback, and run it again. You can also upload a real call and get the same kind of
          review.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">Works for a team or one seat</h2>
        <p className="mt-2 text-muted">
          Individual reps can start the free trial. Managers can later add seats and assign scenarios. See{" "}
          <Link href="/ai-sales-roleplay" className="font-semibold text-brand hover:underline">
            AI sales role-play
          </Link>{" "}
          for the practice flow.
        </p>
      </section>
    </MarketingTopicPage>
  );
}
