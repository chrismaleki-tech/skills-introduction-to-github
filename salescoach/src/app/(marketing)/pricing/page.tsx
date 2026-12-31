import Link from "next/link";
import { MarketingDocPage } from "@/components/marketing/doc-page";
import { PLANS, TRIAL_ALLOWANCE, type PlanKey } from "@/lib/plans";
import { marketingMetadata } from "@/lib/seo";

export const metadata = marketingMetadata({
  title: "Pricing",
  description:
    "Erota Sales Intelligence pricing: 14-day free trial, Pro at $55 per seat per month, Max at $100 per seat per month, and custom Enterprise.",
  alternates: { canonical: "/pricing" },
});

export default function PricingPage() {
  return (
    <MarketingDocPage title="Pricing" updated="Per seat, billed monthly">
      <p className="text-muted">
        Erota Sales Intelligence is voice sales practice and call scoring. Start with a {TRIAL_ALLOWANCE.days}-day
        free trial: {TRIAL_ALLOWANCE.roleplayMinutes} minutes of AI Role Play and {TRIAL_ALLOWANCE.callReviewMinutes / 60}{" "}
        hours of call review, shared across up to {TRIAL_ALLOWANCE.seats} seats. No credit card.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {(["trial", "pro", "max", "enterprise"] as PlanKey[]).map((key) => {
          const plan = PLANS[key];
          return (
            <section key={key} className="rounded-xl border border-line bg-white p-5">
              <h2 className="text-lg font-semibold">{plan.name}</h2>
              <p className="mt-2 font-display text-3xl font-semibold">
                {plan.pricePerSeat === null ? "Custom" : `$${plan.pricePerSeat}`}
                {plan.pricePerSeat !== null ? (
                  <span className="ml-1 text-sm font-medium text-muted">/ seat / month</span>
                ) : null}
              </p>
              <p className="mt-3 text-muted">{plan.description}</p>
              <ul className="mt-4 list-disc space-y-1 pl-5 text-muted">
                {plan.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <p className="text-muted">
        Paid plans start a monthly subscription the day you subscribe. Cancel from Billing any time and keep access
        through the paid period.{" "}
        <Link href="/start" className="font-semibold text-brand hover:underline">
          Start the free trial
        </Link>
        .
      </p>
    </MarketingDocPage>
  );
}
