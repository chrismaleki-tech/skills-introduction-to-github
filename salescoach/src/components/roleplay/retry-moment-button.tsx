"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";

export function RetryMomentButton({ sessionId, skillKey }: { sessionId: string; skillKey: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/roleplay/${sessionId}/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skillKey }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !data.id) {
        setError(data.error ?? "Could not start the retry.");
        setBusy(false);
        return;
      }
      router.push(`/roleplay/${data.id}`);
      router.refresh();
    } catch {
      setError("Network error. Try again.");
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <Button variant="secondary" onClick={() => void start()} disabled={busy}>
        {busy ? "Starting retry..." : "Retry this moment"}
      </Button>
      <p className="mt-1.5 text-xs text-muted">
        The earlier conversation stays. You say this moment again, and only this skill is scored.
      </p>
      {error && <p className="mt-1 text-xs text-rose-700">{error}</p>}
    </div>
  );
}
