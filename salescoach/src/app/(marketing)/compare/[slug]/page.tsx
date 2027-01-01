import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarketingTopicPage } from "@/components/marketing/topic-page";
import { marketingMetadata } from "@/lib/seo";

const COMPARISONS = {
  hyperbound: {
    name: "Hyperbound",
    title: "Erota Sales Intelligence vs Hyperbound: Pricing and Call Scoring",
    description:
      "A fair comparison of Erota Sales Intelligence and Hyperbound for AI sales role-play, call scoring, and published pricing.",
    summary:
      "Hyperbound is an AI sales role-play and coaching product. Its public pricing page lists a free plan and paid Practice and Perform plans sold through a demo, without published dollar prices.",
    erota:
      "Erota Sales Intelligence publishes self-serve pricing: a 14-day free trial, Pro at $55 per seat per month, and Max at $100 per seat per month. Reps practice spoken calls and managers can grade uploaded real calls on the rubric for that call type.",
    check: "https://www.hyperbound.ai/pricing",
  },
  "second-nature": {
    name: "Second Nature",
    title: "Erota Sales Intelligence vs Second Nature: Sales Training",
    description:
      "A fair comparison of Erota Sales Intelligence and Second Nature for AI sales role-play, team coaching, and how each product is bought.",
    summary:
      "Second Nature is an AI role-play and coaching platform used across sales and other teams. Its public site emphasizes custom playbooks, certifications, and a demo-led buying process.",
    erota:
      "Erota Sales Intelligence is focused on sales conversations: spoken practice, methodology scorecards, manager assignments, and real call review, with a self-serve trial and published seat prices.",
    check: "https://secondnature.ai/",
  },
  yoodli: {
    name: "Yoodli",
    title: "Erota Sales Intelligence vs Yoodli: AI Sales Coaching",
    description:
      "A fair comparison of Erota Sales Intelligence and Yoodli for AI sales role-play, delivery coaching, and sales call scoring.",
    summary:
      "Yoodli offers AI role-plays for sales and broader communication practice, including feedback on delivery such as pacing and filler words, plus team analytics.",
    erota:
      "Erota Sales Intelligence scores practice on the rubric for that call type. An uploaded call with no call type uses the team's active rubric, which can be MEDDIC, SPIN, Challenger, or a custom playbook.",
    check: "https://yoodli.ai/solutions/sales-roleplay",
  },
} as const;

type CompareSlug = keyof typeof COMPARISONS;

export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(COMPARISONS).map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const page = COMPARISONS[slug as CompareSlug];
  if (!page) return {};
  return marketingMetadata({
    title: page.title,
    description: page.description,
    alternates: { canonical: `/compare/${slug}` },
  });
}

export default async function ComparePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = COMPARISONS[slug as CompareSlug];
  if (!page) notFound();

  return (
    <MarketingTopicPage eyebrow="Comparison" title={page.title} lede={page.description}>
      <section>
        <h2 className="text-lg font-semibold">What {page.name} publishes</h2>
        <p className="mt-2 text-muted">{page.summary}</p>
        <p className="mt-2 text-muted">
          Confirm current features and pricing on{" "}
          <a className="font-semibold text-brand hover:underline" href={page.check}>
            {page.name}&apos;s site
          </a>
          . Product packaging changes.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">What Erota Sales Intelligence publishes</h2>
        <p className="mt-2 text-muted">{page.erota}</p>
        <p className="mt-2 text-muted">
          See{" "}
          <Link href="/pricing" className="font-semibold text-brand hover:underline">
            Erota Sales pricing
          </Link>{" "}
          and{" "}
          <Link href="/ai-sales-roleplay" className="font-semibold text-brand hover:underline">
            AI sales role-play
          </Link>
          .
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">How to choose</h2>
        <p className="mt-2 text-muted">
          Compare the live products on the calls your team actually runs, whether pricing is public, and whether
          practice and a real call of the same type use the same scorecard. This page does not rank either product as best.
        </p>
      </section>
    </MarketingTopicPage>
  );
}
