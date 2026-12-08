import { useState } from "react";
import { ChartNoAxesCombined } from "lucide-react";
import {
  comparisonRows,
  ComparisonBar,
  ProcessLinks,
  numberLabel,
} from "./analysis-comparison";
import { Link } from "react-router-dom";
import { MetricCards } from "../../components/workspace";
import type { Analysis, Evidence, Page } from "../../workspace/types";
import {
  ListPagination,
  LoadState,
  localDateTime,
  ProcessFilterBar,
  useProcessData,
  useProcessFilters,
} from "./shared";

export { ProcessHistory } from "./history";

export function ProcessAnalytics() {
  const state = useProcessFilters();
  const [retry, setRetry] = useState(0);
  const [sort, setSort] = useState<"difference" | "rework" | "lead" | "code">(
    "difference",
  );
  const sample = useProcessData<Page<{ id: number; label: string }>>(
    "/fat/references/projects",
    { search: "SAMPLE-PROCESS-100", include_synthetic: true, page_size: 5 },
  );
  const sampleProject = sample?.data?.items.find((row) =>
    row.label.includes("SAMPLE-PROCESS-100"),
  );
  const response = useProcessData<
    Analysis & { evidence_total: number; synthetic_count: number }
  >("/analytics/process", state.filters, retry);
  const data = response?.data;
  const rows = data ? comparisonRows(data) : [];
  const ranked = [...rows].sort((a, b) =>
    sort === "code"
      ? a.code.localeCompare(b.code, "ko")
      : (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity) ||
        a.code.localeCompare(b.code, "ko"),
  );
  const extra = [...rows]
    .filter((row) => row.difference != null && row.difference > 0)
    .sort((a, b) => b.difference! - a.difference!)[0];
  const rework = [...rows]
    .filter((row) => row.rework != null && row.rework > 0)
    .sort((a, b) => b.rework! - a.rework!)[0];
  return (
    <div className="purchase-workbench process-analysis-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">PROCESS ANALYSIS</span>
          <h2>공정별 차이를 찾고, 작업 기록에서 확인하세요.</h2>
          <p>승인 계획과 완료 실적의 공수·재작업·작업시간을 비교합니다.</p>
          <small>
            집계 결과는 확인할 항목을 찾는 근거이며, 원인 진단이나 생산성 판정이
            아닙니다.
          </small>
        </div>
        <ChartNoAxesCombined size={46} aria-hidden="true" />
      </header>
      {data && <MetricCards metrics={data.metrics} />}
      {data && (
        <section className="panel">
          <h2>먼저 살펴볼 공정</h2>
          <div className="precheck-evidence">
            <section>
              <h3>계획 대비 실적 공수 차이</h3>
              {extra ? (
                <>
                  <strong>
                    {extra.code} · +{numberLabel(extra.difference, " h")}
                  </strong>
                  <p>
                    선택 범위에서 실적 공수가 계획보다 큰 공정 중 차이가 가장
                    큽니다.
                  </p>
                  <ProcessLinks row={extra} filters={state.filters} />
                </>
              ) : (
                <p>
                  {rows.some((row) => row.difference != null)
                    ? "비교 가능한 공정에서 실적 공수가 계획보다 큰 항목이 없습니다."
                    : "계획과 실적이 함께 수집된 공정이 없어 비교할 수 없습니다."}
                </p>
              )}
            </section>
            <section>
              <h3>재작업률 확인</h3>
              {rework ? (
                <>
                  <strong>
                    {rework.code} · {numberLabel(rework.rework, "%")}
                  </strong>
                  <p>
                    조회 범위에서 재작업률이 가장 높습니다. 실제 건수와 작업
                    내용을 확인하세요.
                  </p>
                  <ProcessLinks row={rework} filters={state.filters} />
                </>
              ) : (
                <p>
                  {rows.some((row) => row.rework != null)
                    ? "집계된 실적에 재작업으로 표시된 기록이 없습니다."
                    : "재작업률을 계산할 실적이 없습니다."}
                </p>
              )}
            </section>
          </div>
        </section>
      )}
      <div className="risk-sample-access">
        <div>
          <strong>
            {state.filters.include_synthetic
              ? "샘플·가상 근거가 포함된 분석입니다"
              : "샘플로 공정별 분석을 체험하세요"}
          </strong>
          <span>계획·실적·재작업 사례가 연결된 공정 데이터를 확인합니다.</span>
        </div>
        {sampleProject ? (
          <Link
            to={`/process/analytics?project_id=${sampleProject.id}&include_synthetic=true`}
          >
            샘플 분석 보기
          </Link>
        ) : (
          <span>
            {!sample
              ? "샘플 확인 중…"
              : sample.error
                ? "샘플 조회 실패 · 아래에서 범위를 선택하세요."
                : "접근 가능한 샘플이 없습니다."}
          </span>
        )}
      </div>
      <section className="panel">
        <h2>분석 범위 선택</h2>
        <p className="muted">
          계획은 예정일, 실적은 작업 시작일 기준입니다. 기간 종료일 또는 집계
          시각까지 완료된 실적을 집계합니다. 계획과 실적은 동일 작업끼리 짝지은
          비교가 아닙니다.
        </p>
        <ProcessFilterBar state={state} showSyntheticToggle={false} />
        <button onClick={() => setRetry((v) => v + 1)}>분석 새로고침</button>
      </section>
      <LoadState response={response} />
      {data && (
        <>
          <section className="panel">
            <div className="panel-title">
              <h2>공정별 비교</h2>
              <label className="field">
                비교 정렬
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as typeof sort)}
                >
                  <option value="difference">공수 차이 큰 순</option>
                  <option value="rework">재작업률 높은 순</option>
                  <option value="lead">평균 작업시간 긴 순</option>
                  <option value="code">공정명 순</option>
                </select>
              </label>
            </div>
            <p className="muted">
              차이 = 실적 − 계획 · 미수집은 0으로 계산하지 않습니다. 막대 길이는
              각 공정 내 계획·실적 비율이며, 공정 간 절대 규모 비교는 수치를
              확인하세요.
            </p>
            {ranked.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>공정</th>
                      <th>계획 / 실적 공수</th>
                      <th>차이</th>
                      <th>재작업률</th>
                      <th>평균 작업시간</th>
                      <th>원본 확인</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ranked.map((row) => (
                      <tr key={row.code}>
                        <th>{row.code}</th>
                        <td>
                          <strong>
                            {numberLabel(row.planned, " h")} /{" "}
                            {numberLabel(row.actual, " h")}
                          </strong>
                          <ComparisonBar row={row} />
                        </td>
                        <td
                          className={
                            row.difference != null && row.difference > 0
                              ? "analysis-positive"
                              : ""
                          }
                        >
                          {row.difference != null && row.difference > 0
                            ? "+"
                            : ""}
                          {numberLabel(row.difference, " h")}
                        </td>
                        <td>{numberLabel(row.rework, "%")}</td>
                        <td>{numberLabel(row.lead, " h")}</td>
                        <td>
                          <ProcessLinks row={row} filters={state.filters} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="precheck-empty">
                <h3>분석할 계획과 실적이 없습니다</h3>
                <p>프로젝트·기간을 확인하거나 샘플 분석을 열어보세요.</p>
              </div>
            )}
            <p className="muted">
              공수는 기록된 투입 시간, 평균 작업시간은 시작~종료 경과시간입니다.
              변경 이력은 기록 시각 기준이므로 전체 기간으로 연결합니다.
            </p>
          </section>
          <details className="panel">
            <summary>집계 근거 펼치기 · 원본 계획과 실적</summary>

            <div className="panel-title">
              <h2>집계 근거</h2>
            </div>
            <p>
              집계 시각{" "}
              <time dateTime={data.as_of}>
                {localDateTime.format(new Date(data.as_of))}
              </time>
              {state.filters.include_synthetic &&
                ` · 가상 근거 ${data.synthetic_count}건 포함`}
            </p>
            <p>
              전체 근거 {data.evidence_total.toLocaleString("ko-KR")}건 중 이
              페이지 {data.evidence.length}건
            </p>
            {data.evidence.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">계획 / 실적</th>
                      <th scope="col">프로젝트 ID</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.evidence.map((item) => (
                      <tr key={`${item.kind}:${item.id}`}>
                        <td>
                          <Link to={item.href}>{item.label}</Link>
                        </td>
                        <td>{item.project_id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty">
                {data.evidence_total
                  ? "이 페이지에 표시할 근거가 없습니다."
                  : "집계할 계획과 실적이 없습니다."}
              </p>
            )}
            {data.evidence_total > 0 && (
              <ListPagination
                state={state}
                page={
                  {
                    items: data.evidence,
                    total: data.evidence_total,
                    page: data.filters.page,
                    page_size: data.filters.page_size,
                  } satisfies Page<Evidence>
                }
              />
            )}
          </details>
        </>
      )}
    </div>
  );
}
