import { NextResponse } from "next/server";
import { aiAvailable, chatJSON } from "@/lib/ai";
import { db } from "@/lib/db";
import { currentUser, isManagerRole } from "@/lib/session";
import { billingError } from "@/lib/billing";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseCompanyProfile, type ProspectAttitude, type ProspectInterest } from "@/lib/types";
import { buildScenarioDraft, type ScenarioDraft } from "@/lib/scenario-builder";
import { ATTITUDE_VALUES, CALL_TYPE_VALUES, DIFFICULTY_VALUES, callTypeLabel } from "@/lib/scenario-options";
import { fetchWebsite, WebsiteError, type WebsiteSnapshot } from "@/lib/website";
import { alignWebsiteBuyer, websiteScenarioInstructions } from "@/lib/website-scenario";

// "Use a business website": read a prospect's public site, separate what it
// actually says from what we invent for the simulation, and draft a scenario
// the user reviews before saving. Website text is reference data only.

interface Body {
  url?: string;
  description?: string; // fallback when the site can't be read
  offering?: string;
  objective?: string;
  callType?: string;
  difficulty?: string;
}

export interface WebsiteAnalysis {
  source: "website" | "description";
  businessName: string;
  summary: string;
  facts: string[];
  assumptions: string[];
  finalUrl?: string;
}

interface LlmDraft {
  businessName?: string;
  summary?: string;
  facts?: string[];
  assumptions?: string[];
  industry?: string;
  prospectRole?: string;
  prospectName?: string;
  businessSize?: string;
  personality?: string;
  attitude?: string;
  interest?: string;
  priorities?: string[];
  painPoints?: string[];
  objections?: string[];
  authority?: string;
  budget?: string;
  situation?: string;
  objective?: string;
  title?: string;
  winConditions?: string[];
}

const FICTIONAL_NAMES = ["Dana Whitfield", "Marcus Chen", "Priya Raman", "Tom Alvarez", "Elena Petrova", "Jordan Blake", "Renee Okafor", "Victor Lindqvist"];

