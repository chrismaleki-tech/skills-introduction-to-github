import type { SourceAdapter, SourceRecord } from "../contract";
import {
  canonical, configuredFields, cursorFor, customValues, object, opaque, originFor, readApi, related, requiredId, responseRows,
  safeContinuation, selected, string, timestamp, windowFor,
} from "./http";

const SYSTEM = "SALESFORCE";
const streams = [
  {
    object: "Account",
    kind: "ACCOUNT",
    fields: { website: "Website", industry: "Industry", type: "Type", ownerId: "OwnerId" },
    extra: ["Name", "ParentId"],
  },
  {
    object: "Contact",
    kind: "CONTACT",
    fields: { email: "Email", role: "Title", department: "Department", ownerId: "OwnerId" },
    extra: ["Name", "AccountId"],
  },
  {
    object: "Opportunity",
    kind: "DEAL",
    fields: {
      stage: "StageName", amount: "Amount", closeDate: "CloseDate", probability: "Probability",
      isClosed: "IsClosed", isWon: "IsWon", forecastCategory: "ForecastCategoryName", ownerId: "OwnerId",
    },
    extra: ["Name", "AccountId", "ContactId"],
  },
  {
    object: "OpportunityHistory",
    kind: "PIPELINE_EVENT",
    fields: { stage: "StageName", amount: "Amount", closeDate: "CloseDate", probability: "Probability", forecastCategory: "ForecastCategory" },
    extra: ["OpportunityId", "Opportunity.AccountId"],
  },
] as const;

/** https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_queryall.htm */
export const pullSalesforce: SourceAdapter = async input => {
  const range = windowFor(input);
  const origin = originFor(input.config.baseUrl, /(?:^|\.)[a-z0-9-]+\.(?:salesforce\.com|cloudforce\.com|salesforce\.mil)$/, SYSTEM);
  const version = input.config.apiVersion ?? "v62.0";
  if (typeof version !== "string" || !/^v(?:[5-9]\d|\d{3})\.0$/.test(version)) {
    throw new Error(`${SYSTEM}: invalid apiVersion`);
  }
  const pipelineSince = timestamp(input.config.pipelineSince);
  if (input.config.pipelineSince !== undefined && (!pipelineSince || !/^\d{4}-/.test(pipelineSince))) {
    throw new Error(`${SYSTEM}: invalid pipelineSince`);
  }
  const history = input.config.includeOpportunityHistory !== false && (!pipelineSince || pipelineSince < range.until);
  const count = history ? streams.length : streams.length - 1;
  const custom = configuredFields(input.config, SYSTEM, streams.map(stream => stream.kind), /^[A-Za-z][A-Za-z0-9_]{0,80}$/);
  // Keep the bound out of non-history checkpoints. The selected CRM table and
  // its continuation don't depend on the organization's history retention.
  const cursors = cursorFor(input, SYSTEM, `${origin}/${version}/${custom.cursorScope}`, range);
  const historyCursors = cursorFor(input, SYSTEM, `${origin}/${version}/${custom.cursorScope}/history/${pipelineSince ?? ""}`, range);
  let state;
  try {
    state = cursors.read(streams.length - 1);
  } catch (error) {
    if (!history) throw error;
    state = historyCursors.read(streams.length);
    if (state.phase !== streams.length - 1) throw error;
  }
  const { phase, token } = state;
  const source = streams[phase];
  if (range.since === range.until) return { records: [] };
  const apiPath = `/services/data/${version}`;
  const customColumns = custom.forKind(source.kind);
  const columns = new Set(["Id", "CreatedDate", "SystemModstamp", "IsDeleted", ...source.extra, ...Object.values(source.fields), ...customColumns]);
  const historyStart = source.kind === "PIPELINE_EVENT" ? pipelineSince : undefined;
  const since = historyStart && historyStart > range.since ? historyStart : range.since;
  const retained = historyStart ? ` AND CreatedDate >= ${historyStart}` : "";
  const soql = `SELECT ${[...columns].join(", ")} FROM ${source.object} WHERE SystemModstamp >= ${since} AND SystemModstamp < ${range.until}${retained} ORDER BY SystemModstamp ASC, Id ASC`;
  // Salesforce sends /query/... even when the initial request was a QueryAll.
  const locator = (path: string) => {
    const prefix = `${apiPath}/query/`;
    return path.startsWith(prefix) && /^[A-Za-z0-9-]+$/.test(path.slice(prefix.length));
  };
  const url = token ? safeContinuation(token, origin, locator, SYSTEM) : new URL(`${apiPath}/queryAll`, origin);
  if (!token) url.searchParams.set("q", soql);
  const response = await readApi(input, SYSTEM, origin)(url, { headers: { "Sforce-Query-Options": "batchSize=200" } });
  const continuation = opaque(response.nextRecordsUrl, SYSTEM);
  if (typeof response.done !== "boolean" || response.done === Boolean(continuation)) {
    throw new Error(`${SYSTEM}: inconsistent query pagination`);
  }
  if (continuation) safeContinuation(continuation, origin, locator, SYSTEM);

  const records = responseRows(response.records, SYSTEM, 2_000).map((row): SourceRecord => {
    const key = requiredId(row.Id, SYSTEM);
    const occurredAt = timestamp(row.CreatedDate);
    const updatedAt = timestamp(row.SystemModstamp);
    const deleted = row.IsDeleted === true;
    const kind = source.kind;
    const fields = { ...selected(row, source.fields), ...customValues(row, customColumns) };
    if (kind === "PIPELINE_EVENT") {
      const refs = [
        ...related(SYSTEM, "DEAL", row.OpportunityId),
        ...related(SYSTEM, "ACCOUNT", object(row.Opportunity).AccountId),
      ];
      return deleted
        ? { kind, id: key, title: kind, deleted, updatedAt }
        : {
          kind, id: key, title: string(row.StageName) ?? "Opportunity history", occurredAt, updatedAt, refs,
          fields: { ...fields, eventType: "OPPORTUNITY_HISTORY" }, matchRequired: !refs.length,
        };
    }
    return canonical(SYSTEM, kind, key, {
      title: (string(row.Name) ?? key).slice(0, 512),
      occurredAt,
      updatedAt,
      deleted,
      url: `${origin}/lightning/r/${source.object}/${encodeURIComponent(key)}/view`,
      fields,
      refs: kind === "ACCOUNT"
        ? related(SYSTEM, "ACCOUNT", row.ParentId)
        : [...related(SYSTEM, "ACCOUNT", row.AccountId), ...related(SYSTEM, "CONTACT", row.ContactId)],
    });
  });
  const checkpoint = (nextPhase: number, next?: string) =>
    (nextPhase === streams.length - 1 ? historyCursors : cursors).encode(nextPhase, next);
  const nextCursor = continuation ? checkpoint(phase, continuation) : phase + 1 < count ? checkpoint(phase + 1) : undefined;
  return { records, nextCursor };
};
