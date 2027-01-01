import type { SourceAdapter } from "../contract";
import {
  canonical, configuredFields, cursorFor, customValues, opaque, originFor, readApi, related, requiredId, responseRows,
  safeContinuation, selected, string, timestamp, windowFor,
} from "./http";

const SYSTEM = "DYNAMICS";
const PAGE_SIZE = 200;
const LOGICAL_NAME = "@Microsoft.Dynamics.CRM.lookuplogicalname";
const FORMATTED_VALUE = "@OData.Community.Display.V1.FormattedValue";
const tables = [
  {
    name: "accounts", logical: "account", kind: "ACCOUNT", pk: "accountid", title: "name",
    extras: ["_parentaccountid_value"],
    fields: { website: "websiteurl", industryCode: "industrycode", stateCode: "statecode", ownerId: "_ownerid_value" },
  },
  {
    name: "contacts", logical: "contact", kind: "CONTACT", pk: "contactid", title: "fullname",
    extras: ["_parentcustomerid_value"],
    fields: { email: "emailaddress1", role: "jobtitle", stateCode: "statecode", ownerId: "_ownerid_value" },
  },
  {
    name: "opportunities", logical: "opportunity", kind: "DEAL", pk: "opportunityid", title: "name",
    extras: ["_parentaccountid_value", "_parentcontactid_value", "_customerid_value"],
    fields: {
      stageCode: "salesstage", amount: "estimatedvalue", stateCode: "statecode", statusCode: "statuscode",
      closeDate: "estimatedclosedate", probability: "closeprobability", ownerId: "_ownerid_value",
    },
  },
] as const;

/** https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/page-results */
export const pullDynamics: SourceAdapter = async input => {
  const range = windowFor(input);
  const origin = originFor(
    input.config.baseUrl,
    /^(?:[a-z0-9-]+\.)+(?:dynamics\.com|dynamics\.cn|microsoftdynamics\.(?:de|us)|appsplatform\.us)$/,
    SYSTEM,
  );
  const version = input.config.apiVersion ?? "v9.2";
  if (typeof version !== "string" || !/^v9\.\d$/.test(version)) throw new Error(`${SYSTEM}: invalid apiVersion`);
  const custom = configuredFields(input.config, SYSTEM, tables.map(table => table.kind), /^[a-z][a-z0-9_]{0,80}$/);
  const cursors = cursorFor(input, SYSTEM, `${origin}/${version}/${custom.cursorScope}`, range);
  const { phase, token } = cursors.read(tables.length);
  const table = tables[phase];
  if (range.since === range.until) return { records: [] };
  const path = `/api/data/${version}/${table.name}`;
  const allowed = (pathname: string) => pathname === path;
  const url = token ? safeContinuation(token, origin, allowed, SYSTEM) : new URL(path, origin);
  const customColumns = custom.forKind(table.kind);
  if (!token) {
    url.searchParams.set("$select", [...new Set([table.pk, table.title, "createdon", "modifiedon", ...table.extras, ...Object.values(table.fields), ...customColumns])].join(","));
    url.searchParams.set("$filter", `modifiedon ge ${range.since} and modifiedon lt ${range.until}`);
    url.searchParams.set("$orderby", `modifiedon asc,${table.pk} asc`);
  }
  const response = await readApi(input, SYSTEM, origin)(url, {
    headers: {
      "OData-MaxVersion": "4.0", "OData-Version": "4.0",
      Prefer: `odata.maxpagesize=${PAGE_SIZE},odata.include-annotations="Microsoft.Dynamics.CRM.lookuplogicalname,OData.Community.Display.V1.FormattedValue"`,
    },
  });
  const continuation = opaque(response["@odata.nextLink"], SYSTEM);
  if (continuation) safeContinuation(continuation, origin, allowed, SYSTEM);
  const records = responseRows(response.value, SYSTEM, PAGE_SIZE).map(row => {
    const key = requiredId(row[table.pk], SYSTEM);
    const recordUrl = new URL("/main.aspx", origin);
    recordUrl.search = new URLSearchParams({ pagetype: "entityrecord", etn: table.logical, id: key }).toString();
    const refs = [
      ...related(SYSTEM, "ACCOUNT", row._parentaccountid_value),
      ...related(SYSTEM, "CONTACT", row._parentcontactid_value),
    ];
    for (const lookup of ["_parentcustomerid_value", "_customerid_value"]) {
      const logical = row[lookup + LOGICAL_NAME];
      if (logical === "account" || logical === "contact") {
        refs.push(...related(SYSTEM, logical === "account" ? "ACCOUNT" : "CONTACT", row[lookup]));
      }
    }
    return canonical(SYSTEM, table.kind, key, {
      title: (string(row[table.title]) ?? key).slice(0, 512),
      occurredAt: timestamp(row.createdon),
      updatedAt: timestamp(row.modifiedon),
      url: recordUrl.toString(),
      fields: {
        ...selected(row, table.fields),
        ...customValues(row, customColumns),
        ...selected(row, { stage: `salesstage${FORMATTED_VALUE}`, status: `statuscode${FORMATTED_VALUE}` }),
        ...(table.kind === "DEAL" && typeof row.statecode === "number"
          ? { isClosed: row.statecode === 1 || row.statecode === 2, isWon: row.statecode === 1 } : {}),
      },
      refs,
    });
  });
  const nextCursor = continuation ? cursors.encode(phase, continuation) : phase + 1 < tables.length ? cursors.encode(phase + 1) : undefined;
  return { records, nextCursor };
};
