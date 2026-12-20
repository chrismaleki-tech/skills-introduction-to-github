"use client";

import { useState } from "react";
import { Button, Card, EmptyState, LinkButton, StatusPill } from "@/components/ui";
import { dateLabel, safeSourceUrl, withScope, type CustomerScope } from "./customer-context";
import { GongEvidenceActions } from "./customer-files";
import { CustomerSources } from "./customer-sources";
import {
  EvidenceList, Notice, RecordFields, ResourceNotice, RetryButton, ScopeSelect, SourceRecord, useCustomerData,
} from "./customer-ui";

export function CustomerWorkspace({ initialScope }: { initialScope: CustomerScope }) {
  const [scope, setScope] = useState(initialScope);
  const [view, setView] = useState<"accounts" | "sources">("accounts");
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<string>();
  const data = useCustomerData(scope, version);
  const { index, details, scoped, account, deal, contact, missingScope, evidence } = data;
  const refresh = () => setVersion((n) => n + 1);
  const timestamp = dateLabel(account?.updatedAt);
  const accountUrl = safeSourceUrl(account?.url);
  const ready = !!account && !!evidence && !missingScope;

  function changeScope(next: CustomerScope) {
    setScope(next);
    setNotice(undefined);
    window.history.replaceState(null, "", withScope("/customers", next));
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant={view === "accounts" ? "primary" : "secondary"} aria-pressed={view === "accounts"} onClick={() => setView("accounts")}>Accounts</Button>
        <Button type="button" variant={view === "sources" ? "primary" : "secondary"} aria-pressed={view === "sources"} onClick={() => setView("sources")}>Sources</Button>
        <div className="sm:ml-auto"><RetryButton onClick={refresh} /></div>
        {view === "accounts" && (ready || (!scope.accountId && !!index.data?.accounts.length)) && (
          <LinkButton href={withScope("/customers/rehearse", data.validScope)}>Create from customer</LinkButton>
        )}
      </div>
      {notice && <Notice>{notice}</Notice>}
      {view === "sources" ? (
        <CustomerSources data={data} scope={scope} onScopeChange={changeScope} onRefresh={refresh} />
      ) : (
        <>
          <Card title="Customer scope">
            <div className="space-y-3">
              <ScopeSelect data={data} scope={scope} onChange={changeScope} />
              <ResourceNotice resource={index} loading="Loading customer workspace…" />
              <ResourceNotice resource={details} loading="Loading opportunities and contacts…" />
              {missingScope && <Notice error>The selected opportunity or buyer contact is unavailable. Change the selection to continue.</Notice>}
            </div>
          </Card>
          {index.data && !account && !scope.accountId && (
            <Card>
              <EmptyState
                title={index.data.accounts.length ? "Choose an account" : "No customer accounts yet"}
                hint={index.data.accounts.length ? "Open an account to see its opportunities, stakeholders and source evidence." : index.data.canManage ? "Connect or import a source to bring accounts into this workspace." : "No accounts are shared with you yet. Ask your workspace manager for access."}
                action={!index.data.accounts.length && index.data.canManage ? <Button type="button" onClick={() => setView("sources")}>Open sources</Button> : undefined}
              />
            </Card>
          )}
          {account && (
            <>
              <Card title="Account overview" action={accountUrl && <a className="text-xs font-medium text-brand underline underline-offset-2" href={accountUrl} target="_blank" rel="noopener noreferrer" aria-label="Open account source (new tab)">Open source ↗</a>}>
                <h3 className="mb-1 break-words text-lg font-semibold">{account.title}</h3>
                <p className="mb-3 text-xs text-muted">{timestamp ? <>Updated <time dateTime={account.updatedAt!}>{timestamp}</time></> : "Account update time not provided"}</p>
                <RecordFields fields={account.fields} />
              </Card>
              {details.data && (
                <div className="grid gap-4 lg:grid-cols-2">
                  <RecordGroup title="Opportunities" records={deal ? [deal] : details.data.deals} connections={index.data?.connections ?? []} empty="No opportunities were shared for this account." />
                  <RecordGroup title="Stakeholders" records={contact ? [contact] : details.data.contacts} connections={index.data?.connections ?? []} empty="No contacts were shared for this account." />
                </div>
              )}
              <ResourceNotice resource={scoped} loading="Loading evidence for the selected scope…" />
              {evidence && !missingScope && (
                <EvidenceList
                  title="Activity & evidence"
                  records={evidence}
                  connections={index.data?.connections ?? []}
                  contacts={details.data?.contacts}
                  empty="No activity or source evidence was shared for this selection. You can still rehearse using the available account details."
                  showFields
                  recordActions={index.data?.canManage ? (record, connection) => (
                    <GongEvidenceActions record={record} connection={connection} onQueued={() => {
                      setNotice("Gong media processing queued. Refresh to check its status.");
                      refresh();
                    }} />
                  ) : undefined}
                />
              )}
              {!!details.data?.fileJobs?.length && (
                <Card title="File processing for this account">
                  <ul className="space-y-2 text-sm">
                    {details.data.fileJobs.map((job) => (
                      <li key={job.id} className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 break-words">{job.fileName}</span>
                        <StatusPill status={job.status === "ERROR" ? "FAILED" : job.status} />
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function RecordGroup({ title, records, connections, empty }: {
  title: string;
  records: NonNullable<ReturnType<typeof useCustomerData>["evidence"]>;
  connections: NonNullable<ReturnType<typeof useCustomerData>["index"]["data"]>["connections"];
  empty: string;
}) {
  return (
    <Card title={title}>
      {records.length ? <div className="space-y-2">{records.map((record) => <SourceRecord key={record.id} record={record} connection={connections.find(({ id }) => id === record.connectionId)} />)}</div>
        : <p className="text-sm text-muted">{empty}</p>}
    </Card>
  );
}
