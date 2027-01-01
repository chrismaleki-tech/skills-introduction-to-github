import Link from "next/link";
import { BrandLockup } from "@/components/brand-logo";

export function MarketingDocPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated?: string;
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
      <h1 className="mt-6 font-display text-4xl font-semibold tracking-tight text-marketing-ink">{title}</h1>
      {updated ? <p className="mt-3 text-sm text-muted">{updated}</p> : null}
      <div className="mt-10 space-y-8 text-sm leading-relaxed text-marketing-ink">{children}</div>
    </main>
  );
}
