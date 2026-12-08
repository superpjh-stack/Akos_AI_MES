import { Link } from "react-router-dom";
import { filterParams } from "../../workspace/api";
import type { Analysis } from "../../workspace/types";
import type { ProcessFilters } from "./shared";

export type ProcessComparison = {
  code: string;
  planned: number | null;
  actual: number | null;
  difference: number | null;
  rework: number | null;
  lead: number | null;
};
export const numberLabel = (n: number | null, unit = "") =>
  n == null
    ? "미수집"
    : `${n.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}${unit}`;
export function comparisonRows(data: Analysis): ProcessComparison[] {
  const series = data.series;
  const codes = [
    ...new Set(
      Object.values(series).flatMap((points) =>
        points.map((point) => point.label),
      ),
    ),
  ];
  const value = (key: string, code: string) =>
    series[key]?.find((point) => point.label === code)?.value ?? null;
  return codes.map((code) => {
    const planned = value("planned_hours", code),
      actual = value("actual_hours", code);
    return {
      code,
      planned,
      actual,
      difference: planned == null || actual == null ? null : actual - planned,
      rework: value("rework_rate", code),
      lead: value("lead_time_hours", code),
    };
  });
}
export function ProcessLinks({
  row,
  filters,
}: {
  row: ProcessComparison;
  filters: ProcessFilters;
}) {
  const scope = { ...filters, process_code: row.code, page: 1 };
  // History is filtered by audit time, not production start: omit dates deliberately.
  return (
    <div className="actions">
      <Link
        to={`/process/results?${filterParams({ ...scope, tab: "results" })}`}
      >
        작업 실적
      </Link>
      <Link to={`/process/results?${filterParams({ ...scope, tab: "plans" })}`}>
        공정 계획
      </Link>
      <Link
        to={`/process/history?${filterParams({ ...scope, start: null, end: null })}`}
      >
        전체 기간 변경 이력
      </Link>
    </div>
  );
}
export function ComparisonBar({ row }: { row: ProcessComparison }) {
  const max = Math.max(row.planned ?? 0, row.actual ?? 0, 1);
  return (
    <div
      className="process-compare-bars"
      aria-label={`${row.code} 계획 ${numberLabel(row.planned, "시간")}, 실적 ${numberLabel(row.actual, "시간")}`}
    >
      <div>
        <span>계획</span>
        <i style={{ width: `${((row.planned ?? 0) / max) * 100}%` }} />
      </div>
      <div>
        <span>실적</span>
        <i style={{ width: `${((row.actual ?? 0) / max) * 100}%` }} />
      </div>
    </div>
  );
}
