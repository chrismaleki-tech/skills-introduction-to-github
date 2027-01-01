"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function AssignPracticeButton({
  assignedToId,
  scenarioId,
  note,
}: {
  assignedToId: string;
  scenarioId: string;
  note: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function assign() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assignedToId,
          type: "ROLEPLAY",
          scenarioId,
          targetCount: 1,
          note,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Could not assign practice.");
        setBusy(false);
        return;
      }
      setDone(true);
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    }
    setBusy(false);
  }

  if (done) return <span className="text-xs font-medium text-emerald-700">Assigned</span>;

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void assign()}
        disabled={busy}
        className="text-brand hover:underline text-xs font-medium disabled:opacity-50"
      >
        {busy ? "Assigning..." : "Assign practice"}
      </button>
      {error && <span className="text-xs text-rose-700">{error}</span>}
    </span>
  );
}
