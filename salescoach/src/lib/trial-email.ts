import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "./db";
import { captureError } from "./monitoring";
import { TRIAL_ALLOWANCE } from "./plans";
import { appUrl } from "./stripe";

// A new trial workspace gets three notes: a welcome at signup, a nudge on day
// 3, and a close note on day 11. Paying, or opting out, stops the rest.
// Invited teammates never start a workspace, so they are not enrolled.

const RESEND_EMAILS = "https://api.resend.com/emails";
const DEFAULT_FROM = "Erota <hello@notifications.erota.io>";
const REPLY_TO = "support@erota.io";
const DAY_MS = 24 * 60 * 60 * 1000;
const FRESH_ORG_MS = 5 * 60 * 1000;

export const TRIAL_NUDGE_DAY = 3;
export const TRIAL_CLOSE_DAY = 11;

export type TrialEmailKind = "welcome" | "nudge" | "close";

type FetchLike = typeof fetch;

const TRIAL_EMAIL_TABLES = [
  `CREATE TABLE IF NOT EXISTS "TrialEmail" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TrialEmail_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "TrialEmail_orgId_kind_key" ON "TrialEmail" ("orgId", "kind")`,
  `CREATE TABLE IF NOT EXISTS "TrialEmailOptOut" (
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TrialEmailOptOut_pkey" PRIMARY KEY ("email")
  )`,
];

let tablesReady: Promise<void> | null = null;

export function ensureTrialEmailTables(): Promise<void> {
  if (!tablesReady) {
    tablesReady = (async () => {
      for (const statement of TRIAL_EMAIL_TABLES) {
        await db.$executeRawUnsafe(statement);
      }
    })()
      .then(() => undefined)
      .catch((error: unknown) => {
        tablesReady = null;
        throw error;
      });
  }
  return tablesReady;
}

function mailSecret() {
  return process.env.OPS_SECRET?.trim() || process.env.CRON_SECRET?.trim() || "";
}

export function trialUnsubscribeToken(email: string, secret = mailSecret()) {
  if (!secret) return "";
  return createHmac("sha256", secret).update(email.trim().toLowerCase()).digest("hex");
}

