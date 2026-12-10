import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { money, type Row } from "../../api";
import { bomCount, measured, percent } from "./format";
const shown = (value: unknown): ReactNode =>
  value == null || value === "" ? "미확인" : String(value);
export function CandidateMatrix({ basis, rows }: { basis: Row; rows: Row[] }) {
  const features = new Map<string, Row>();
  for (const row of rows)
    for (const feature of row.comparison || [])
      features.set(feature.key || feature.label, feature);
  const metrics: [string, ReactNode, (row: Row) => ReactNode][] = [
    [
      "데이터",
      basis.is_synthetic ? "가상" : "실제",
      (row) => (row.is_synthetic ? "가상" : "실제"),
    ],
    ["유사도", "비교 기준", (row) => percent(row.similarity)],
    [
      "양식 원가",
      money(basis.totals?.formula_cost),
      (row) => money(row.formula_cost),
    ],
    ["정산 원가", "기준 견적에는 미표시", (row) => money(row.actual_cost)],
    [
      "견적 납기",
      measured(basis.delivery_days, "일"),
      (row) => measured(row.quoted_days, "일"),
    ],
    [
      "실제 소요일",
      "기준 견적에는 미표시",
      (row) => measured(row.actual_days, "일"),
    ],
    [
      "BOM",
      bomCount(basis.bom?.rows, basis.bom?.state),
      (row) => bomCount(row.bom_rows, row.bom_state),
    ],
  ];
  return (
    <div className="table-wrap similar-matrix">
      <table>
        <caption>기준 견적과 선택 후보 비교</caption>
        <thead>
          <tr>
            <th scope="col">비교 항목</th>
            <th scope="col">
              기준 · {basis.project.name} v{basis.version}
            </th>
            {rows.map((row) => (
              <th scope="col" key={row.project_id}>
                {row.name}
                <br />
                <Link
                  to={`/quotes/${row.quote_id}${row.is_synthetic ? "?include_synthetic=true" : ""}`}
                >
                  근거 견적
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metrics.map(([label, baseline, render]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{baseline}</td>
              {rows.map((row) => (
                <td key={row.project_id}>{render(row)}</td>
              ))}
            </tr>
          ))}
          {Array.from(features.entries()).map(([key, feature]) => (
            <tr key={`feature-${key}`}>
              <th scope="row">{feature.label}</th>
              <td>{shown(feature.baseline)}</td>
              {rows.map((row) => {
                const match = (row.comparison || []).find(
                  (f: Row) => (f.key || f.label) === key,
                );
                return (
                  <td key={row.project_id}>
                    {shown(match?.candidate)}
                    <small>
                      {match?.distance == null
                        ? "산정 제외"
                        : `특징 거리 ${match.distance.toFixed(3)}`}
                    </small>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function FeatureComparison({ row }: { row: Row }) {
  const features = [...(row.comparison || [])].sort(
    (a, b) => (b.distance ?? -1) - (a.distance ?? -1),
  );
  if (!features.length)
    return (
      <p className="production-empty">
        상세 비교 특징이 없습니다. 근거 견적에서 내용을 확인하세요.
      </p>
    );
  return (
    <div className="table-wrap">
      <table>
        <caption>특징별 차이</caption>
        <thead>
          <tr>
            <th scope="col">특징</th>
            <th scope="col">기준 견적</th>
            <th scope="col">후보 견적</th>
            <th scope="col">특징 거리</th>
          </tr>
        </thead>
        <tbody>
          {features.map((feature, index) => (
            <tr key={feature.key || `${feature.label}-${index}`}>
              <th scope="row">{feature.label}</th>
              <td>{shown(feature.baseline)}</td>
              <td>{shown(feature.candidate)}</td>
              <td>
                {feature.distance == null
                  ? "산정 제외"
                  : feature.distance.toFixed(3)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
