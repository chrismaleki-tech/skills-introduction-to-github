export type SourceProvider =
  | "GONG" | "SALESFORCE" | "HUBSPOT" | "DYNAMICS" | "WAREHOUSE" | "CSV" | "FILES";

export type RecordKind = "ACCOUNT" | "CONTACT" | "DEAL" | "PIPELINE_EVENT" | "EVIDENCE";
export type IdentityKind = "ACCOUNT" | "CONTACT" | "DEAL";

export type ExternalRef = { system: string; kind: IdentityKind; id: string };

export type SourceRecord = {
  kind: RecordKind;
  id: string;
  title: string;
  refs?: ExternalRef[];
  occurredAt?: string;
  updatedAt?: string;
  url?: string;
  visibility?: "BUYER" | "SELLER";
  fields?: Record<string, unknown>;
  text?: string;
  deleted?: boolean;
  matchRequired?: boolean;
};

export type SourcePage = { records: SourceRecord[]; nextCursor?: string };
export type PullInput = {
  config: Record<string, unknown>;
  credentials: Record<string, unknown>;
  cursor?: string;
  since: string;
  until: string;
  fetch?: typeof fetch;
};
export type SourceAdapter = (input: PullInput) => Promise<SourcePage>;

export const SOURCE_PROVIDERS = [
  "GONG", "SALESFORCE", "HUBSPOT", "DYNAMICS", "WAREHOUSE", "CSV", "FILES",
] as const satisfies readonly SourceProvider[];

export const RECORD_KINDS = [
  "ACCOUNT", "CONTACT", "DEAL", "PIPELINE_EVENT", "EVIDENCE",
] as const satisfies readonly RecordKind[];
