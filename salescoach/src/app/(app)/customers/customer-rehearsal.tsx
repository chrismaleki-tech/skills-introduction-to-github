"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, LinkButton } from "@/components/ui";
import { callTypeLabel } from "@/lib/scenario-options";
import {
  customerRequest, editDraft, errorMessage, isBuyerVisible, postCustomer, withScope,
  type CustomerDraft, type CustomerScope,
} from "./customer-context";
import { EvidenceList, Field, inputClass, Notice, ResourceNotice, ScopeSelect, useCustomerData } from "./customer-ui";

type DraftResponse = { draft: CustomerDraft };
type SavedBrief = { id: string; scenarioId: string };
type SessionMode = "TEXT" | "VOICE";

export function CustomerRehearsal({ initialScope, voiceEnabled }: { initialScope: CustomerScope; voiceEnabled: boolean }) {
  const router = useRouter();
  const [scope, setScope] = useState(initialScope);
  const [scenarioId, setScenarioId] = useState("");
  const [review, setReview] = useState<DraftResponse>();
  const [objective, setObjective] = useState("");
  const [situation, setSituation] = useState("");
  const [saved, setSaved] = useState<SavedBrief>();
  const [busy, setBusy] = useState<"draft" | SessionMode>();
  const [error, setError] = useState<string>();
  const data = useCustomerData(scope);
  const { index, details, scoped, account, deal, contact, evidence, missingScope, validScope } = data;
  const ready = !!account && !!evidence && !missingScope;
  const scenarios = index.data?.scenarios ?? [];
  const connections = index.data?.connections ?? [];

  function clearReview() {
    setReview(undefined);
    setSaved(undefined);
    setError(undefined);
  }

  function changeScope(next: CustomerScope) {
    clearReview();
    setScope(next);
    window.history.replaceState(null, "", withScope("/customers/rehearse", next));
  }

  async function draft() {
    if (!ready || busy) return;
    clearReview();
    setBusy("draft");
    try {
      const response = await postCustomer<DraftResponse>({ action: "draft", ...validScope, scenarioId: scenarioId || undefined });
      if (!response.draft?.fingerprint) throw new Error("Erota did not return a reviewable brief. Draft it again.");
      setReview(response);
      setObjective(response.draft.objective);
      setSituation(response.draft.buyer.situation ?? "");
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(undefined);
    }
  }

  async function start(mode: SessionMode) {
    if (!ready || !review || busy || !objective.trim()) return;
    setBusy(mode);
    setError(undefined);
    try {
      const brief = saved ?? await postCustomer<SavedBrief>({
        action: "saveBrief",
        ...validScope,
        scenarioId: review.draft.scenarioId ?? (scenarioId || undefined),
        draft: editDraft(review.draft, objective, situation),
      });
      if (!brief.id || !brief.scenarioId) throw new Error("Erota did not return a saved brief. Try again.");
      setSaved(brief);
      const session = await customerRequest<{ id: string }>("/api/roleplay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenarioId: brief.scenarioId, customerBriefId: brief.id, mode }),
      });
      if (!session.id) throw new Error("The rehearsal did not return a session. Try starting it again.");
      router.push(`/roleplay/${encodeURIComponent(session.id)}`);
    } catch (error) {
      setError(errorMessage(error));
      setBusy(undefined);
    }
  }

  const buyerQuotes = review?.draft.buyer.sources;
  const citedRecords = review?.draft.seller.evidence ?? [];
  const buyerCitations = citedRecords
    .filter((record) => isBuyerVisible(record.visibility) && (buyerQuotes?.some(({ id }) => id === record.id) ?? !!record.excerpts?.length))
    .map((record) => ({ ...record, text: (buyerQuotes?.filter(({ id }) => id === record.id).map(({ excerpt }) => excerpt) ?? record.excerpts ?? []).join("\n\n") }));
  const sellerCitations = citedRecords.filter((record) => !isBuyerVisible(record.visibility));
  const selectedScenario = scenarios.find(({ id }) => id === (review?.draft.scenarioId ?? scenarioId));

  return (
    <div className="space-y-5">
      <Card title="Set the practice context">
        <div className="space-y-4">
          <ScopeSelect data={data} scope={scope} onChange={changeScope} disabled={!!busy} />
          {scenarios.length > 0 && (
            <Field title="Practice scenario">
              <select className={inputClass} value={scenarioId} disabled={!!busy} onChange={(e) => { clearReview(); setScenarioId(e.target.value); }}>
                <option value="">Recommended scenario</option>
                {scenarios.map((scenario) => <option key={scenario.id} value={scenario.id}>{scenario.title} · {callTypeLabel(scenario.callType)}</option>)}
              </select>
            </Field>
          )}
          <p className="text-sm text-muted">The scenario sets the call type and difficulty. Choosing an opportunity or buyer narrows the source context; you can also practice with just an account.</p>
          <ResourceNotice resource={index} loading="Loading customer accounts…" />
          <ResourceNotice resource={details} loading="Loading opportunities and buyer contacts…" />
          <ResourceNotice resource={scoped} loading="Loading scoped evidence…" />
          {index.data && !index.data.accounts.length && <Notice>No customer accounts are shared with you yet. <Link className="text-brand underline" href="/customers">Open Customers</Link></Notice>}
          {missingScope && <Notice error>The selected opportunity or buyer contact is unavailable. Change the selection to continue.</Notice>}
          {ready && !evidence.length && <Notice>No source evidence is available for this selection. The brief can only use the customer details that were shared.</Notice>}
          {error && !review && <Notice error>{error}</Notice>}
          <Button type="button" disabled={!ready || !!busy} onClick={() => void draft()}>{busy === "draft" ? "Drafting brief…" : review ? "Draft again" : "Draft rehearsal brief"}</Button>
        </div>
      </Card>

      {review && (
        <section aria-label="Review rehearsal brief" className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold">Review rehearsal brief</h2>
            <p className="mt-1 text-sm text-muted">
              {[account?.title, deal?.title, contact?.title, review.draft.scenarioTitle ?? selectedScenario?.title].filter(Boolean).join(" · ")}
            </p>
          </div>
          <Card title="Editable simulation choices">
            <div className="space-y-3">
              <p className="font-medium">{review.draft.title}</p>
              <Field title="Your practice objective">
                <input className={inputClass} value={objective} maxLength={500} disabled={!!busy} onChange={(e) => { setObjective(e.target.value); setSaved(undefined); }} />
              </Field>
              <Field title="Simulated situation (assumption)">
                <textarea className={inputClass} rows={3} value={situation} maxLength={600} disabled={!!busy} onChange={(e) => { setSituation(e.target.value); setSaved(undefined); }} />
              </Field>
              <p className="text-sm text-muted">The simulated situation is your practice setup, not a customer fact. Sourced facts, pain points and objections are read-only and stay tied to their sources.</p>
            </div>
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              <Card title="What the simulated buyer can know">
                <div className="space-y-3">
                  <p className="text-sm font-medium">{[review.draft.buyer.personaName, review.draft.buyer.personaTitle, review.draft.buyer.company].filter(Boolean).join(" · ") || "No specific buyer identity provided"}</p>
                  <FactList title="Buyer-visible facts" values={review.draft.buyer.facts} />
                  <FactList title="Sourced pain points" values={review.draft.buyer.painPoints} />
                  <FactList title="Sourced objections" values={review.draft.buyer.objections} />
                </div>
              </Card>
              <EvidenceList title="Buyer-visible citations" records={buyerCitations} connections={connections} contacts={details.data?.contacts} empty="No buyer-visible citations in this brief." />
            </div>
            <div className="space-y-4">
              <Card title="Seller-only prep">
                <div className="space-y-3">
                  <p className="text-sm text-muted">For your review only. The simulated buyer does not receive this information.</p>
                  <FactList title="Seller facts" values={review.draft.seller.facts} />
                </div>
              </Card>
              <EvidenceList title="Seller-only citations" records={sellerCitations} connections={connections} empty="No seller-only citations in this brief." />
            </div>
          </div>
          {error && <Notice error>{saved ? "The brief is saved. " : ""}{error}</Notice>}
          {!objective.trim() && <Notice>Add a practice objective before starting.</Notice>}
          {!voiceEnabled && <p className="text-sm text-muted">Voice is unavailable on this workspace; you can start a text rehearsal.</p>}
          <div className="flex flex-wrap gap-2">
            {voiceEnabled && <Button type="button" disabled={!ready || !!busy || !objective.trim()} onClick={() => void start("VOICE")}>{busy === "VOICE" ? "Starting voice…" : "Start voice rehearsal"}</Button>}
            <Button type="button" variant={voiceEnabled ? "secondary" : "primary"} disabled={!ready || !!busy || !objective.trim()} onClick={() => void start("TEXT")}>{busy === "TEXT" ? "Starting text…" : "Start text rehearsal"}</Button>
            <LinkButton href={withScope("/customers", validScope)} variant="secondary">Back to customer</LinkButton>
          </div>
        </section>
      )}
    </div>
  );
}

function FactList({ title, values }: { title: string; values: string[] }) {
  return (
    <div>
      <h3 className="mb-1 text-sm font-medium">{title}</h3>
      {values.length ? <ul className="list-disc space-y-1 pl-5 text-sm">{values.map((fact, i) => <li key={`${i}:${fact}`} className="break-words">{fact}</li>)}</ul>
        : <p className="text-sm text-muted">None provided by the available sources.</p>}
    </div>
  );
}
