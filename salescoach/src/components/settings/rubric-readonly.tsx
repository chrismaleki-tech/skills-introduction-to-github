import { Card } from "@/components/ui";
import type { RubricDimension } from "@/lib/types";

export function ReadOnlyDimensions({ dims }: { dims: RubricDimension[] }) {
  const totalWeight = dims.reduce((s, d) => s + d.weight, 0);
  return (
    <Card
      title="Dimensions"
      action={
        <span className="text-xs text-muted tabular-nums">
          {dims.length} dimensions · total weight {totalWeight % 1 === 0 ? totalWeight : totalWeight.toFixed(1)}
        </span>
      }
    >
      <div className="space-y-3">
        {dims.map((d) => (
          <div key={d.key} className="border border-line rounded-lg p-4 bg-surface-2/40">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{d.name}</span>
              {d.companySpecific && (
                <span className="inline-flex rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 text-[11px] font-medium text-brand">
                  Company-specific
                </span>
              )}
              <span className="ml-auto text-xs text-muted tabular-nums">
                weight {d.weight} · {totalWeight > 0 ? Math.round((d.weight / totalWeight) * 100) : 0}% of score
              </span>
            </div>
            {d.description && <p className="text-sm text-muted mt-2">{d.description}</p>}
            <ol className="mt-3 space-y-1">
              {d.levels.map((l) => (
                <li key={l.score} className="flex gap-2 text-xs text-muted">
                  <span className="w-3 shrink-0 font-medium text-foreground/70 tabular-nums">{l.score}</span>
                  <span>{l.description}</span>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    </Card>
  );
}
