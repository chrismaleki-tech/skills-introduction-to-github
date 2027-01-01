import type { Metadata } from "next";
import { db } from "@/lib/db";
import { currentUser, isManagerRole } from "@/lib/session";
import { isDemoAuth, isClerkEnabled } from "@/lib/auth-mode";
import { NavLinks, type NavItem } from "@/components/nav";
import { UserSwitcher } from "@/components/user-switcher";
import { ClerkUserMenu } from "@/components/clerk-user-menu";
import { aiAvailable } from "@/lib/ai";
import { storageBackend } from "@/lib/storage";
import { billingAccess } from "@/lib/billing";
import { isCurrentUserPlatformOwner } from "@/lib/platform-admin";
import { fmtMinutes, trialStatus } from "@/lib/usage";
import { MobileNav } from "@/components/mobile-nav";
import { BrandMark } from "@/components/brand-logo";
import { ClerkRoot } from "@/components/clerk-root";
import { customerContextEnabled } from "@/lib/customer-context/config";
import { formatPacificDate } from "@/lib/pacific-time";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  const users = await db.user.findMany({
    where: { orgId: user.orgId, removedAt: null },
    orderBy: [{ role: "asc" }, { name: "asc" }],
    select: { id: true, name: true, role: true, title: true },
  });

  const manager = isManagerRole(user.role);
  const access = billingAccess(user.org);
  const platformOwner = await isCurrentUserPlatformOwner();
  const trial =
    access.status === "active" || access.status === "suspended" || access.status === "comped"
      ? null
      : await trialStatus(user.org);
  const items: NavItem[] = [
    { href: "/home", label: "Home" },
    { href: "/getting-started", label: "Getting Started" },
    ...(manager ? [{ href: "/dashboard", label: "Team Dashboard" }] : []),
    { href: "/me", label: "My Performance" },
    { href: "/calls", label: "Calls" },
    ...(!user.removedAt && customerContextEnabled(user.orgId, user.org.slug) ? [{ href: "/customers", label: "Customers" }] : []),
    { href: "/roleplay", label: "Role-Play" },
    { href: "/scenarios", label: "Scenarios" },
    { href: "/assignments", label: "Assignments" },
    ...(manager
      ? [
          { href: "/team", label: "Team" },
          { href: "/rubrics", label: "Scorecards" },
          { href: "/company", label: "Company Profile" },
          { href: "/billing", label: "Billing" },
          { href: "/settings", label: "Settings" },
        ]
      : []),
    ...(platformOwner ? [{ href: "/admin", label: "Admin" }] : []),
  ];

  return (
    <ClerkRoot>
      <div className="flex min-h-screen flex-col md:flex-row">
        <header className="sticky top-0 z-40 flex min-h-16 items-center justify-between border-b border-line bg-surface/95 px-3 py-2 backdrop-blur md:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <MobileNav
              items={items}
              orgName={user.org.name}
              userLabel={`${user.name} · ${user.role.toLowerCase()}`}
            />
            <BrandMark size={26} />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">
                <span className="text-brand">Erota</span> Sales Intelligence
              </div>
              <div className="max-w-40 truncate text-[11px] text-muted">{user.org.name}</div>
            </div>
          </div>
          {isClerkEnabled() && <ClerkUserMenu />}
        </header>

        <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-surface md:flex">
          <div className="flex items-center gap-2.5 border-b border-line px-4 py-4">
            <BrandMark size={34} />
            <div className="min-w-0">
              <div className="truncate font-semibold leading-tight tracking-tight">
                <span className="text-brand">Erota</span> Sales Intelligence
              </div>
              <div className="mt-0.5 truncate text-xs text-muted">{user.org.name}</div>
            </div>
          </div>
          <div className="p-3 flex-1">
            <NavLinks items={items} />
          </div>
          <div className="p-3 border-t border-line space-y-2">
            {isDemoAuth() && !aiAvailable() && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800">
                Demo mode: live AI is not configured. Scoring and role-play use practice results.
              </div>
            )}
            {isDemoAuth() && storageBackend() === "local" && (
              <div className="rounded-lg border border-line bg-white px-2.5 py-2 text-[11px] text-muted">
                Audio storage: local disk (set S3_* for durable uploads).
              </div>
            )}
            <div className="text-[11px] text-muted px-1">
              {user.name} · {user.role.toLowerCase()}
            </div>
            {isClerkEnabled() && (
              <div className="px-1">
                <ClerkUserMenu />
              </div>
            )}
            {isDemoAuth() && <UserSwitcher users={users} currentId={user.id} />}
          </div>
        </aside>
        <main className="w-full min-w-0 flex-1 px-4 py-5 sm:px-6 md:max-w-6xl md:px-8 md:py-8">
          {(() => {
            if (access.status === "active") return null;
            if (access.status === "suspended") {
              return (
                <div className="mb-6 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                  Erota Sales Intelligence has paused AI Role Play and call review for this workspace.
                  {access.suspendedReason ? ` ${access.suspendedReason}` : ""} This is not a subscription cancellation.
                  Saved results stay viewable.
                </div>
              );
            }
            if (access.status === "comped" && access.compExpiresAt) {
              const until = formatPacificDate(access.compExpiresAt, {
                month: "long",
                day: "numeric",
                year: "numeric",
              });
              const planName = access.compPlanKey === "max" ? "Max" : "Pro";
              return (
                <div className="mb-6 rounded-lg border border-brand/30 bg-brand/5 px-4 py-3 text-sm text-marketing-ink">
                  Complimentary {planName} access until {until} Pacific. Your paid subscription is unchanged.
                </div>
              );
            }
            const exhausted =
              trial && !trial.expired
                ? [
                    trial.roleplay.remainingSeconds === 0 ? "AI Role Play" : null,
                    trial.callReview.remainingSeconds === 0 ? "call review" : null,
                  ].filter((x): x is string => Boolean(x))
                : [];
            const attention = !access.entitled || exhausted.length > 0;
            const summary = trial
              ? trial.expired
                ? `Your ${trial.totalDays}-day free trial has ended. Saved results stay viewable; upgrade to resume AI Role Play and call review.`
                : `Free trial: ${trial.daysLeft} day${trial.daysLeft === 1 ? "" : "s"} remaining · AI Role Play ${fmtMinutes(trial.roleplay.remainingSeconds ?? 0)} left · call review ${fmtMinutes(trial.callReview.remainingSeconds ?? 0)} left (shared by the workspace).${exhausted.length ? ` ${exhausted.join(" and ")} ${exhausted.length === 1 ? "is" : "are"} used up.` : ""}`
              : access.entitled
                ? `${access.status === "canceled" ? "Subscription canceled: access continues through the paid period." : ""}`
                : "Your subscription is inactive.";
            if (!summary) return null;
            return (
              <div
                className={`mb-6 rounded-lg border px-4 py-3 text-sm ${
                  attention ? "border-rose-200 bg-rose-50 text-rose-800" : "border-brand/30 bg-brand/5 text-marketing-ink"
                }`}
              >
                {summary}{" "}
                {manager ? (
                  <a href="/billing" className="font-semibold underline underline-offset-2">
                    {attention ? "Upgrade" : "Choose a plan"}
                  </a>
                ) : attention ? (
                  <span>Ask a workspace admin to upgrade.</span>
                ) : null}
              </div>
            );
          })()}
          {children}
        </main>
      </div>
    </ClerkRoot>
  );
}
