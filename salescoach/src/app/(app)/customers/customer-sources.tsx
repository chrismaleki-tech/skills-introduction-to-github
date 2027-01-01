"use client";

import { useState } from "react";
import { Button, Card, EmptyState } from "@/components/ui";
import {
  contextApi, errorMessage, isRevoked, label, postCustomer,
  type CustomerConnection, type CustomerIndex, type CustomerRecord, type CustomerScope,
} from "./customer-context";
import { CsvImport } from "./customer-csv";
import { CustomerFiles } from "./customer-files";
import {
  ConnectionStatus, Field, inputClass, Notice, ResourceNotice, ScopeSelect, SourceRecord, useCustomerData, useCustomerResource,
} from "./customer-ui";

const providers = [
  ["SALESFORCE", "Salesforce"],
  ["HUBSPOT", "HubSpot"],
  ["DYNAMICS", "Microsoft Dynamics"],
  ["GONG", "Gong"],
  ["WAREHOUSE", "Warehouse / Gong Data Cloud"],
  ["CSV", "CSV import"],
  ["FILES", "Files"],
] as const;

const providerName = (provider: string) => providers.find(([id]) => id === provider)?.[1] ?? label(provider);
const managedUpload = (provider: string) => provider === "CSV" || provider === "FILES";
type Mutation = (body: Record<string, unknown>, message: string) => Promise<boolean>;

