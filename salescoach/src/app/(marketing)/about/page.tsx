import type { Metadata } from "next";
import Link from "next/link";
import { MarketingDocPage } from "@/components/marketing/doc-page";

export const metadata: Metadata = {
  title: "About",
  description:
    "Erota Sales Intelligence is voice sales practice and call scoring for reps and sales teams at www.erota.io.",
  alternates: { canonical: "/about" },
};

export default function AboutPage() {
  return (
    <MarketingDocPage title="About Erota Sales Intelligence">
      <section>
        <h2 className="text-lg font-semibold">What it is</h2>
        <p className="mt-2 text-muted">
          Erota Sales Intelligence is a sales training product. Reps practice spoken sales calls with realistic AI
          prospects, handle objections, and get scored on the rubric for that call type. Managers can assign the
          scenario that targets a skill gap and grade uploaded real calls.
          A call with a known type uses that call&apos;s rubric. A call with no call type uses the team&apos;s active rubric.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">Who it is for</h2>
        <p className="mt-2 text-muted">
          Sales managers and enablement leads use it to coach a team without sitting on every call. Individual reps
          use it to rehearse the next conversation before it counts.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">What it is not</h2>
        <p className="mt-2 text-muted">
          Erota Sales Intelligence is not a contact database. It is also not the adult storytelling product that
          uses the name Erota. The official site is{" "}
          <a className="font-semibold text-brand hover:underline" href="https://www.erota.io">
            www.erota.io
          </a>
          .
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">Contact</h2>
        <p className="mt-2 text-muted">
          Questions:{" "}
          <a className="font-semibold text-brand hover:underline" href="mailto:support@erota.io">
            support@erota.io
          </a>
          . See{" "}
          <Link href="/pricing" className="font-semibold text-brand hover:underline">
            pricing
          </Link>{" "}
          or{" "}
          <Link href="/security" className="font-semibold text-brand hover:underline">
            security
          </Link>
          .
        </p>
      </section>
    </MarketingDocPage>
  );
}
