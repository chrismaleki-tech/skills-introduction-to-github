import Link from "next/link";
import { MarketingTopicPage } from "@/components/marketing/topic-page";
import { marketingMetadata } from "@/lib/seo";

export const metadata = marketingMetadata({
  title: "Sales call review",
  description:
    "Upload a real sales call recording or transcript to Erota Sales Intelligence and get the same methodology scorecard used in AI role-play.",
  alternates: { canonical: "/call-review" },
});

export default function CallReviewPage() {
  return (
    <MarketingTopicPage
      eyebrow="Erota Sales Intelligence"
      title="Review real sales calls with the same scorecard"
      lede="Erota Sales Intelligence grades uploaded recordings or transcripts with the same rubric used in practice, so coaching stays consistent from rehearsal to live calls."
    >
      <section>
        <h2 className="text-lg font-semibold">What you can upload</h2>
        <p className="mt-2 text-muted">
          A call recording or a transcript. The scorecard returns skill scores, quote-backed strengths and
          improvements, and one thing to do differently. Managers can use that review to assign the practice scenario
          that targets the gap.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">Retention</h2>
        <p className="mt-2 text-muted">
          Uploaded call audio is stored and transcribed. Default retention is 90 days for audio and 365 days for
          records, or sooner if you delete them. Details are on the{" "}
          <Link href="/security" className="font-semibold text-brand hover:underline">
            security
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="font-semibold text-brand hover:underline">
            privacy
          </Link>{" "}
          pages.
        </p>
      </section>
    </MarketingTopicPage>
  );
}
