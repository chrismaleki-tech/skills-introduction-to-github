// Typed payloads for JSON-string columns (SQLite has no native Json type).
// Every JSON column in prisma/schema.prisma has a type + parse helper here.

// ---------- Rubrics / methodologies ----------

export interface RubricLevel {
  score: number; // 1..5
  description: string;
}

export interface RubricDimension {
  key: string; // stable identifier, e.g. "discovery"
  name: string;
  description: string;
  weight: number; // relative weight in the 0-100 rollup
  levels: RubricLevel[];
  companySpecific?: boolean; // added by the customer, not part of the preset
}

// ---------- Company context ----------

export interface CompanyProduct {
  name: string;
  description: string;
  differentiators: string[];
  idealFor: string;
}

export interface BuyerPersona {
  title: string;
  industry: string;
  painPoints: string[];
  notes: string;
}

export interface ObjectionEntry {
  objection: string;
  approvedResponse: string;
}

export interface CompetitorEntry {
  name: string;
  positioning: string; // how we win against them
}

export interface CompanyProfile {
  description: string;
  valueProps: string[];
  products: CompanyProduct[];
  personas: BuyerPersona[];
  objections: ObjectionEntry[];
  competitors: CompetitorEntry[];
  talkTracks: string[];
  pricingNotes: string;
}

export const EMPTY_COMPANY_PROFILE: CompanyProfile = {
  description: "",
  valueProps: [],
  products: [],
  personas: [],
  objections: [],
  competitors: [],
  talkTracks: [],
  pricingNotes: "",
};

// ---------- Ingestion / sampling policy ----------

export interface IngestionPolicy {
  minDurationSec: number; // calls shorter than this are skipped entirely
  sampleThreshold: number; // grade everything up to this many eligible calls/rep/month
  sampleSize: number; // random sample size per rep per month beyond threshold
  gradeManualUploads: boolean; // manual uploads bypass sampling
}

export const DEFAULT_INGESTION_POLICY: IngestionPolicy = {
  minDurationSec: 60,
  sampleThreshold: 10,
  sampleSize: 10,
  gradeManualUploads: true,
};

// ---------- Transcripts ----------

export interface TranscriptSegment {
  speaker: "rep" | "prospect";
  startSec: number;
  endSec: number;
  text: string;
  /** Stable id within this conversation. Assigned on read when an older record has none. */
  turnId?: string;
}

// ---------- Grades ----------

export interface QuoteRef {
  /** Seconds on the conversation timeline. Null when the original turn could not be located. */
  atSec: number | null;
  text: string;
  /** Milliseconds on the same timeline. Preferred over atSec when present. */
  atMs?: number | null;
  turnId?: string;
  speaker?: "rep" | "prospect";
}

export interface DimensionScore {
  key: string;
  name: string;
  score: number; // 1..5
  weight: number;
  rationale: string;
  quotes: QuoteRef[];
  /** Spoken practice passage for a weak dimension. Absent when the score is 4 or 5. */
  betterLine?: string;
}

/** Weak scores listed under Work on next, and the practice passages kept for them. */
export const WORK_ON_NEXT_COUNT = 3;

export interface Mechanics {
  talkRatio: number; // fraction of words spoken by the rep, 0..1
  questionCount: number; // questions asked by the rep
  longestMonologueSec: number; // longest uninterrupted rep stretch
  fillerWords: number;
  interruptions: number; // times the rep started before the prospect finished
}

export interface GradeResult {
  dimensionScores: DimensionScore[];
  overallScore: number; // 0..100
  band: ScoreBand;
  strengths: string[];
  improvements: string[];
  summary: string;
  mechanics: Mechanics;
  gradedBy: string;
}

export type ScoreBand = "exceptional" | "strong" | "developing" | "needs_coaching";

// ---------- Scenarios / role-play ----------

export type ProspectAttitude = "friendly" | "neutral" | "skeptical" | "busy";
export type ProspectInterest = "low" | "medium" | "high";

export interface ScenarioPersona {
  name: string;
  title: string;
  company: string;
  industry: string;
  personality: string; // e.g. "skeptical, time-pressed, data-driven"
  painPoints: string[];
  objections: string[]; // objections this persona will raise
  budget: string;
  notes: string;
  // --- Guided-builder fields (optional; scenarios created before the builder omit them) ---
  attitude?: ProspectAttitude;
  interest?: ProspectInterest; // starting level of interest in the rep's offering
  priorities?: string[]; // what this person is measured on / cares about this quarter
  businessSize?: string; // e.g. "50-200 employees"
  authority?: string; // decision authority, e.g. "Can approve up to $25k; larger needs the CFO"
  offering?: string; // what the rep sells (the seller's side of the call)
  objective?: string; // the rep's goal for this call
  situation?: string; // backstory for the call (how it came about, what happened before)
  facts?: string[]; // verified public facts about the business (website path)
  assumptions?: string[]; // simulation assumptions, clearly not verified
  sourceUrl?: string; // business website the scenario was drafted from
  voice?: string; // Realtime voice id override for this prospect
}

export interface RoleplayMessage {
  role: "rep" | "prospect";
  text: string;
  atMs: number; // ms since session start
  /** Stable id within this session. Older records receive one when read. */
  id?: string;
}

// ---------- Parse helpers ----------

function parse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

export const parseDimensions = (j: string) => parse<RubricDimension[]>(j, []);
export const parseCompanyProfile = (j: string) =>
  ({ ...EMPTY_COMPANY_PROFILE, ...parse<Partial<CompanyProfile>>(j, {}) }) as CompanyProfile;
export const parseIngestionPolicy = (j: string) =>
  ({ ...DEFAULT_INGESTION_POLICY, ...parse<Partial<IngestionPolicy>>(j, {}) }) as IngestionPolicy;
export const parseSegments = (j: string) => parse<TranscriptSegment[]>(j, []);
export const parseDimensionScores = (j: string) => parse<DimensionScore[]>(j, []);
export const parseStringArray = (j: string) => parse<string[]>(j, []);
export const parseMechanics = (j: string) =>
  parse<Mechanics>(j, {
    talkRatio: 0,
    questionCount: 0,
    longestMonologueSec: 0,
    fillerWords: 0,
    interruptions: 0,
  });
export const parsePersona = (j: string) =>
  parse<ScenarioPersona>(j, {
    name: "",
    title: "",
    company: "",
    industry: "",
    personality: "",
    painPoints: [],
    objections: [],
    budget: "",
    notes: "",
  });
export const parseMessages = (j: string) => parse<RoleplayMessage[]>(j, []);
