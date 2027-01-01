import type { RubricDimension } from "@/lib/types";

export function RubricBrief({
  name,
  dimensions,
}: {
  name: string;
  dimensions: Pick<RubricDimension, "key" | "name" | "weight">[];
}) {
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm">
      <div className="font-medium">Scored on the {name} scorecard</div>
      <p className="mt-1 text-muted">
        {dimensions.map((dimension) => `${dimension.name} (weight ${dimension.weight})`).join(" · ")}
      </p>
    </div>
  );
}
