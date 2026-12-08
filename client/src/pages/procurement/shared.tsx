import { type FilterState } from "../fat/shared";

export const base = "/procurement";
export type ProjectRow = {
  project_id: number;
  project_code: string;
  is_synthetic: boolean;
};
export const projectName = (row: ProjectRow) =>
  (row.project_code || "#" + row.project_id) +
  (row.is_synthetic ? " · 가상" : "");
export function evidence(
  path: string,
  row: ProjectRow,
  fields: Record<string, string>,
  includeSynthetic = false,
) {
  const q = new URLSearchParams({
    project_id: String(row.project_id),
    ...fields,
  });
  if (includeSynthetic || row.is_synthetic) q.set("include_synthetic", "true");
  return path + "?" + q;
}
export function SelectFilter({
  state,
  name,
  label,
  options,
}: {
  state: FilterState;
  name: string;
  label: string;
  options: [string, string][];
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select
        value={state.params.get(name) ?? ""}
        onChange={(e) => state.set(name, e.target.value)}
      >
        <option value="">전체</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
export type Order = ProjectRow & {
  id: number;
  reference: string;
  material: string;
  supplier: string;
  quantity: string;
  received: string;
  synthetic_receipts: number;
  remaining: string;
  unit: string;
  ordered_on: string;
  needed_on: string;
  promised_on: string | null;
  last_received_on: string | null;
  risk: string;
  status: string;
  version: number;
  delay_days: number | null;
};
export type EditOrder =
  | { action: "new"; project: number }
  | { action: "edit" | "receipt" | "cancel"; row: Order };
