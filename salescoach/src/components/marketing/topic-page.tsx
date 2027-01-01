import Link from "next/link";
import { BrandLockup } from "@/components/brand-logo";

export function MarketingTopicPage({
  eyebrow,
  title,
  lede,
  children,
}: {
  eyebrow: string;
  title: string;
  lede: string;
  children: React.ReactNode;
}) {
  return (
    <main className="mx-auto max-w-3xl px-4 pb-24 pt-24 sm:px-6 sm:pt-28">
      <Link
        href="/"
        aria-label="Erota Sales Intelligence home"
        className="inline-flex items-center gap-2 text-sm text-muted hover:text-marketing-ink"
      >
        <span aria-hidden>←</span>
        <BrandLockup size="sm" textClassName="text-marketing-ink" />
      </Link>
      <p className="mt-6 text-xs font-bold uppercase tracking-wider text-brand">{eyebrow}</p>
      <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight text-marketing-ink">{title}</h1>
      <p className="mt-4 text-base leading-relaxed text-muted">{lede}</p>
      <div className="mt-10 space-y-8 text-sm leading-relaxed text-marketing-ink">{children}</div>
      <p className="mt-10">
        <Link
          href="/start"
          className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover"
        >
          Start the 14-day free trial
        </Link>
      </p>
    </main>
  );
}