export function CustomerSources({ data, scope, onScopeChange, onRefresh }: {
  data: ReturnType<typeof useCustomerData>;
  scope: CustomerScope;
  onScopeChange: (scope: CustomerScope) => void;
  onRefresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ message: string; error?: boolean }>();
  const index = data.index.data;
  const connections = index?.connections ?? [];
  const active = connections.filter((connection) => !isRevoked(connection));
  const canManage = index?.canManage === true;

  const mutate: Mutation = async (body, message) => {
    if (busy) return false;
    setBusy(true);
    setResult(undefined);
    try {
      await postCustomer(body);
      setResult({ message });
      onRefresh();
      return true;
    } catch (error) {
      setResult({ message: errorMessage(error), error: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  function fileUploaded() {
    setResult({ message: "Upload received. Check the selected account for evidence as processing completes." });
    onRefresh();
  }

  return (
    <div className="space-y-4">
      {result && <Notice error={result.error}>{result.message}</Notice>}
      <ResourceNotice resource={data.index} loading="Loading customer sources…" />
      {index && (
        <Card title="Connected sources">
          {!connections.length ? <EmptyState title="No sources available" hint={canManage ? "Add a connection to sync or import customer records." : "Your manager can connect sources and share access with you."} />
            : <div className="grid gap-3 lg:grid-cols-2">{connections.map((connection) => <ConnectionCard key={connection.id} connection={connection} index={index} busy={busy} mutate={mutate} />)}</div>}
        </Card>
      )}
      {canManage && (
        <>
          <AddConnection index={index} busy={busy} mutate={mutate} />
          <CsvImport connections={active.filter(({ provider, allowedUserIds }) => provider === "CSV" && (allowedUserIds?.includes(index.viewerId) ?? true))} busy={busy} mutate={mutate} />
          <CustomerFiles connections={active.filter(({ provider, allowedUserIds }) => provider === "FILES" && (allowedUserIds?.includes(index.viewerId) ?? true))} data={data} scope={scope} onScopeChange={onScopeChange} onRefresh={fileUploaded} />
          <UnmatchedRecords index={index} busy={busy} mutate={mutate} />
        </>
      )}
    </div>
  );
}

function ConnectionCard({ connection, index, busy, mutate }: { connection: CustomerConnection; index: CustomerIndex; busy: boolean; mutate: Mutation }) {
  const [confirm, setConfirm] = useState(false);
  const revoked = isRevoked(connection);
  const syncing = /^(queued|syncing)$/i.test(connection.status);
  return (
    <article className="space-y-3 rounded-lg border border-line bg-surface-2/50 p-3">
      <div>
        <h3 className="break-words text-sm font-medium">{connection.name}</h3>
        <p className="mt-0.5 text-xs text-muted">{providerName(connection.provider)}</p>
      </div>
      <ConnectionStatus connection={connection} />
      {connection.error && <p className="break-words text-sm text-rose-700">{connection.error}</p>}
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted">Available with this source</p>
        {connection.capabilities?.length
          ? <ul className="list-disc space-y-0.5 pl-4 text-xs">{connection.capabilities.map((capability) => <li key={capability}>{capability}</li>)}</ul>
          : <p className="text-xs text-muted">The source did not report its capabilities.</p>}
      </div>
      {index.canManage && !revoked && (
        <>
          <div className="flex flex-wrap gap-2">
            {!managedUpload(connection.provider) && <Button type="button" variant="secondary" disabled={busy || syncing} onClick={() => void mutate({ action: "sync", connectionId: connection.id }, "Sync requested. Refresh to check its status.")}>{syncing ? "Sync in progress" : "Sync now"}</Button>}
            <Button type="button" variant="secondary" disabled={busy} aria-expanded={confirm} onClick={() => setConfirm((value) => !value)}>{confirm ? "Cancel" : "Revoke access"}</Button>
          </div>
          {confirm && (
            <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3">
              <p className="text-sm text-rose-800">Revoking this source removes access to its records and can invalidate rehearsals based on them.</p>
              <Button type="button" variant="danger" disabled={busy} onClick={() => void mutate({ action: "revoke", connectionId: connection.id }, "Connection revoked.")}>Confirm revoke</Button>
            </div>
          )}
          {index.members && <GrantEditor connection={connection} index={index} busy={busy} mutate={mutate} />}
        </>
      )}
    </article>
  );
}

function MemberPicker({ members, selected, onChange, disabled, requiredId }: {
  members: NonNullable<CustomerIndex["members"]>;
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  requiredId?: string;
}) {
  if (!members.length) return <p className="text-sm text-muted">No workspace members are available.</p>;
  return (
    <fieldset disabled={disabled} className="max-h-44 space-y-2 overflow-auto rounded-lg border border-line p-3">
      <legend className="px-1 text-sm font-medium">People with access</legend>
      {members.map(({ id, name, email }) => (
        <label key={id} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 accent-accent" checked={selected.includes(id)} disabled={id === requiredId} onChange={(e) => onChange(e.target.checked ? [...selected, id] : selected.filter((item) => item !== id))} />
          <span className="min-w-0 break-words">{name} <span className="text-xs text-muted">{email}</span></span>
        </label>
      ))}
    </fieldset>
  );
}

function GrantEditor({ connection, index, mutate, busy }: { connection: CustomerConnection; index: CustomerIndex; mutate: Mutation; busy: boolean }) {
  const initial = connection.allowedUserIds ?? [];
  const [selected, setSelected] = useState(initial);
  return (
    <details className="space-y-3">
      <summary className="cursor-pointer text-sm font-medium text-brand">Manage access</summary>
      <MemberPicker members={index.members ?? []} selected={selected} onChange={setSelected} disabled={busy} />
      <Button type="button" variant="secondary" disabled={busy} onClick={() => void mutate({ action: "grants", connectionId: connection.id, allowedUserIds: selected }, "Source access updated.")}>Save access</Button>
    </details>
  );
}

function AddConnection({ index, busy, mutate }: { index: CustomerIndex; busy: boolean; mutate: Mutation }) {
  const [name, setName] = useState("");
  const [provider, setProvider] = useState<string>(providers[0][0]);
  const [key, setKey] = useState("");
  const [selected, setSelected] = useState([index.viewerId]);

  return (
    <Card title="Add a source">
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || (!managedUpload(provider) && !key.trim())) return;
        void mutate({
          action: "createConnection", name: name.trim(), provider,
          credentialsKey: managedUpload(provider) ? undefined : key.trim(),
          allowedUserIds: index.members ? selected : undefined,
        }, "Connection added.");
      }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field title="Source name">
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
          </Field>
          <Field title="Provider">
            <select className={inputClass} value={provider} onChange={(e) => { setProvider(e.target.value); setKey(""); }}>
              {providers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
        </div>
        {!managedUpload(provider) && (
          <>
            <Field title="Provisioned connection reference">
              <input className={inputClass} value={key} autoComplete="off" onChange={(e) => setKey(e.target.value)} required maxLength={80} pattern={"[A-Za-z0-9_\\-]+"} />
            </Field>
            <p className="text-sm text-muted">Enter the reference your server administrator provided. Do not enter passwords, API keys or tokens.</p>
          </>
        )}
        {index.members && <MemberPicker members={index.members} selected={selected} onChange={setSelected} disabled={busy} requiredId={index.viewerId} />}
        <Button type="submit" disabled={busy || !name.trim() || (!managedUpload(provider) && !key.trim())}>Add connection</Button>
      </form>
    </Card>
  );
}

function UnmatchedRecords({ index, busy, mutate }: { index: CustomerIndex; busy: boolean; mutate: Mutation }) {
  const records = useCustomerResource<{ unmatched: CustomerRecord[] }>(`${contextApi}?unmatched=1`);
  const [recordId, setRecordId] = useState("");
  const [scope, setScope] = useState<CustomerScope>({});
  const data = useCustomerData(scope);
  const record = records.data?.unmatched.find(({ id }) => id === recordId);
  const canMap = record?.kind === "EVIDENCE" || record?.kind === "PIPELINE_EVENT";

  return (
    <Card title="Unmatched records">
      <div className="space-y-3">
        <p className="text-sm text-muted">Review ambiguous records before attaching them to a customer. They are not used in rehearsals until linked.</p>
        <ResourceNotice resource={records} loading="Checking for unmatched records…" />
        {records.data && !records.data.unmatched.length && <p className="text-sm text-muted">Nothing needs matching.</p>}
        {!!records.data?.unmatched.length && (
          <Field title="Record to review">
            <select className={inputClass} value={recordId} onChange={(e) => { setRecordId(e.target.value); setScope({}); }}>
              <option value="">Select a record</option>
              {records.data.unmatched.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}
            </select>
          </Field>
        )}
        {record && (
          <>
            <SourceRecord record={record} connection={index.connections.find(({ id }) => id === record.connectionId)} />
            {canMap ? (
              <>
                <ScopeSelect data={data} scope={scope} onChange={setScope} disabled={busy} accountTitle="Link to account" dealTitle="Link to opportunity" contactTitle="Link to contact" />
                <ResourceNotice resource={data.details} loading="Loading available opportunities and contacts…" />
                <Button type="button" disabled={busy || !data.validScope.accountId || !data.details.data || !!data.missingScope} onClick={() => void mutate({ action: "map", recordId, ...data.validScope }, "Record linked to the account.")}>Link record</Button>
              </>
            ) : <Notice>Correct account, contact or opportunity IDs in the source, then sync again.</Notice>}
          </>
        )}
      </div>
    </Card>
  );
}
