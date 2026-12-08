import { useState } from "react";
import { Gauge } from "lucide-react";
import { QualityGuide } from "./kpi/quality-guide";
import { ProductivityGuide } from "./kpi/productivity-guide";
import { filterParams } from "../workspace/api";
import { Link, useSearchParams } from "react-router-dom";
import {
  DataChart,
  MetricCards,
  WorkspaceFilters,
  WorkspacePagination,
} from "../components/workspace";
import { useWorkspaceFilters } from "../workspace/api";
import { LoadState, localDateTime, useProcessData } from "./process/shared";
import { ReferenceInput } from "./process/reference";
import type { Comparison, Domain, Report } from "./kpi/types";
export { KpiSettings } from "./kpi/settings";

const percent = (v: number | null) =>
  v == null ? "—" : v.toLocaleString("ko-KR", { maximumFractionDigits: 2 });

function ComparisonTable({
  items,
  daily = false,
}: {
  items: Comparison[];
  daily?: boolean;
}) {
  return (
    <div className="table-wrap">
      <table>
        <caption>
          {daily ? "일별 실적과 당시 목표" : "조회 기간 목표 비교"}
        </caption>
        <thead>
          <tr>
            {daily && <th>실적일</th>}
            <th>지표</th>
            <th>실적</th>
            <th>목표</th>
            <th>개선 방향</th>
            <th>적용 범위 · 기간 (개정)</th>
            <th>달성률</th>
            <th>판정</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.definition_id + "-" + r.day}>
              {daily && <td>{r.day}</td>}
              <th>
                {r.name} ({r.unit})
              </th>
              <td>{r.actual ?? "—"}</td>
              <td>{r.target ?? "—"}</td>
              <td>{r.direction === "higher" ? "상향" : "하향"}</td>
              <td>
                {r.revision == null
                  ? "—"
                  : `${r.project_id ?? "공통"} · ${r.process_code ?? "공통"} / ${r.valid_from} ~ ${r.valid_to ?? "계속"} (개정 ${r.revision})`}
                {r.target_is_synthetic && " · 가상 목표"}
              </td>
              <td>
                {r.achievement == null
                  ? "산출 불가"
                  : percent(r.achievement) + " %"}
              </td>
              <td>
                {r.status === "met"
                  ? "달성"
                  : r.status === "unmet"
                    ? "미달"
                    : r.reason}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function KpiReport({ domain }: { domain: Domain }) {
  const state = useWorkspaceFilters();
  const [params, setParams] = useSearchParams();
  const quality = domain === "quality";
  const field = quality ? "item_code" : "process_code";
  const kind = params.get("evidence_kind") === "claims" ? "claims" : "fat";
  const filters = {
    ...state.value,
    [field]: params.get(field),
    ...(quality ? { evidence_kind: kind } : {}),
  };
  const [refresh, setRefresh] = useState(0);
  const [trendView, setTrendView] = useState("chart");
  const response = useProcessData<Report>("/kpi/" + domain, filters, refresh);
  const data = response?.data;
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }
  return (
    <div className="purchase-workbench productivity-workbench">
      <h1>{quality ? "품질 KPI 조회" : "생산성 KPI 조회"}</h1>
      {quality && <QualityGuide data={data} />}
      {!quality && (
        <>
          <header className="purchase-hero">
            <div>
              <span className="purchase-eyebrow">PRODUCTIVITY KPI</span>
              <h2>실적의 변화를 보고, 목표와의 차이를 확인하세요.</h2>
              <p>
                생산량·공수·작업 리드타임을 확인하고, 목표와 원자료를 함께
                검토합니다.
              </p>
              <small>
                단위가 다른 생산량은 합산하지 않습니다. 실적 미수집과 0을
                구분합니다.
              </small>
            </div>
            <Gauge size={46} aria-hidden="true" />
          </header>
          <div className="alarm-summary">
            <article>
              <span>산출 근거 실적</span>
              <strong>
                {data?.rows.total ?? "—"}
                <small> 건</small>
              </strong>
              <small>선택한 조회 범위 전체</small>
            </article>
            <article>
              <span>기간 비교 목표 미달</span>
              <strong>
                {data
                  ? data.comparisons.filter((r) => r.status === "unmet").length
                  : "—"}
                <small> 지표</small>
              </strong>
              <small>일별 목표 미달 건수와 별개</small>
            </article>
            <article>
              <span>일별 비교 확인 필요</span>
              <strong>
                {data
                  ? data.target_trend.filter((r) => r.status !== "met").length
                  : "—"}
                <small> 건</small>
              </strong>
              <small>미달·잠정·비교 불가 포함 · 날짜×지표 기준</small>
            </article>
          </div>
          <div className="purchase-section-heading">
            <h2>프로젝트·실적 조회 범위</h2>
            <p>
              완료 실적을 기준으로 집계합니다. 지표별 산식과 일별 목표의 적용
              기간을 함께 확인하세요.
            </p>
          </div>
        </>
      )}
      <WorkspaceFilters
        {...state}
        showSyntheticToggle={false}
        onChange={(next) =>
          state.onChange(
            filters.include_synthetic && !next.include_synthetic
              ? { ...next, project_id: null }
              : next,
          )
        }
        onReset={() => setParams({})}
        projectControl={
          <ReferenceInput
            path="/equipment/references/projects"
            label="프로젝트"
            value={String(filters.project_id ?? "")}
            optional
            disabled={false}
            query={{ include_synthetic: filters.include_synthetic }}
            onChange={(r) => change("project_id", String(r?.id ?? ""))}
          />
        }
      />
      <label className="field">
        {quality ? "품질 항목 코드" : "공정 코드"}
        <input
          type="search"
          value={params.get(field) ?? ""}
          onChange={(e) => change(field, e.target.value)}
        />
      </label>
      {
        <div className="training-section-heading">
          <p className="muted">
            {filters.include_synthetic
              ? "샘플·가상 근거 포함"
              : "실제 자료 기준"}{" "}
            ·{" "}
            <Link
              to={
                filters.include_synthetic
                  ? `/kpi/${domain}?include_synthetic=false`
                  : `/kpi/${domain}?include_synthetic=true`
              }
            >
              {filters.include_synthetic
                ? "실제 자료만 보기"
                : "샘플 포함 조회"}
            </Link>
          </p>
          <button
            className="secondary"
            onClick={() => setRefresh((n) => n + 1)}
          >
            KPI 새로고침
          </button>
        </div>
      }
      <LoadState response={response} />
      {data && (
        <>
          <p>
            집계 시각 (서울) {localDateTime.format(new Date(data.as_of))}
            {filters.include_synthetic &&
              " · 가상 근거 포함 " + data.synthetic_count + "건"}
          </p>
          <MetricCards
            metrics={data.metrics.map((m) => ({
              ...m,
              key: m.key + "/" + m.unit,
            }))}
          />
          <ProductivityGuide key={domain} data={data} quality={quality} />
          {data.comparisons.length ? (
            <ComparisonTable items={data.comparisons} />
          ) : (
            <p>비교할 지표 목표 미설정</p>
          )}
          {quality && (
            <p>
              FAT 일별 추이는 최초 시험일별로 집계하며 최종 판정에는 조회 종료
              시점까지의 재시험을 반영합니다.
            </p>
          )}
          {
            <div className="training-section-heading">
              <div>
                <h2>{quality ? "일별 품질 추이" : "일별 실적 추이"}</h2>
                <p className="muted">
                  그래프에서 변화를 보고 수치표에서 정확한 값을 확인하세요.
                </p>
              </div>
              <div
                className="training-tabs"
                role="group"
                aria-label="추이 표시 방식"
              >
                <button
                  className="secondary"
                  aria-pressed={trendView === "chart"}
                  onClick={() => setTrendView("chart")}
                >
                  그래프
                </button>
                <button
                  className="secondary"
                  aria-pressed={trendView === "table"}
                  onClick={() => setTrendView("table")}
                >
                  수치표
                </button>
              </div>
            </div>
          }
          {data.trends.map((t) => (
            <section key={t.key + t.unit}>
              <h2>
                {data.metrics.find((m) => m.key === t.key)?.label} 일별 추이 (
                {t.unit})
              </h2>
              {trendView === "table" ? (
                <div className="table-wrap">
                  <table>
                    <caption>
                      {data.metrics.find((m) => m.key === t.key)?.label} 일별
                      수치 ({t.unit})
                    </caption>
                    <thead>
                      <tr>
                        <th>실적일</th>
                        <th>값 ({t.unit})</th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.points.map((p, i) => (
                        <tr key={`${p.label}-${i}`}>
                          <th>{p.label}</th>
                          <td>{p.value == null ? "미수집" : p.value}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!t.points.length && <p>조회된 일별 실적이 없습니다.</p>}
                </div>
              ) : (
                <DataChart
                  points={t.points}
                  unit={t.unit}
                  domainMax={t.unit === "%" ? 100 : 0}
                />
              )}
            </section>
          ))}
          {!quality && (
            <section className="panel">
              <h2>일별 목표 비교 읽는 방법</h2>
              <p>
                생산량·공수의 목표는 하루 단위로 비교합니다. 당일 실적은 마감 전
                잠정 값이며, 기간 중 목표가 바뀌면 해당 날짜의 개정 목표를
                적용합니다.
              </p>
            </section>
          )}
          {data.target_trend.length > 0 && (
            <ComparisonTable items={data.target_trend} daily />
          )}
          {quality && (
            <>
              <h2>최종 FAT 불합격 분포</h2>
              <p className="muted">
                항목을 선택하면 동일 프로젝트·기간에서 해당 품질 항목만
                조회합니다.
              </p>
              <div className="quality-failure-list">
                {[...(data.series.final_failures ?? [])]
                  .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
                  .map((point, i) => (
                    <button
                      className="secondary"
                      key={`${point.label}-${i}`}
                      onClick={() => change("item_code", point.label)}
                    >
                      <strong>{point.label}</strong>
                      <span>
                        {point.value == null ? "미수집" : `${point.value}건`}
                      </span>
                      <small>이 항목 분석 →</small>
                    </button>
                  ))}
              </div>
              {!data.series.final_failures?.length && (
                <p>
                  집계된 최종 불합격 항목이 없습니다. 시험 표본이 있는지도 함께
                  확인하세요.
                </p>
              )}
              {params.get("item_code") && (
                <button
                  className="secondary"
                  onClick={() => change("item_code", "")}
                >
                  전체 품질 항목 보기
                </button>
              )}
            </>
          )}
          {!quality && (
            <section className="purchase-agent-next">
              <h2>목표 차이를 확인했다면 원자료를 검토하세요</h2>
              <p>
                공정실적에서 누락·계획 연결을 확인하고, 설비 관측 기록을 함께
                검토하세요. 시점별 상태 기록만으로는 설비가동률을 계산할 수
                없습니다.
              </p>
              <div className="actions">
                <Link
                  to={
                    "/process/results?" +
                    filterParams({
                      project_id: filters.project_id,
                      start: filters.start,
                      end: filters.end,
                      include_synthetic: filters.include_synthetic,
                      process_code: params.get("process_code"),
                    })
                  }
                >
                  공정실적 확인
                </Link>
                <Link
                  to={
                    "/process/monitoring?" +
                    filterParams({
                      project_id: filters.project_id,
                      start: filters.start,
                      end: filters.end,
                      include_synthetic: filters.include_synthetic,
                      process_code: params.get("process_code"),
                    })
                  }
                >
                  설비 관측 확인
                </Link>
              </div>
            </section>
          )}
          {quality && (
            <section className="purchase-agent-next">
              <h2>품질 근거를 확인하고 후속 시험을 준비하세요</h2>
              <p>
                아래 근거에서 최초·최종 판정을 확인하세요. 현재 최종 시험과
                사전점검 화면은 분석 기간 제한 없이 연결합니다.
              </p>
              <div className="actions">
                <Link
                  to={
                    "/fat/results?" +
                    filterParams({
                      project_id: filters.project_id,
                      include_synthetic: filters.include_synthetic,
                      item_code: params.get("item_code"),
                      latest_only: true,
                    })
                  }
                >
                  현재 최종 시험·재시험 확인
                </Link>
                <Link
                  to={
                    "/fat/prechecks?" +
                    filterParams({
                      project_id: filters.project_id,
                      include_synthetic: filters.include_synthetic,
                    })
                  }
                >
                  사전점검 확인
                </Link>
              </div>
              <p className="muted">
                출하 검사 합격률은 출하 판정 자료가 필요합니다. 고객 과거 클레임
                평균은 프로젝트에 입력한 과거 값으로, 조회 기간 중 새로 발생한
                클레임 건수가 아닙니다.
              </p>
            </section>
          )}
          <h2>산출 근거</h2>
          {quality && (
            <label className="field">
              근거 종류
              <select
                value={kind}
                onChange={(e) => change("evidence_kind", e.target.value)}
              >
                <option value="fat">FAT 시험 체인</option>
                <option value="claims">고객 과거 클레임 입력 프로젝트</option>
              </select>
            </label>
          )}
          {data.evidence.length ? (
            <ul>
              {data.evidence.map((e) => (
                <li key={e.kind + e.id}>
                  <Link to={e.href}>{e.label}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>이 페이지에는 조회된 근거가 없습니다.</p>
          )}
          <WorkspacePagination
            {...data.rows}
            onChange={(n) => change("page", String(n))}
          />
        </>
      )}
    </div>
  );
}
