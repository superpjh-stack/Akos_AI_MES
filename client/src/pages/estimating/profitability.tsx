import { useState } from "react";
import { Link } from "react-router-dom";
import { RefreshCw, ArrowRight } from "lucide-react";
import { money, type Row } from "../../api";
import { Badge, ErrorBox, Loading, useData } from "../../components/common";
import { WorkspacePagination } from "../../components/workspace";
import { positive, ProjectPicker, useEstimatingQuery } from "./selection";
import { measured, percent } from "./format";
import {
  ProfitDetail,
  Structure,
  missingReasons,
} from "./profitability-detail";
const num = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
export function Profitability() {
  const { params, update } = useEstimatingQuery();
  const project = positive(params.get("project_id")),
    group = params.get("group") || "industry",
    industry = params.get("industry") || "",
    start = params.get("start") || "",
    end = params.get("end") || "",
    synthetic = params.get("include_synthetic") === "true";
  const tab = params.get("analysis") || "risk",
    focus = params.get("focus") || "all",
    page = positive(params.get("analysis_page")) || 1;
  const query = new URLSearchParams();
  if (project) query.set("project_id", String(project));
  if (industry) query.set("industry", industry);
  if (start) query.set("start", start);
  if (end) query.set("end", end);
  if (synthetic) query.set("include_synthetic", "true");
  const data = useData<Row>(
    `/analytics/profitability?${query}${query.size ? "&" : ""}group=${encodeURIComponent(group)}`,
  );
  const risk = useData<Row[]>(`/analytics/risky-quotes?${query}`);
  const actual = useData<Row[]>(
    `/analytics/prediction-vs-actual?${query}${query.size ? "&" : ""}include_unmatched=true`,
  );
  const codes = useData<Row>("/codes");
  const [selected, setSelected] = useState<{
    row: Row;
    context: string;
  } | null>(null);
  const riskRows = Array.isArray(risk.data) ? risk.data : [],
    actualRows = Array.isArray(actual.data) ? actual.data : [];
  const below = actualRows.filter(
    (row) =>
      num(row.actual_margin) &&
      num(row.target_margin) &&
      row.actual_margin < row.target_margin,
  );
  const over = actualRows.filter(
    (row) =>
      num(row.actual_cost) &&
      num(row.cost_pred) &&
      row.actual_cost > row.cost_pred,
  );
  const missing = actualRows.filter((row) => missingReasons(row).length);
  const actualReady =
      !actual.busy && !actual.error && Array.isArray(actual.data),
    riskReady = !risk.busy && !risk.error && Array.isArray(risk.data);
  const filtered =
    tab === "risk"
      ? [...riskRows].sort(
          (a, b) => (a.risk === "위험" ? 0 : 1) - (b.risk === "위험" ? 0 : 1),
        )
      : [
          ...(focus === "below"
            ? below
            : focus === "over"
              ? over
              : focus === "missing"
                ? missing
                : actualRows),
        ].sort(
          (a, b) =>
            (a.actual_margin ?? Infinity) - (b.actual_margin ?? Infinity),
        );
  const visible = filtered.slice((page - 1) * 12, page * 12);
  function choose(analysis: string, nextFocus = "all") {
    update({ analysis, focus: nextFocus, analysis_page: null });
    setSelected(null);
  }
  function filter(values: Record<string, string | null>) {
    update({ ...values, analysis_page: null });
    setSelected(null);
  }
  function reload() {
    data.reload();
    risk.reload();
    actual.reload();
    codes.reload();
    setSelected(null);
  }
  const current = selected?.context === params.toString() ? selected.row : null;
  const busy =
    tab === "risk" ? risk.busy : tab === "structure" ? data.busy : actual.busy;
  const error =
    tab === "risk"
      ? risk.error
      : tab === "structure"
        ? data.error
        : actual.error;
  return (
    <div className="production-workbench profitability-workbench">
      <header className="production-heading">
        <div>
          <p className="production-eyebrow">PROFITABILITY · REVIEW & LEARN</p>
          <h1>수익성리스크분석</h1>
          <p>
            먼저 확인할 견적을 찾고, 예상과 실제의 차이에서 다음 검토 항목을
            발견하세요.
          </p>
        </div>
        <button className="secondary" onClick={reload}>
          <RefreshCw size={16} /> 분석 새로고침
        </button>
      </header>
      <div className="production-summary" aria-label="분석 시작점">
        {[
          {
            label: "위험 견적",
            count: riskReady ? riskRows.length : null,
            hint: "현재 입력 기준의 주의·위험 견적",
            analysis: "risk",
            focus: "all",
            tone: "danger",
          },
          {
            label: "목표 마진 미달",
            count: actualReady ? below.length : null,
            hint: "정산 마진이 목표보다 낮은 프로젝트",
            analysis: "actual",
            focus: "below",
            tone: "warning",
          },
          {
            label: "원가 초과",
            count: actualReady ? over.length : null,
            hint: "정산 원가가 현재 예측 원가보다 큼",
            analysis: "actual",
            focus: "over",
            tone: "warning",
          },
          {
            label: "판단 자료 부족",
            count: actualReady ? missing.length : null,
            hint: "예측·정산·매출·요청 납기 확인 필요",
            analysis: "actual",
            focus: "missing",
            tone: "",
          },
        ].map((card) => (
          <button
            key={card.label}
            className={`production-summary-card ${card.tone}`}
            aria-pressed={tab === card.analysis && focus === card.focus}
            onClick={() => choose(card.analysis, card.focus)}
          >
            <span>{card.label}</span>
            <strong>
              {card.count == null
                ? (card.analysis === "risk" ? risk.error : actual.error)
                  ? "조회 실패"
                  : "확인 중"
                : `${card.count}건`}
            </strong>
            <small>{card.hint}</small>
            <ArrowRight size={17} />
          </button>
        ))}
      </div>
      <p className="production-muted">
        각 항목은 중복될 수 있습니다. 견적일 범위 내 프로젝트별 최신 견적을
        기준으로 분석합니다. 정산 값은 현재 등록된 자료입니다.
      </p>
      <ErrorBox
        message={risk.error || actual.error || data.error || codes.error}
      />
      {(risk.error || actual.error || data.error || codes.error) && (
        <button className="secondary" onClick={reload}>
          분석 자료 다시 불러오기
        </button>
      )}
      <section className="production-filter-panel">
        <h2>분석 범위</h2>
        <div className="filter-bar">
          <label className="field">
            <span>산업군</span>
            <select
              value={industry}
              onChange={(e) => filter({ industry: e.target.value })}
            >
              <option value="">전체</option>
              {industry && !(codes.data?.industry || []).includes(industry) && (
                <option>{industry}</option>
              )}
              {(codes.data?.industry || []).map((item: string) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>견적일 시작</span>
            <input
              type="date"
              value={start}
              onChange={(e) => filter({ start: e.target.value })}
            />
          </label>
          <label className="field">
            <span>견적일 종료</span>
            <input
              type="date"
              value={end}
              onChange={(e) => filter({ end: e.target.value })}
            />
          </label>
          <button
            className="secondary"
            onClick={() =>
              filter({
                start: null,
                end: null,
                industry: null,
                project_id: null,
                project_q: null,
                project_page: null,
              })
            }
          >
            범위 초기화
          </button>
        </div>
        <details open={!!project}>
          <summary>프로젝트 선택</summary>
          <ProjectPicker />
        </details>
      </section>
      <section className="panel">
        <nav className="production-tabs" aria-label="분석 관점">
          {[
            ["risk", "먼저 검토할 견적"],
            ["actual", "예상과 실제 비교"],
            ["structure", "수익 구조 살펴보기"],
          ].map(([key, label]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => choose(key)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="panel-title">
          <div>
            <h2>
              {tab === "risk"
                ? "지금 확인할 위험 견적"
                : tab === "structure"
                  ? "어떤 분야에서 마진을 확보하고 있나요?"
                  : "예상과 실제, 어디서 차이가 났나요?"}
            </h2>
            <p className="production-muted">
              {tab === "risk"
                ? "위험 등급부터 표시합니다. 오래된 예측과 미실행 견적은 판단 자료 부족에서 확인하세요."
                : tab === "structure"
                  ? "그룹별 평균은 유효한 예측이 있는 견적의 단순 평균입니다. 정산 마진과 구분해 보세요."
                  : "정산 마진이 낮은 순서입니다. 원가 차이는 정산 원가 − 예상 원가입니다."}
            </p>
          </div>
          {tab === "actual" && (
            <label className="field">
              <span>비교 대상</span>
              <select
                value={focus}
                onChange={(e) => choose("actual", e.target.value)}
              >
                <option value="all">전체 프로젝트</option>
                <option value="below">목표 마진 미달</option>
                <option value="over">원가 초과</option>
                <option value="missing">판단 자료 부족</option>
              </select>
            </label>
          )}
        </div>
        {busy ? (
          <Loading />
        ) : error ? (
          <p className="production-empty">
            분석 자료를 불러오지 못했습니다. 다시 불러오기를 눌러주세요.
          </p>
        ) : tab === "structure" ? (
          <>
            <label className="field">
              <span>집계 기준</span>
              <select
                value={group}
                onChange={(e) => filter({ group: e.target.value })}
              >
                <option value="industry">산업군</option>
                <option value="equipment_type">장비 유형</option>
              </select>
            </label>
            <Structure
              rows={data.data?.rows || []}
              target={data.data?.target_margin}
              group={group}
              chooseIndustry={(value) => {
                update({
                  industry: value,
                  analysis: "actual",
                  focus: "all",
                  analysis_page: null,
                });
              }}
            />
          </>
        ) : (
          <>
            {tab === "actual" && focus === "missing" && (
              <div className="profit-missing-breakdown">
                {[
                  "예측 미실행",
                  "예측 재검토",
                  "정산 원가 미입력",
                  "실제 소요일 미입력",
                  "매출·마진 기준 부족",
                  "요청 소요일 미입력",
                ].map((label) => (
                  <span key={label}>
                    {label}{" "}
                    <strong>
                      {
                        actualRows.filter((row) =>
                          missingReasons(row).includes(label),
                        ).length
                      }
                      건
                    </strong>
                  </span>
                ))}
              </div>
            )}
            <div className="profit-card-grid">
              {visible.map((row) => (
                <article className="profit-card" key={row.project_id}>
                  <div className="panel-title">
                    <h3>
                      <button
                        onClick={() =>
                          setSelected({
                            row:
                              tab === "risk" ? { ...row, kind: "risk" } : row,
                            context: params.toString(),
                          })
                        }
                      >
                        {row.name}
                      </button>
                    </h3>
                    {tab === "risk" ? (
                      <Badge value={row.risk} />
                    ) : (
                      <span>
                        {missingReasons(row).length
                          ? "확인할 자료 있음"
                          : "비교 가능"}
                      </span>
                    )}
                  </div>
                  <p>
                    {row.project_code}
                    {row.is_synthetic ? " · 가상 자료 포함" : ""}
                  </p>
                  {tab === "risk" ? (
                    <>
                      <dl className="production-facts">
                        <div>
                          <dt>예상 마진</dt>
                          <dd>{percent(row.margin)}</dd>
                        </div>
                        <div>
                          <dt>납기 초과 예상</dt>
                          <dd>
                            {measured(
                              row.delivery_over_days == null
                                ? null
                                : Math.max(0, row.delivery_over_days),
                              "일",
                            )}
                          </dd>
                        </div>
                      </dl>
                      <ul>
                        {(row.reasons || []).map(
                          (reason: string, index: number) => (
                            <li key={index}>{reason}</li>
                          ),
                        )}
                      </ul>
                    </>
                  ) : (
                    <>
                      <dl className="production-facts">
                        <div>
                          <dt>정산 마진 / 목표</dt>
                          <dd>
                            {percent(row.actual_margin)} /{" "}
                            {percent(row.target_margin)}
                          </dd>
                        </div>
                        <div>
                          <dt>정산 − 예상 원가</dt>
                          <dd>
                            {num(row.actual_cost) && num(row.cost_pred)
                              ? `${row.actual_cost - row.cost_pred > 0 ? "+" : ""}${money(row.actual_cost - row.cost_pred)}`
                              : "비교 자료 부족"}
                          </dd>
                        </div>
                      </dl>
                      <p>
                        예상 {money(row.cost_pred)} → 정산{" "}
                        {money(row.actual_cost)}
                      </p>
                      <p>
                        예측{" "}
                        {row.prediction_state === "current"
                          ? "현재 입력 기준"
                          : row.prediction_state === "missing"
                            ? "미실행"
                            : "재검토 필요"}
                      </p>
                    </>
                  )}
                  <div className="project-links">
                    <button
                      className="primary"
                      onClick={() =>
                        setSelected({
                          row: tab === "risk" ? { ...row, kind: "risk" } : row,
                          context: params.toString(),
                        })
                      }
                    >
                      {tab === "risk" ? "위험 근거 확인" : "차이 분석하기"}
                    </button>
                    <Link to={`/quotes/${row.quote_id}`}>견적 검토</Link>
                  </div>
                </article>
              ))}
            </div>
            {!filtered.length && (
              <div className="production-empty">
                <h3>
                  {tab === "risk"
                    ? "현재 예측에서 주의·위험 견적이 없습니다"
                    : "선택한 조건의 비교 대상이 없습니다"}
                </h3>
                <p>
                  {tab === "risk"
                    ? "예측 미실행·재검토 대상까지 확인하려면 판단 자료 부족을 선택하세요."
                    : "분석 범위를 넓히거나 예측·정산 자료를 확인하세요. 미입력은 0으로 계산하지 않습니다."}
                </p>
                <button
                  className="secondary"
                  onClick={() =>
                    choose("actual", tab === "risk" ? "missing" : "all")
                  }
                >
                  {tab === "risk"
                    ? "판단 자료 부족 확인"
                    : "전체 비교 대상 보기"}
                </button>
              </div>
            )}
            <WorkspacePagination
              total={filtered.length}
              page={page}
              page_size={12}
              onChange={(value) => update({ analysis_page: value })}
            />
          </>
        )}
      </section>
      {current && (
        <ProfitDetail row={current} close={() => setSelected(null)} />
      )}
    </div>
  );
}