export function trialUnsubscribeValid(email: string, token: string) {
  const expected = trialUnsubscribeToken(email);
  if (!expected || !token) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(token);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function dueTrialEmail(input: {
  createdAt: Date;
  now: Date;
  planStatus: string;
  sent: readonly string[];
  optedOut: boolean;
}): TrialEmailKind | null {
  if (input.optedOut || input.planStatus !== "trialing") return null;
  if (!input.sent.includes("welcome")) return null;
  const ageDays = (input.now.getTime() - input.createdAt.getTime()) / DAY_MS;
  if (ageDays >= TRIAL_CLOSE_DAY && !input.sent.includes("close")) return "close";
  if (ageDays >= TRIAL_NUDGE_DAY && !input.sent.includes("nudge")) return "nudge";
  return null;
}

function firstName(name: string, email: string) {
  return name.trim().split(/\s+/).filter(Boolean)[0] || email.split("@")[0] || "there";
}

function endLabel(createdAt: Date, trialEndsAt: Date | null) {
  const end = trialEndsAt ?? new Date(createdAt.getTime() + TRIAL_ALLOWANCE.days * DAY_MS);
  return end.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
}

export function trialEmailMessage(input: {
  kind: TrialEmailKind;
  name: string;
  email: string;
  createdAt: Date;
  trialEndsAt: Date | null;
}): { subject: string; text: string } {
  const first = firstName(input.name, input.email);
  const home = appUrl();
  const billing = `${home}/billing`;
  const token = trialUnsubscribeToken(input.email);
  const stop = token
    ? `${home}/api/trial-email/unsubscribe?email=${encodeURIComponent(input.email)}&token=${token}`
    : `mailto:${REPLY_TO}?subject=Stop%20trial%20emails`;
  const ending = ["", `Stop these notes: ${stop}`, "", "Johnny Davis", "Erota"].join("\n");

  if (input.kind === "welcome") {
    return {
      subject: "Your Erota trial is ready",
      text: [
        `Hi ${first},`,
        "",
        `Your ${TRIAL_ALLOWANCE.days}-day trial is ready. Sign in and run a practice call:`,
        home,
        "",
        "When the trial is doing the job, keep the workspace on Pro or Max:",
        billing,
        ending,
      ].join("\n"),
    };
  }
  if (input.kind === "nudge") {
    return {
      subject: "Put your Erota trial to work",
      text: [
        `Hi ${first},`,
        "",
        "You are a few days into the trial. One scored practice call is the fastest way to see it.",
        home,
        "",
        "Teams that stay choose a plan before the trial ends:",
        billing,
        ending,
      ].join("\n"),
    };
  }
  return {
    subject: "Your Erota trial ends soon",
    text: [
      `Hi ${first},`,
      "",
      `Your trial ends on ${endLabel(input.createdAt, input.trialEndsAt)}. After that, practice and scoring stop unless you choose a plan.`,
      "",
      "Keep the workspace:",
      billing,
      "",
      `Reply to this email if you want help choosing Pro or Max.`,
      ending,
    ].join("\n"),
  };
}

async function optedOut(email: string) {
  const rows = await db.$queryRaw<{ email: string }[]>`
    SELECT "email" FROM "TrialEmailOptOut" WHERE "email" = ${email}
  `;
  return rows.length > 0;
}

async function claimSend(orgId: string, kind: TrialEmailKind) {
  const id = randomUUID();
  const inserted = await db.$executeRaw`
    INSERT INTO "TrialEmail" ("id", "orgId", "kind", "sentAt")
    VALUES (${id}, ${orgId}, ${kind}, NOW())
    ON CONFLICT ("orgId", "kind") DO NOTHING
  `;
  return inserted > 0;
}

async function releaseSend(orgId: string, kind: TrialEmailKind) {
  await db.$executeRaw`DELETE FROM "TrialEmail" WHERE "orgId" = ${orgId} AND "kind" = ${kind}`;
}

export async function recordTrialOptOut(email: string) {
  const normalized = email.trim().toLowerCase();
  await ensureTrialEmailTables();
  await db.$executeRaw`
    INSERT INTO "TrialEmailOptOut" ("email") VALUES (${normalized})
    ON CONFLICT ("email") DO NOTHING
  `;
}

export async function sendTrialEmail(
  input: {
    orgId: string;
    kind: TrialEmailKind;
    name: string;
    email: string;
    createdAt: Date;
    trialEndsAt: Date | null;
  },
  fetchImpl: FetchLike = fetch,
): Promise<{ status: "skipped" } | { status: "sent" }> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return { status: "skipped" };
  const email = input.email.trim().toLowerCase();
  await ensureTrialEmailTables();
  if (await optedOut(email)) return { status: "skipped" };
  if (!(await claimSend(input.orgId, input.kind))) return { status: "skipped" };

  const message = trialEmailMessage({ ...input, email });
  try {
    const response = await fetchImpl(RESEND_EMAILS, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.DEMO_FROM_EMAIL?.trim() || DEFAULT_FROM,
        to: [email],
        reply_to: REPLY_TO,
        subject: message.subject,
        text: message.text,
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Resend ${response.status}: ${detail.slice(0, 300)}`);
    }
  } catch (error) {
    await releaseSend(input.orgId, input.kind).catch(() => undefined);
    throw error;
  }
  return { status: "sent" };
}

type WelcomeUser = {
  role: string;
  email: string;
  name: string;
  org: {
    id: string;
    planStatus: string;
    planKey: string;
    createdAt: Date;
    trialEndsAt: Date | null;
  };
};

export async function maybeSendTrialWelcome(user: WelcomeUser) {
  if (user.role !== "ADMIN") return;
  if (user.org.planStatus !== "trialing" || user.org.planKey !== "trial") return;
  if (Date.now() - new Date(user.org.createdAt).getTime() > FRESH_ORG_MS) return;
  try {
    await sendTrialEmail({
      orgId: user.org.id,
      kind: "welcome",
      name: user.name,
      email: user.email,
      createdAt: user.org.createdAt,
      trialEndsAt: user.org.trialEndsAt,
    });
  } catch (error) {
    await captureError(error, { scope: "trial-email", orgId: user.org.id, kind: "welcome" });
  }
}

export async function sendDueTrialEmails(now = new Date(), fetchImpl: FetchLike = fetch) {
  await ensureTrialEmailTables();
  const orgs = await db.org.findMany({
    where: { planStatus: "trialing", planKey: "trial" },
    select: {
      id: true,
      createdAt: true,
      trialEndsAt: true,
      users: {
        where: { role: "ADMIN", removedAt: null },
        orderBy: { createdAt: "asc" },
        take: 1,
        select: { email: true, name: true },
      },
    },
  });
  const ids = orgs.map((org) => org.id);
  if (!ids.length) return { sent: 0 };
  const sentRows = await db.$queryRaw<{ orgId: string; kind: string }[]>`
    SELECT "orgId", "kind" FROM "TrialEmail" WHERE "orgId" IN (${Prisma.join(ids)})
  `;
  const emails = orgs.flatMap((org) => (org.users[0]?.email ? [org.users[0].email.toLowerCase()] : []));
  const optOuts = emails.length
    ? await db.$queryRaw<{ email: string }[]>`
        SELECT "email" FROM "TrialEmailOptOut" WHERE "email" IN (${Prisma.join(emails)})
      `
    : [];
  const sentByOrg = new Map<string, string[]>();
  for (const row of sentRows) {
    const list = sentByOrg.get(row.orgId) ?? [];
    list.push(row.kind);
    sentByOrg.set(row.orgId, list);
  }
  const opted = new Set(optOuts.map((row) => row.email));
  let sent = 0;
  for (const org of orgs) {
    const admin = org.users[0];
    if (!admin?.email) continue;
    const kind = dueTrialEmail({
      createdAt: org.createdAt,
      now,
      planStatus: "trialing",
      sent: sentByOrg.get(org.id) ?? [],
      optedOut: opted.has(admin.email.toLowerCase()),
    });
    if (!kind) continue;
    try {
      const result = await sendTrialEmail(
        {
          orgId: org.id,
          kind,
          name: admin.name,
          email: admin.email,
          createdAt: org.createdAt,
          trialEndsAt: org.trialEndsAt,
        },
        fetchImpl,
      );
      if (result.status === "sent") sent += 1;
    } catch (error) {
      await captureError(error, { scope: "trial-email", orgId: org.id, kind });
    }
  }
  return { sent };
}
