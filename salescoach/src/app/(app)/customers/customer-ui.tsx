"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button, Card, StatusPill } from "@/components/ui";
import {
  contextApi, customerRequest, dateLabel, errorMessage, isBuyerVisible, label, safeSourceUrl, withScope,
  type CustomerConnection, type CustomerDetails, type CustomerIndex, type CustomerRecord, type CustomerScope,
} from "./customer-context";

export const inputClass =
  "w-full min-w-0 rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-sm focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent disabled:opacity-60";

export function Field({ title, children }: { title: string; children: ReactNode }) {
  return <label className="block min-w-0 space-y-1.5"><span className="block text-sm font-medium">{title}</span>{children}</label>;
}

export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <div role={error ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${error ? "border-rose-200 bg-rose-50 text-rose-800" : "border-line bg-surface-2 text-muted"}`}>
      {children}
    </div>
  );
}

type Resource<T> = { data?: T; error?: string; loading: boolean; retry: () => void };

export function useCustomerResource<T>(url?: string, version = 0): Resource<T> {
  const [attempt, setAttempt] = useState(0);
  const key = url ? JSON.stringify([url, version, attempt]) : null;
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>();

  useEffect(() => {
    if (!url || !key) return;
    const controller = new AbortController();
    customerRequest<T>(url, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setResult({ key, data }); },
      (error: unknown) => { if (!controller.signal.aborted) setResult({ key, error: errorMessage(error) }); },
    );
    return () => controller.abort();
  }, [key, url]);

  const current = key && result?.key === key ? result : undefined;
  return { data: current?.data, error: current?.error, loading: !!key && !current, retry: () => setAttempt((n) => n + 1) };
}

export function ResourceNotice({ resource, loading }: { resource: Resource<unknown>; loading: string }) {
  if (resource.error) return <Notice error>{resource.error} <button type="button" className="font-medium underline underline-offset-2" onClick={resource.retry}>Try again</button></Notice>;
  if (resource.loading) return <Notice>{loading}</Notice>;
  return null;
}

export function useCustomerData(scope: CustomerScope, version = 0) {
  const index = useCustomerResource<CustomerIndex>(contextApi, version);
  const details = useCustomerResource<CustomerDetails>(scope.accountId ? withScope(contextApi, { accountId: scope.accountId }) : undefined, version);
  const account = details.data?.account ?? index.data?.accounts.find(({ id }) => id === scope.accountId);
  const deal = details.data?.deals.find(({ id }) => id === scope.dealId);
  const contact = details.data?.contacts.find(({ id }) => id === scope.contactId);
  const validScope = { accountId: account?.id, dealId: deal?.id, contactId: contact?.id };
  const missingScope = !!details.data && ((scope.dealId && !deal) || (scope.contactId && !contact));
  const scoped = useCustomerResource<CustomerDetails>(
    deal || contact ? withScope(contextApi, validScope) : undefined, version,
  );
  return { account, deal, contact, index, details, scoped, validScope, missingScope, evidence: deal || contact ? scoped.data?.evidence : details.data?.evidence, version };
}

export function AccountPicker({ data, scope, onChange, disabled, title = "Account" }: {
  data: ReturnType<typeof useCustomerData>;
  scope: CustomerScope;
  onChange: (scope: CustomerScope) => void;
  disabled?: boolean;
  title?: string;
}) {
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [offsetHistory, setOffsetHistory] = useState([0]);
  const offset = offsetHistory[offsetHistory.length - 1];
  const needsSearch = !!query || offset > 0;
  const params = new URLSearchParams({ q: query, offset: String(offset) });
  const matches = useCustomerResource<CustomerIndex>(needsSearch ? `${contextApi}?${params}` : undefined, data.version);
  const accounts = (needsSearch ? matches.data : data.index.data);
  const missingAccount = !!scope.accountId && !accounts?.accounts.some(({ id }) => id === scope.accountId);

  function search() {
    setQuery(queryInput.trim());
    setOffsetHistory([0]);
  }

  return (
    <div className="space-y-2">
      <Field title={title}>
        <select className={inputClass} value={scope.accountId ?? ""} disabled={disabled || !accounts} onChange={(e) => onChange({ accountId: e.target.value || undefined })}>
          <option value="">Select an account</option>
          {missingAccount && <option value={scope.accountId}>{data.account?.title ?? (data.details.error ? "Account unavailable" : "Loading selected account…")}</option>}
          {accounts?.accounts.map((record) => <option key={record.id} value={record.id}>{record.title}</option>)}
        </select>
      </Field>
      {data.index.data && ((data.index.data.nextOffset != null || needsSearch || queryInput) ? (
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <input aria-label="Find account by name" placeholder="Find account by name" maxLength={100} className={inputClass} disabled={disabled} value={queryInput} onChange={(e) => setQueryInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }} />
            <Button type="button" variant="secondary" disabled={disabled} onClick={search}>Find</Button>
          </div>
          <ResourceNotice resource={matches} loading="Finding accounts…" />
          {accounts && !accounts.accounts.length && <p className="text-xs text-muted">No accounts match this search.</p>}
          {(offset > 0 || accounts?.nextOffset != null) && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" disabled={disabled || offset === 0} onClick={() => setOffsetHistory((previous) => previous.slice(0, -1))}>Previous</Button>
              <Button type="button" variant="secondary" disabled={disabled || accounts?.nextOffset == null} onClick={() => { if (accounts?.nextOffset != null) setOffsetHistory([...offsetHistory, accounts.nextOffset]); }}>Next</Button>
            </div>
          )}
        </div>
      ) : null)}
    </div>
  );
}

export function ScopeSelect({
  data, scope, onChange, disabled, accountTitle, dealTitle = "Opportunity", contactTitle = "Buyer contact",
}: {
  data: ReturnType<typeof useCustomerData>;
  scope: CustomerScope;
  onChange: (scope: CustomerScope) => void;
  disabled?: boolean;
  accountTitle?: string;
  dealTitle?: string;
  contactTitle?: string;
}) {
  const { details } = data;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <AccountPicker data={data} scope={scope} onChange={onChange} disabled={disabled} title={accountTitle} />
      <Field title={dealTitle}>
        <select className={inputClass} value={scope.dealId ?? ""} disabled={disabled || !details.data} onChange={(e) => onChange({ ...scope, dealId: e.target.value || undefined })}>
          <option value="">No specific opportunity</option>
          {scope.dealId && details.data && !data.deal && <option value={scope.dealId}>Opportunity unavailable</option>}
          {details.data?.deals.map((record) => <option key={record.id} value={record.id}>{record.title}</option>)}
        </select>
      </Field>
      <Field title={contactTitle}>
        <select className={inputClass} value={scope.contactId ?? ""} disabled={disabled || !details.data} onChange={(e) => onChange({ ...scope, contactId: e.target.value || undefined })}>
          <option value="">No specific contact</option>
          {scope.contactId && details.data && !data.contact && <option value={scope.contactId}>Contact unavailable</option>}
          {details.data?.contacts.map((record) => <option key={record.id} value={record.id}>{record.title}</option>)}
        </select>
      </Field>
    </div>
  );
}

function displayValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(displayValue).filter(Boolean).join(", ");
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, inner]) => {
      const text = displayValue(inner);
      return text ? [`${label(key)}: ${text}`] : [];
    }).join(" · ");
  }
  return "";
}

export function RecordFields({ fields }: { fields?: Record<string, unknown> }) {
  const entries = Object.entries(fields ?? {}).map(([key, value]) => [key, displayValue(value)] as const);
  if (!entries.length) return <p className="text-sm text-muted">No additional fields were shared.</p>;
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
      {entries.map(([key, value]) => (
        <div key={key} className="min-w-0">
          <dt className="text-xs text-muted">{label(key)}</dt>
          <dd className="break-words">{value || <span className="text-muted">Not provided</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ConnectionStatus({ connection }: { connection: CustomerConnection }) {
  const synced = dateLabel(connection.lastSyncedAt);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
      <StatusPill status={connection.status.toUpperCase()} />
      {synced ? <>Last synced <time dateTime={connection.lastSyncedAt!}>{synced}</time></> : "No successful sync recorded"}
    </div>
  );
}

export function SourceRecord({ record, connection, showFields = true, actions, speaker }: { record: CustomerRecord; connection?: CustomerConnection; showFields?: boolean; actions?: ReactNode; speaker?: string }) {
  const url = safeSourceUrl(record.url);
  const time = dateLabel(record.occurredAt);
  const excerptLimit = 420;
  return (
    <article className="space-y-2 rounded-lg border border-line bg-surface-2/50 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 break-words text-sm font-medium">{record.title}</h3>
        {url && <a className="shrink-0 text-xs font-medium text-brand underline underline-offset-2" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open source for ${record.title} (new tab)`}>Open source ↗</a>}
      </div>
      <p className="flex flex-wrap gap-x-2 text-xs text-muted">
        {[label(record.kind), connection?.name, isBuyerVisible(record.visibility) ? "Buyer-visible" : record.visibility ? "Seller only" : undefined].filter(Boolean).join(" · ")}
        {time && <time dateTime={record.occurredAt!}>{time}</time>}
      </p>
      {speaker && <p className="text-xs text-muted">Buyer speaker: {speaker}</p>}
      {connection && <ConnectionStatus connection={connection} />}
      {record.text && (
        record.text.length <= excerptLimit ? <p className="whitespace-pre-wrap break-words text-sm">{record.text}</p>
          : <details>
              <summary className="cursor-pointer rounded text-sm text-brand">Read source excerpt</summary>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm">{record.text}</p>
            </details>
      )}
      {showFields && <RecordFields fields={record.fields} />}
      {actions}
    </article>
  );
}

export function EvidenceList({ title, records, connections, empty, showFields = false, recordActions, contacts = [] }: {
  title: string;
  records: CustomerRecord[];
  connections: CustomerConnection[];
  contacts?: CustomerRecord[];
  empty: string;
  showFields?: boolean;
  recordActions?: (record: CustomerRecord, connection?: CustomerConnection) => ReactNode;
}) {
  return (
    <Card title={title}>
      {records.length
        ? <div className="space-y-2">{records.map((record) => {
          const connection = connections.find(({ id }) => id === record.connectionId);
          const speaker = isBuyerVisible(record.visibility) ? contacts.find(({ id }) => id === record.contactId)?.title : undefined;
          return <SourceRecord key={record.id} record={record} connection={connection} speaker={speaker} actions={recordActions?.(record, connection)} showFields={showFields && !!record.fields && Object.keys(record.fields).length > 0} />;
        })}</div>
        : <p className="text-sm text-muted">{empty}</p>}
    </Card>
  );
}

export function RetryButton({ onClick }: { onClick: () => void }) {
  return <Button type="button" variant="secondary" onClick={onClick}>Refresh workspace</Button>;
}
