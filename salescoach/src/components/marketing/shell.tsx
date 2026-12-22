import Link from "next/link";
import { isClerkEnabled } from "@/lib/auth-mode";
import { BrandLink, BrandLockup } from "@/components/brand-logo";
import { ClerkAuthNav } from "./auth-nav";
import { MobileNav } from "./mobile-nav";

export function MarketingHeader() {
  const clerk = isClerkEnabled();
  return (
    <header className="absolute inset-x-0 top-0 z-[60]">
      <div className="relative mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-4 sm:gap-6 sm:px-6 sm:py-5">
        <BrandLink size="lg" compactOnMobile textClassName="font-display text-marketing-ink" />
        <nav className="flex min-w-0 items-center gap-2 text-sm font-medium text-muted sm:gap-6">
          <Link href="/#how-it-works" className="hidden sm:inline hover:text-marketing-ink transition-colors">
            How it works
          </Link>
          <Link href="/#scenarios" className="hidden transition-colors hover:text-marketing-ink md:inline">
            Scenarios
          </Link>
          <Link href="/pricing" className="hidden sm:inline hover:text-marketing-ink transition-colors">
            Pricing
          </Link>
          <Link href="/faq" className="hidden transition-colors hover:text-marketing-ink md:inline">
            FAQ
          </Link>
          {clerk ? (
            <ClerkAuthNav />
          ) : (
            <>
              <Link href="/dashboard" className="hidden hover:text-marketing-ink transition-colors sm:inline">
                Open app
              </Link>
              <Link
                href="/start"
                className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-accent px-3.5 py-2 text-white shadow-sm hover:bg-accent-hover transition-colors"
              >
                Try AI Role Play
              </Link>
            </>
          )}
          <MobileNav />
        </nav>
      </div>
    </header>
  );
}

export function MarketingFooter() {
  return (
    <footer className="border-t border-line bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 py-10 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <BrandLockup size="md" textClassName="font-display text-marketing-ink" priority={false} />
          <p className="mt-1 text-sm text-muted">Practice your next sales call before it counts.</p>
        </div>
        <div className="flex flex-wrap gap-5 text-sm text-muted">
          <Link href="/#how-it-works" className="hover:text-marketing-ink">
            How it works
          </Link>
          <Link href="/pricing" className="hover:text-marketing-ink">
            Pricing
          </Link>
          <Link href="/faq" className="hover:text-marketing-ink">
            FAQ
          </Link>
          <Link href="/about" className="hover:text-marketing-ink">
            About
          </Link>
          <Link href="/ai-sales-roleplay" className="hover:text-marketing-ink">
            AI sales role-play
          </Link>
          <Link href="/meddic-roleplay" className="hover:text-marketing-ink">
            MEDDIC practice
          </Link>
          <Link href="/call-review" className="hover:text-marketing-ink">
            Call review
          </Link>
          <Link href="/for-sales-teams" className="hover:text-marketing-ink">
            For sales teams
          </Link>
          <Link href="/for-reps" className="hover:text-marketing-ink">
            For reps
          </Link>
          <Link href="/security" className="hover:text-marketing-ink">
            Security
          </Link>
          <Link href="/privacy" className="hover:text-marketing-ink">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-marketing-ink">
            Terms
          </Link>
          {isClerkEnabled() && (
            <Link href="/sign-in" className="hover:text-marketing-ink">
              Sign in
            </Link>
          )}
          <Link href={isClerkEnabled() ? "/sign-up" : "/dashboard"} className="hover:text-marketing-ink">
            {isClerkEnabled() ? "Sign up" : "Open app"}
          </Link>
          <a href="mailto:support@erota.io" className="hover:text-marketing-ink">
            support@erota.io
          </a>
        </div>
      </div>
    </footer>
  );
}