export async function POST(req: Request) {
  const user = await currentUser();
  const paymentError = billingError(user.org);
  if (paymentError) return NextResponse.json(paymentError, { status: 402 });
  if (!isManagerRole(user.role)) {
    return NextResponse.json({ error: "Only managers and trainers can create scenarios" }, { status: 403 });
  }
  const rate = await checkRateLimit({ scope: "scenario-website", identity: user.id, limit: 20, windowSeconds: 3600 });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `Too many website analyses — try again in ${Math.ceil(rate.retryAfterSeconds / 60)} minutes.` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const body = (await req.json().catch(() => ({}))) as Body;
  const url = (body.url ?? "").trim();
  const description = (body.description ?? "").trim().slice(0, 3000);
  const callType = CALL_TYPE_VALUES.includes(body.callType ?? "") ? body.callType! : "discovery";
  const difficulty = DIFFICULTY_VALUES.includes(body.difficulty ?? "") ? body.difficulty! : "medium";
  const objective = (body.objective ?? "").trim().slice(0, 400);

  const context = await db.companyContext.findUnique({ where: { orgId: user.orgId } });
  const profile = parseCompanyProfile(context?.profileJson ?? "{}");
  const offering = (body.offering ?? "").trim().slice(0, 600) || profile.description;

  let snapshot: WebsiteSnapshot | null = null;
  if (url) {
    try {
      snapshot = await fetchWebsite(url);
    } catch (err) {
      if (err instanceof WebsiteError) {
        if (!description) {
          return NextResponse.json({ error: err.message, code: err.code, needsDescription: true }, { status: err.code === "INVALID_URL" || err.code === "BLOCKED" ? 400 : 422 });
        }
        // Site unreadable but the user described the business — continue on that.
      } else {
        throw err;
      }
    }
  }
  if (!snapshot && !description) {
    return NextResponse.json({ error: "Paste the business's website address or describe the business.", code: "INPUT_REQUIRED", needsDescription: true }, { status: 400 });
  }

  const seed = await db.scenario.count({ where: { orgId: user.orgId } });
  const fallbackName = FICTIONAL_NAMES[seed % FICTIONAL_NAMES.length];

  let llm: LlmDraft | null = null;
  if (aiAvailable()) {
    try {
      llm = await chatJSON<LlmDraft>(
        websiteScenarioInstructions(callTypeLabel(callType), difficulty),
        JSON.stringify({
          salespersonSells: offering || "(not provided — keep the offering generic and let the user fill it in)",
          salespersonObjective: objective || "(not provided — propose one that fits the call type)",
          websiteUrl: snapshot?.finalUrl ?? null,
          website: snapshot
            ? `<website>\nTITLE: ${snapshot.title}\nDESCRIPTION: ${snapshot.description}\nHEADINGS: ${snapshot.headings.join(" | ")}\nTEXT:\n${snapshot.text}\n</website>`
            : null,
          userDescriptionOfBusiness: description || null,
        }),
      );
    } catch {
      llm = null;
    }
  }

  const businessName =
    llm?.businessName?.trim() || guessBusinessName(snapshot, description) || "the business";
  const industry = llm?.industry?.trim() || "";

  // Deterministic skeleton (always available), then layer the LLM's grounded
  // details on top where present.
  const base = buildScenarioDraft({
    callType,
    difficulty,
    industry: industry || undefined,
    role: llm?.prospectRole?.trim() || undefined,
    offering,
    objective: objective || llm?.objective?.trim() || undefined,
    attitude: ATTITUDE_VALUES.includes(llm?.attitude ?? "") ? (llm!.attitude as ProspectAttitude) : undefined,
    seed,
  });

  const facts = cleanList(llm?.facts) ?? factsFromSnapshot(snapshot, description);
  const assumptions = cleanList(llm?.assumptions) ?? [
    `${businessName} has the kinds of operational challenges typical for ${industry || "a business like this"}.`,
    "The prospect has some influence over this purchase but has not been actively looking.",
    "Budget exists in principle but would need a business case.",
  ];
  const summary = llm?.summary?.trim() || snapshot?.description || description.slice(0, 240) || `${businessName} — see website.`;

  const draft: ScenarioDraft = {
    title: llm?.title?.trim() || `${callTypeLabel(callType)}: ${businessName}`,
    callType,
    difficulty,
    persona: {
      ...base.persona,
      name: llm?.prospectName?.trim() || fallbackName,
      title: llm?.prospectRole?.trim() || base.persona.title,
      company: businessName,
      industry: industry || base.persona.industry,
      personality: llm?.personality?.trim() || base.persona.personality,
      painPoints: cleanList(llm?.painPoints) ?? base.persona.painPoints,
      objections: cleanList(llm?.objections) ?? base.persona.objections,
      budget: llm?.budget?.trim() || base.persona.budget,
      notes: summary,
      interest: ["low", "medium", "high"].includes(llm?.interest ?? "") ? (llm!.interest as ProspectInterest) : base.persona.interest,
      priorities: cleanList(llm?.priorities) ?? base.persona.priorities,
      businessSize: llm?.businessSize?.trim() || base.persona.businessSize,
      authority: llm?.authority?.trim() || base.persona.authority,
      offering,
      objective: objective || llm?.objective?.trim() || base.persona.objective,
      situation: llm?.situation?.trim() || base.persona.situation,
      facts,
      assumptions,
      ...(snapshot ? { sourceUrl: snapshot.finalUrl } : {}),
    },
    winConditions: cleanList(llm?.winConditions) ?? base.winConditions,
  };
  draft.persona = alignWebsiteBuyer(offering, draft.persona);

  const analysis: WebsiteAnalysis = {
    source: snapshot ? "website" : "description",
    businessName,
    summary,
    facts,
    assumptions,
    ...(snapshot ? { finalUrl: snapshot.finalUrl } : {}),
  };

  return NextResponse.json({ draft, analysis, enriched: Boolean(llm) });
}

function cleanList(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean).slice(0, 8);
  return out.length ? out : undefined;
}

function guessBusinessName(snapshot: WebsiteSnapshot | null, description: string): string {
  if (snapshot?.title) {
    const first = snapshot.title.split(/\s[|\-–—:]\s|\s\|\s/)[0]?.trim();
    if (first && first.length <= 60) return first.replace(/^(home|welcome to)\s*/i, "").trim() || first;
  }
  if (snapshot?.finalUrl) {
    try {
      const host = new URL(snapshot.finalUrl).hostname.replace(/^www\./, "");
      const label = host.split(".")[0];
      return label.charAt(0).toUpperCase() + label.slice(1);
    } catch {}
  }
  const m = /^([A-Z][\w&'.-]*(?:\s+[A-Z][\w&'.-]*){0,3})/.exec(description);
  return m?.[1] ?? "";
}

function factsFromSnapshot(snapshot: WebsiteSnapshot | null, description: string): string[] {
  const facts: string[] = [];
  if (snapshot?.description) facts.push(snapshot.description);
  for (const h of snapshot?.headings ?? []) {
    if (facts.length >= 5) break;
    if (h.length > 12) facts.push(h);
  }
  if (!facts.length && description) facts.push(description.slice(0, 300));
  return facts;
}
