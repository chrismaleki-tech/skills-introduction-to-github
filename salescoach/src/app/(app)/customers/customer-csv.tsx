"use client";

import { useState } from "react";
import { Button, Card } from "@/components/ui";
import { csvMapping, guessCsvRecordType, readCsvHeaders, suggestCsvColumns, type CustomerConnection } from "./customer-context";
import { Field, inputClass, Notice } from "./customer-ui";

const columnFields = [
  ["id", "Record ID", true],
  ["title", "Record title", true],
  ["accountId", "Account ID", false],
  ["dealId", "Opportunity ID", false],
  ["contactId", "Contact ID", false],
  ["stage", "Stage", false],
  ["contactTitle", "Buyer job title", false],
  ["amount", "Amount", false],
  ["owner", "Owner", false],
  ["forecast", "Forecast", false],
  ["occurredAt", "Activity date", false],
  ["updatedAt", "Source update date", false],
  ["url", "Source link", false],
  ["text", "Notes / excerpt", false],
] as const;

export function CsvImport({ connections, busy, mutate }: {
  connections: CustomerConnection[];
  busy: boolean;
  mutate: (body: Record<string, unknown>, message: string) => Promise<boolean>;
}) {
  const [selectedId, setSelectedId] = useState("");
  const [csv, setCsv] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [kind, setKind] = useState("");
  const [system, setSystem] = useState("CSV");
  const [columns, setColumns] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const connectionId = connections.find(({ id }) => id === selectedId)?.id ?? connections[0]?.id;
  const ready = !!csv && !!connectionId && !!kind && columnFields.every(([key, , required]) => !required || columns[key]);

  function chooseKind(nextKind: string, fileHeaders: string[]) {
    setKind(nextKind);
    setColumns(nextKind ? suggestCsvColumns(fileHeaders, nextKind) : {});
  }

  async function loadFile(file?: File) {
    setCsv("");
    setHeaders([]);
    setColumns({});
    setError("");
    if (!file) return;
    setReading(true);
    try {
      if (file.size > 512_000) throw new Error("Choose a CSV file under 512 KB.");
      const contents = await file.text();
      const headers = readCsvHeaders(contents);
      setHeaders(headers);
      chooseKind(guessCsvRecordType(headers) ?? "", headers);
      setCsv(contents);
    } catch (error) {
      setError(error instanceof Error ? error.message : "The CSV file could not be read.");
    } finally {
      setReading(false);
    }
  }

  return (
    <Card title="Import mapped CSV">
      {!connections.length ? <p className="text-sm text-muted">Add a CSV connection before importing an export.</p> : (
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          if (!ready || busy) return;
          void mutate({ action: "importCsv", connectionId, csv, mapping: csvMapping(kind, system, columns) }, "CSV import submitted. Check Accounts and Unmatched records.");
        }}>
          <p className="text-sm text-muted">Import a point-in-time CRM or Deal Board export (up to 500 records). Use stable IDs to match records and avoid duplicates. Dates must use ISO format.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field title="CSV connection">
              <select className={inputClass} value={connectionId} onChange={(e) => setSelectedId(e.target.value)}>
                {connections.map((connection) => <option key={connection.id} value={connection.id}>{connection.name}</option>)}
              </select>
            </Field>
            <Field title="CSV file">
              <input type="file" accept=".csv,text/csv" className={inputClass} disabled={reading || busy} onChange={(e) => void loadFile(e.target.files?.[0])} />
            </Field>
          </div>
          {error && <Notice error>{error}</Notice>}
          {headers.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <p className="text-sm text-muted col-span-full">Confirm or choose the record type, then review the suggested columns. Changing the record type refreshes the suggestions. Map dates and source links separately if needed.</p>
              <Field title="Record type">
                <select className={inputClass} required value={kind} onChange={(e) => chooseKind(e.target.value, headers)}>
                  <option value="">Select a record type</option>
                  <option value="ACCOUNT">Accounts</option>
                  <option value="CONTACT">Contacts</option>
                  <option value="DEAL">Opportunities</option>
                  <option value="PIPELINE_EVENT">Pipeline history</option>
                  <option value="EVIDENCE">Evidence</option>
                </select>
              </Field>
              <Field title="System for record IDs">
                <select className={inputClass} value={system} onChange={(e) => setSystem(e.target.value)}>
                  <option value="CSV">CSV exports</option>
                  <option value="SALESFORCE">Salesforce</option>
                  <option value="HUBSPOT">HubSpot</option>
                  <option value="DYNAMICS">Microsoft Dynamics</option>
                </select>
              </Field>
              {kind && columnFields.filter(([key]) => (kind !== "ACCOUNT" || key !== "accountId") && (kind !== "DEAL" || key !== "dealId") && (kind !== "CONTACT" || key !== "contactId")).map(([key, title, required]) => (
                <Field key={key} title={title}>
                  <select className={inputClass} required={required} value={columns[key] ?? ""} onChange={(e) => setColumns((previous) => ({ ...previous, [key]: e.target.value }))}>
                    <option value="">{required ? "Select a column" : "Not mapped"}</option>
                    {headers.map((header) => <option key={header} value={header}>{header}</option>)}
                  </select>
                </Field>
              ))}
            </div>
          )}
          <Button type="submit" disabled={!ready || reading || busy}>Import CSV</Button>
        </form>
      )}
    </Card>
  );
}
