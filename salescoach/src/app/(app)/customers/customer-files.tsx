"use client";

import { useState } from "react";
import { Button, Card } from "@/components/ui";
import { customerRequest, errorMessage, gongMediaKinds, safeSourceUrl, type CustomerConnection, type CustomerRecord, type CustomerScope } from "./customer-context";
import { Field, inputClass, Notice, ResourceNotice, ScopeSelect, useCustomerData } from "./customer-ui";

const FILES_API = "/api/customer-context/files";
const INLINE_UPLOAD_BYTES = 4_000_000;
const MAX_UPLOAD_BYTES = 24_000_000;
const ACCEPTED_FILES = ".txt,.md,.csv,.pdf,.docx,.xlsx,.png,.jpg,.jpeg,.webp,.wav,.mp3,.m4a,.ogg,.webm,.mp4,.mov";

function postFileJson<T>(body: object) {
  return customerRequest<T>(FILES_API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function GongEvidenceActions({ record, connection, onQueued }: {
  record: CustomerRecord;
  connection?: CustomerConnection;
  onQueued: () => void;
}) {
  const [busy, setBusy] = useState<"audio" | "video">();
  const [error, setError] = useState<string>();
  const mediaKinds = gongMediaKinds(record, connection);
  if (!mediaKinds.length) return null;

  async function derive(media: "audio" | "video") {
    if (busy) return;
    setBusy(media);
    setError(undefined);
    try {
      await postFileJson({ action: "deriveGong", recordId: record.id, media });
      onQueued();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className="space-y-2">
      {error && <Notice error>{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        {mediaKinds.map((media) => <Button key={media} type="button" variant="secondary" disabled={!!busy} onClick={() => void derive(media)}>{busy === media ? "Requesting…" : `Process Gong ${media}`}</Button>)}
      </div>
    </div>
  );
}

export function CustomerFiles({ connections, data, scope, onScopeChange, onRefresh }: {
  connections: CustomerConnection[];
  data: ReturnType<typeof useCustomerData>;
  scope: CustomerScope;
  onScopeChange: (scope: CustomerScope) => void;
  onRefresh: () => void;
}) {
  const [selectedId, setSelectedId] = useState("");
  const [file, setFile] = useState<File>();
  const [transcript, setTranscript] = useState("");
  const [inputVersion, setInputVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [uploadedId, setUploadedId] = useState<string>();
  const connectionId = connections.find(({ id }) => id === selectedId)?.id ?? connections[0]?.id;
  const ready = !!data.account && !!data.details.data && !data.missingScope && !!connectionId;

  async function submit() {
    if (busy || (!uploadedId && (!ready || !file))) return;
    setBusy(true);
    setError(undefined);
    try {
      if (uploadedId) {
        await postFileJson({ action: "finish", uploadId: uploadedId });
      } else if (file && connectionId && data.validScope.accountId) {
        const context = { ...data.validScope, connectionId, transcript: transcript.trim() || undefined };
        if (!file.size || file.size > MAX_UPLOAD_BYTES) throw new Error("Choose a non-empty file no larger than 24 MB.");
        if (file.size <= INLINE_UPLOAD_BYTES) {
          const body = new FormData();
          body.set("file", file);
          for (const [key, value] of Object.entries(context)) if (value) body.set(key, value);
          await customerRequest(FILES_API, { method: "POST", body });
        } else {
          const { uploadUrl, uploadId, contentType } = await postFileJson<{ uploadUrl?: string; uploadId?: string; contentType?: string }>({
            action: "prepare", name: file.name, contentType: file.type || undefined, bytes: file.size, ...context,
          });
          const destination = safeSourceUrl(uploadUrl);
          if (!destination || !uploadId || !contentType) throw new Error("Erota did not return a valid upload destination.");
          const response = await fetch(destination, { method: "PUT", headers: { "Content-Type": contentType }, body: file, credentials: "omit", redirect: "error" });
          if (!response.ok) throw new Error("The file could not be uploaded. Try again.");
          setUploadedId(uploadId);
          await postFileJson({ action: "finish", uploadId });
        }
      }
      setUploadedId(undefined);
      setTranscript("");
      setFile(undefined);
      setInputVersion((n) => n + 1);
      onRefresh();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Add a document or recording">
      {!connections.length ? <p className="text-sm text-muted">Add a Files connection before uploading. Only attach files your workspace is authorized to use.</p> : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <p className="text-sm text-muted">Attach an authorized file to an account and optionally an opportunity or buyer. Uploaded evidence is seller-only. Files over 4 MB require configured direct storage (up to 24 MB).</p>
          <ScopeSelect data={data} scope={scope} onChange={onScopeChange} disabled={busy || !!uploadedId} />
          <ResourceNotice resource={data.details} loading="Loading opportunities and buyer contacts…" />
          {data.missingScope && <Notice error>The selected opportunity or buyer contact is unavailable. Change the selection to continue.</Notice>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field title="Files connection">
              <select className={inputClass} value={connectionId} disabled={busy || !!uploadedId} onChange={(e) => setSelectedId(e.target.value)}>
                {connections.map((connection) => <option key={connection.id} value={connection.id}>{connection.name}</option>)}
              </select>
            </Field>
            <Field title="File">
              <input key={inputVersion} type="file" accept={ACCEPTED_FILES} className={inputClass} disabled={busy || !!uploadedId} onChange={(e) => setFile(e.target.files?.[0])} />
            </Field>
          </div>
          <Field title="Existing transcript (optional)">
            <textarea className={inputClass} rows={3} value={transcript} maxLength={20_000} disabled={busy || !!uploadedId} onChange={(e) => setTranscript(e.target.value)} />
          </Field>
          {error && <Notice error>{error}</Notice>}
          {uploadedId && !busy && <Notice>The file was uploaded. Retry finishing the upload without sending it again.</Notice>}
          <Button type="submit" disabled={busy || (!uploadedId && (!ready || !file?.size))}>{busy ? "Uploading…" : uploadedId ? "Finish upload" : "Upload evidence"}</Button>
        </form>
      )}
    </Card>
  );
}
