import { useId, type ReactNode } from "react";
import type { Filters, Metric, SeriesPoint } from "../workspace/types";

type WorkspaceFiltersProps = {
  value: Filters;
  onChange: (value: Filters) => void;
  onReset: () => void;
  projectControl?: ReactNode;
  showSyntheticToggle?: boolean;
};

export function WorkspaceFilters({
  value,
  onChange,
  onReset,
  projectControl,
  showSyntheticToggle = true,
}: WorkspaceFiltersProps) {
  const update = (change: Partial<Filters>) =>
    onChange({ ...value, ...change, page: 1 });
  return (
    <section className="workspace-filters" aria-label="조회 조건">
      <label className="field">
        <span>시작일</span>
        <input
          type="date"
          value={value.start ?? ""}
          max={value.end ?? undefined}
          onChange={(event) => update({ start: event.target.value || null })}
        />
      </label>
      <label className="field">
        <span>종료일</span>
        <input
          type="date"
          value={value.end ?? ""}
          min={value.start ?? undefined}
          onChange={(event) => update({ end: event.target.value || null })}
        />
      </label>
      {projectControl ?? (
        <label className="field">
          <span>프로젝트 ID</span>
          <input
            type="number"
            min={1}
            value={value.project_id ?? ""}
            onChange={(event) => {
              const id = event.target.valueAsNumber;
              update({
                project_id: Number.isSafeInteger(id) && id > 0 ? id : null,
              });
            }}
          />
        </label>
      )}
      {showSyntheticToggle && (
        <label className="workspace-synthetic">
          <input
            type="checkbox"
            checked={value.include_synthetic}
            onChange={(event) =>
              update({ include_synthetic: event.target.checked })
            }
          />
          가상 데이터 포함
        </label>
      )}
      <button type="button" className="secondary" onClick={onReset}>
        초기화
      </button>
    </section>
  );
}

function formatValue(value: number, unit: string) {
  const number = value.toLocaleString("ko-KR", { maximumFractionDigits: 12 });
  return unit ? `${number} ${unit}` : number;
}

export function MetricCards({ metrics }: { metrics: Metric[] }) {
  return (
    <div className="workspace-metrics">
      {metrics.map((metric) => (
        <article className="workspace-metric" key={metric.key}>
          <h3>{metric.label}</h3>
          <strong>
            {metric.value == null
              ? metric.unavailable_reason || "미수집"
              : formatValue(metric.value, metric.unit)}
          </strong>
          <small>{metric.formula}</small>
          {(metric.numerator != null || metric.denominator != null) && (
            <small>
              분자 {metric.numerator ?? "미수집"} / 분모{" "}
              {metric.denominator ?? "미수집"}
            </small>
          )}
        </article>
      ))}
    </div>
  );
}

export function DataChart({
  points,
  unit,
  domainMax = 0,
}: {
  points: SeriesPoint[];
  unit: string;
  domainMax?: number;
}) {
  const titleId = useId();
  const { min, max } = points.reduce(
    (extent, { value }) => ({
      min: Math.min(extent.min, value ?? 0),
      max: Math.max(extent.max, value ?? 0),
    }),
    { min: 0, max: domainMax },
  );
  const chartWidth = 360;
  const chartHeight = 156;
  const rowWidth = chartWidth / Math.max(points.length, 1);
  const position = (value: number) =>
    8 + ((max - value) / (max - min || 1)) * (chartHeight - 16);
  const baseline = position(0);

  if (points.length === 0)
    return <p className="empty">조회된 차트 데이터가 없습니다.</p>;

  return (
    <div className="workspace-chart">
      <svg
        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
        role="img"
        aria-labelledby={titleId}
      >
        <title id={titleId}>
          항목별 값 막대 차트{unit ? ` (${unit})` : ""}
        </title>
        <line
          x1={0}
          y1={baseline}
          x2={chartWidth}
          y2={baseline}
          stroke="currentColor"
        />
        {points.map(({ label, value }, index) => {
          if (value === null) return null;
          const y = position(value);
          return (
            <g key={index}>
              <title>
                {label} · {formatValue(value, unit)}
              </title>
              <rect
                x={rowWidth * index}
                y={0}
                width={rowWidth}
                height={chartHeight}
                fill="transparent"
              />
              <rect
                x={rowWidth * (index + 0.15)}
                y={Math.min(y, baseline)}
                width={rowWidth * 0.7}
                height={Math.max(Math.abs(y - baseline), 1)}
                fill="currentColor"
              />
            </g>
          );
        })}
      </svg>
      <div className="table-wrap">
        <table>
          <caption>차트 원자료</caption>
          <thead>
            <tr>
              <th scope="col">항목</th>
              <th scope="col">값</th>
            </tr>
          </thead>
          <tbody>
            {points.map(({ label, value }, index) => (
              <tr key={index}>
                <th scope="row">{label}</th>
                <td>{value === null ? "미수집" : formatValue(value, unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function WorkspacePagination({
  page,
  page_size,
  total,
  onChange,
}: {
  page: number;
  page_size: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const lastPage = Math.max(1, Math.ceil(total / page_size));
  return (
    <nav className="workspace-pagination" aria-label="결과 페이지">
      <span>
        총 {total.toLocaleString("ko-KR")}건 · {page} / {lastPage} 페이지
      </span>
      <button
        type="button"
        className="secondary"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        이전
      </button>
      <button
        type="button"
        className="secondary"
        disabled={page >= lastPage}
        onClick={() => onChange(page + 1)}
      >
        다음
      </button>
    </nav>
  );
}
