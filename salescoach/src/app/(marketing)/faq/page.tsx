import { MarketingDocPage } from "@/components/marketing/doc-page";
import { Faq } from "@/components/marketing/faq";
import { MARKETING_FAQ } from "@/components/marketing/faq-items";
import { marketingMetadata } from "@/lib/seo";

export const metadata = marketingMetadata({
  title: "FAQ",
  description:
    "Answers about Erota Sales Intelligence voice role-play, scoring, trials, recordings, and team playbooks.",
  alternates: { canonical: "/faq" },
});

export default function FaqPage() {
  return (
    <MarketingDocPage title="FAQ" updated="Practical questions about Erota Sales Intelligence">
      <Faq items={MARKETING_FAQ} />
    </MarketingDocPage>
  );
}
