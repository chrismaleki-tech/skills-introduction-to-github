"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";

const LINKS = [
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#scenarios", label: "Scenarios" },
  { href: "/pricing", label: "Pricing" },
  { href: "/faq", label: "FAQ" },
  { href: "/about", label: "About" },
  { href: "/ai-sales-roleplay", label: "AI sales role-play" },
  { href: "/meddic-roleplay", label: "MEDDIC practice" },
  { href: "/call-review", label: "Call review" },
  { href: "/for-sales-teams", label: "For sales teams" },
  { href: "/for-reps", label: "For reps" },
  { href: "/security", label: "Security" },
  { href: "/sign-in", label: "Sign in" },
] as const;

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="sm:hidden">
      <button
        type="button"
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-line bg-white px-3 text-sm font-semibold text-marketing-ink"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "Close" : "Menu"}
      </button>
      {open ? (
        <div
          id={panelId}
          className="absolute inset-x-0 top-full border-b border-line bg-white px-4 py-3 shadow-lg"
        >
          <nav className="flex flex-col gap-1 text-sm font-medium text-marketing-ink">
            {LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="rounded-lg px-3 py-3 hover:bg-marketing-wash"
                onClick={() => setOpen(false)}
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      ) : null}
    </div>
  );
}
