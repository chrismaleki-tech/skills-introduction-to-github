import Link from "next/link";
import type { ReactNode } from "react";
import { BAND_COLORS, BAND_LABELS, bandFor } from "@/lib/scoring";
import { formatPacificDate, formatPacificDateTime } from "@/lib/pacific-time";

// Shared design-system primitives. All feature pages compose these so the app
// stays visually consistent across the parallel-built sections.

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col items-start justify-between gap-4 sm:mb-8 sm:flex-row sm:flex-wrap">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="text-muted mt-1 text-sm max-w-2xl">{subtitle}</p>}
      </div>
      {actions && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{actions}</div>}
    </div>
  );
}

export function Card({
  children,
  className = "",
  title,
  action,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
  action?: ReactNode;
}) {
  return (
    <section className={`bg-surface border border-line rounded-xl ${className}`}>
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 pb-0 sm:px-5">
          {title && <h2 className="text-sm font-medium text-muted uppercase tracking-wider">{title}</h2>}
          {action}
        </div>
      )}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export function ScoreBadge({ score, size = "md" }: { score: number; size?: "sm" | "md" | "lg" }) {
  const band = bandFor(score);
  const sizes = {
    sm: "text-xs px-2 py-0.5",
    md: "text-sm px-2.5 py-1",
    lg: "text-2xl px-4 py-2 font-semibold",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg border font-medium tabular-nums ${BAND_COLORS[band]} ${sizes[size]}`}
      title={BAND_LABELS[band]}
    >
      {score}
      {size === "lg" && <span className="text-xs font-normal opacity-80">/ 100</span>}
    </span>
  );
}

export function BandPill({ score }: { score: number }) {
  const band = bandFor(score);
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${BAND_COLORS[band]}`}>
      {BAND_LABELS[band]}
    </span>
  );
}

export function callSourceLabel(source: string) {
  const labels: Record<string, string> = {
    UPLOAD: "Upload",
    WEBHOOK: "Connected",
    API: "Connected",
    DIALER: "Phone",
  };
  return labels[source] ?? source;
}

export function StatusPill({ status }: { status: string }) {
  const styles: Record<string, string> = {
    GRADED: "text-emerald-700 bg-emerald-50 border-emerald-200",
    GRADING: "text-brand bg-brand/10 border-brand/30",
    TRANSCRIBING: "text-brand bg-brand/10 border-brand/30",
    QUEUED: "text-amber-700 bg-amber-50 border-amber-200",
    INGESTED: "text-slate-600 bg-slate-100 border-slate-200",
    SKIPPED: "text-slate-600 bg-slate-100 border-slate-200",
    FAILED: "text-rose-700 bg-rose-50 border-rose-200",
    ACTIVE: "text-brand bg-brand/10 border-brand/30",
    COMPLETED: "text-amber-700 bg-amber-50 border-amber-200",
    PENDING: "text-amber-700 bg-amber-50 border-amber-200",
    IN_PROGRESS: "text-brand bg-brand/10 border-brand/30",
  };
  const labels: Record<string, string> = {
    GRADED: "Scored",
    GRADING: "Scoring",
    TRANSCRIBING: "Transcribing",
    QUEUED: "Waiting",
    INGESTED: "Received",
    SKIPPED: "Skipped",
    FAILED: "Failed",
  };
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium tracking-wide ${styles[status] ?? "text-slate-600 bg-slate-100 border-slate-200"}`}
    >
      {labels[status] ?? status.replaceAll("_", " ")}
    </span>
  );
}

export function SamplingPill({ status }: { status: string }) {
  const labels: Record<string, string> = {
    WITHIN_THRESHOLD: "Scored automatically",
    SAMPLED: "Scored · selected",
    NOT_SAMPLED: "Not selected",
    BELOW_MIN_DURATION: "Too short to score",
    MANUAL_UPLOAD: "Scored · uploaded",
    REP_FLAGGED: "Scored · requested",
    MANAGER_REQUESTED: "Scored · manager request",
    FAILED: "Scoring failed",
  };
  return <span className="text-xs text-muted">{labels[status] ?? status}</span>;
}

export function Button({
  children,
  variant = "primary",
  ...props
}: {
  children: ReactNode;
  variant?: "primary" | "secondary" | "danger";
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const styles = {
    primary: "bg-accent hover:bg-accent-hover text-white shadow-sm",
    secondary: "bg-white hover:bg-surface-2 text-foreground border border-line",
    danger: "bg-rose-600 hover:bg-rose-700 text-white shadow-sm",
  };
  return (
    <button
      {...props}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0 ${styles[variant]} ${props.className ?? ""}`}
    >
      {children}
    </button>
  );
}

export function LinkButton({
  href,
  children,
  variant = "primary",
}: {
  href: string;
  children: ReactNode;
  variant?: "primary" | "secondary";
}) {
  const styles = {
    primary: "bg-accent hover:bg-accent-hover text-white shadow-sm",
    secondary: "bg-white hover:bg-surface-2 text-foreground border border-line",
  };
  return (
    <Link
      href={href}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors sm:min-h-0 ${styles[variant]}`}
    >
      {children}
    </Link>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="text-center py-12 text-muted">
      <p className="font-medium text-foreground/70">{title}</p>
      {hint && <p className="text-sm mt-1">{hint}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div className="bg-surface border border-line rounded-xl p-4">
      <div className="text-xs text-muted uppercase tracking-wider">{label}</div>
      <div className="text-2xl font-semibold mt-1 tabular-nums">{value}</div>
      {sub && <div className="text-xs text-muted mt-1">{sub}</div>}
    </div>
  );
}

export function fmtDuration(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export function fmtDate(d: Date | string): string {
  return formatPacificDate(d, { month: "short", day: "numeric" });
}

export function fmtDateTime(d: Date | string): string {
  return formatPacificDateTime(d, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}
