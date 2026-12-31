import Link from "next/link";
import { MarketingDocPage } from "@/components/marketing/doc-page";
import { marketingMetadata } from "@/lib/seo";

export const metadata = marketingMetadata({
  title: "Security",
  description:
    "How Erota Sales Intelligence handles accounts, recordings, retention, and billing data.",
  alternates: { canonical: "/security" },
});

export default function SecurityPage() {
  return (
    <MarketingDocPage title="Security" updated="How Erota Sales Intelligence handles customer data">
      <section>
        <h2 className="text-lg font-semibold">Accounts and access</h2>
        <p className="mt-2 text-muted">
          Signed-in access uses authenticated sessions. Workspace roles separate managers and reps. Payment-card
          details are collected by the payment processor, not stored by Erota.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">Calls and transcripts</h2>
        <p className="mt-2 text-muted">
          Voice role-play sessions are transcribed live. Erota stores the transcript and the score, not the audio of
          the role-play. Uploaded call audio is stored for review and deleted after 90 days by default. Call,
          transcript, score, and role-play records are deleted after 365 days, or sooner if you delete them.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">Customer responsibility</h2>
        <p className="mt-2 text-muted">
          Customers are responsible for notices and consent before recording or uploading a conversation. Do not
          upload a call unless your organization has a lawful basis to process it.
        </p>
      </section>
      <section>
        <h2 className="text-lg font-semibold">More detail</h2>
        <p className="mt-2 text-muted">
          The{" "}
          <Link href="/privacy" className="font-semibold text-brand hover:underline">
            privacy policy
          </Link>{" "}
          covers collection, processors, cookies, and deletion requests. Security questions:{" "}
          <a className="font-semibold text-brand hover:underline" href="mailto:support@erota.io">
            support@erota.io
          </a>
          .
        </p>
      </section>
    </MarketingDocPage>
  );
}
