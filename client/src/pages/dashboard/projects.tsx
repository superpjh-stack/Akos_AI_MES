import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { RefreshCw, Plus, ArrowRight } from "lucide-react";
import { DataChart, WorkspacePagination } from "../../components/workspace";
import { filterParams } from "../../workspace/api";
import { Filters, Search, stamp, useFatFilters } from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import { ProductionDialog } from "./production-detail";
import { riskNames, statusNames, type Project, type Projects } from "./types";
import type { Filters as Query } from "../../workspace/types";
type Workbench = Projects & {
  summary: { active: number; done: number; overdue: number; unknown: number };
  cutoff: string;
};
const number = (value: number | null | undefined, unit = "") =>
  value == null
    ? "미입력"
    : `${value.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}${unit}`;
function reportLink(domain: string, project: Project, query: Query) {
  return `/dashboard/${domain}?${filterParams({ ...query, ...(!query.start && !query.end ? { range: "all" } : {}), ...(domain === "quality" ? { result: "all" } : {}), page: 1, project_id: project.id, include_synthetic: query.include_synthetic || project.is_synthetic })}`;
}
export function ProjectWorkbench({
  canCreate = false,
}: {
  canCreate?: boolean;
}) {
  const state = useFatFilters();
  const [params, setParams] = useSearchParams();
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<{
    project: Project;
    context: string;
  } | null>(null);
  const response = useProcessData<Workbench>(
    "/analytics/projects/workbench",
    {
      ...state.query,
      customer: params.get("customer"),
      status: params.get("status"),
      risk: params.get("risk"),
    },
    refresh,
  );
  const data = response?.data;
  const project =
    selected?.context === params.toString() ? selected.project : null;
  function selectSummary(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("status");
    next.delete("risk");
    next.delete("page");
    if (key) next.set(key, value);
    setParams(next);
  }
  return (
    <div className="production-workbench project-workbench">
      <header className="production-heading">
        <div>
          <p className="production-eyebrow">PROJECTS · DELIVERY WORKSPACE</p>
          <h1>프로젝트현황분석</h1>
          <p>
            납기와 진행 상황을 확인하고, 필요한 생산·품질 업무로 이어가세요.
          </p>
        </div>
        <div className="actions">
          <button
            className="secondary"
            onClick={() => {
              setSelected(null);
              setRefresh((n) => n + 1);
            }}
          >
            <RefreshCw size={16} /> 새로고침
          </button>
          {canCreate && (
            <Link className="primary" to="/projects?create=true">
              <Plus size={16} /> 프로젝트 등록
            </Link>
          )}
        </div>
      </header>
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRefresh((n) => n + 1)}>
          다시 불러오기
        </button>
      )}
      {data && (
        <>
          <div className="production-report-meta">
            <span>집계 {stamp(data.as_of)}</span>
            <span>
              납기 판단 기준일 {data.cutoff} ·{" "}
              {state.query.include_synthetic
                ? "가상 데이터 포함"
                : "실제 데이터만"}
            </span>
          </div>
          <div className="production-summary" aria-label="프로젝트 요약">
            {(
              [
                ["active", "진행 중", "status", "active", ""],
                ["overdue", "납기 초과", "risk", "overdue", "danger"],
                ["unknown", "납기 미확인", "risk", "unknown", "warning"],
                ["done", "완료", "status", "done", ""],
              ] as const
            ).map(([key, label, filter, value, tone]) => (
              <button
                key={key}
                className={`production-summary-card ${tone}`}
                onClick={() => selectSummary(filter, value)}
              >
                <span>{label}</span>
                <strong>{data.summary[key]}건</strong>
                <small>
                  {key === "overdue"
                    ? "지연 납품한 완료 프로젝트 포함"
                    : key === "unknown"
                      ? "요청 납기 또는 완료 프로젝트 납품일 미입력"
                      : "현재 등록된 프로젝트 상태"}
                </small>
                <ArrowRight size={17} />
              </button>
            ))}
          </div>
          <p className="production-muted">
            요약은 선택한 고객·프로젝트 범위 전체입니다. 상태·납기 필터는 아래
            목록에 적용합니다.
          </p>
        </>
      )}
      <section className="production-filter-panel">
        <h2>프로젝트·고객 및 실적 조회 기간</h2>
        <Filters state={state} domain="equipment">
          <Search state={state} name="customer" label="고객명" />
          {[
            ["status", "프로젝트 상태", statusNames],
            ["risk", "납기 위험도", riskNames],
          ].map(([key, label, options]) => (
            <label className="field" key={String(key)}>
              <span>{String(label)}</span>
              <select
                value={params.get(String(key)) || ""}
                onChange={(e) => state.set(String(key), e.target.value)}
              >
                <option value="">전체</option>
                {Object.entries(options).map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </Filters>
        <p className="production-muted">
          기간은 승인 계획과 최초 검사 집계에 적용됩니다. 프로젝트 상태·예산은
          현재 등록값이며, 납기 판정은 조회 기준일과 기준일까지의 납품일을
          사용합니다.
        </p>
      </section>
      {data && (
        <>
          <section className="panel">
            <div className="panel-title">
              <div>
                <h2>우선 확인할 프로젝트</h2>
                <p className="production-muted">
                  납기 초과 → 미확인 → 기한 내 순서로 확인하세요.
                </p>
              </div>
              <button
                className="secondary"
                onClick={() => selectSummary("", "")}
              >
                전체 상태 보기
              </button>
            </div>
            <div className="project-card-grid">
              {data.rows.items.map((row) => (
                <article key={row.id} className={`project-card ${row.risk}`}>
                  <div className="panel-title">
                    <span
                      className={`production-status ${row.risk === "overdue" ? "overdue" : row.risk === "unknown" ? "due" : "complete"}`}
                    >
                      {riskNames[row.risk]}
                    </span>
                    <span>{statusNames[row.status] || row.status}</span>
                  </div>
                  <h3>
                    <button
                      className="project-title"
                      onClick={() =>
                        setSelected({
                          project: row,
                          context: params.toString(),
                        })
                      }
                    >
                      {row.name} <ArrowRight size={18} />
                    </button>
                  </h3>
                  <p>
                    {row.project_code} · {row.customer || "고객 미입력"}
                    {row.is_synthetic ? " · 가상 근거 포함" : ""}
                  </p>
                  <dl className="production-facts">
                    <div>
                      <dt>요청 납기</dt>
                      <dd>{row.due_on || "미입력"}</dd>
                    </div>
                    <div>
                      <dt>납품일</dt>
                      <dd>{row.delivered_date || "미입력"}</dd>
                    </div>
                  </dl>
                  <Progress project={row} />
                  <p>
                    최종 합격률{" "}
                    <strong>
                      {row.chains
                        ? number(row.final_pass_rate, "%")
                        : "검사 없음"}
                    </strong>{" "}
                    · 최초 검사 {row.chains || 0}건
                  </p>
                  <div className="project-links">
                    <Link to={reportLink("production", row, state.query)}>
                      생산현황
                    </Link>
                    <Link to={reportLink("quality", row, state.query)}>
                      품질현황
                    </Link>
                    <Link to={`/projects/${row.id}?tab=documents`}>자료실</Link>
                    <button
                      className="secondary"
                      onClick={() =>
                        setSelected({
                          project: row,
                          context: params.toString(),
                        })
                      }
                    >
                      상세 보기
                    </button>
                  </div>
                </article>
              ))}
            </div>
            {!data.rows.total && (
              <div className="production-empty">
                <h3>조건에 맞는 프로젝트가 없습니다</h3>
                <p>고객·상태·납기 조건을 조정하거나 프로젝트를 등록하세요.</p>
                <Link to="/projects">프로젝트 목록</Link>
              </div>
            )}
            <WorkspacePagination
              {...data.rows}
              onChange={(page) =>
                state.controls.onChange({ ...state.query, page })
              }
            />
          </section>
          <section className="panel">
            <h2>조회 목록의 상태 분포</h2>
            <DataChart
              points={(data.series.project_status || []).map((p) => ({
                ...p,
                label: statusNames[p.label] || p.label,
              }))}
              unit="건"
            />
          </section>
        </>
      )}
      {project && (
        <ProductionDialog
          title={`${project.name} · 프로젝트 상세`}
          close={() => setSelected(null)}
        >
          <p>
            {project.project_code} · {project.customer}
          </p>
          <p>
            {statusNames[project.status]} · {riskNames[project.risk]} · 기준일{" "}
            {data?.cutoff}
          </p>
          <dl className="production-facts">
            <div>
              <dt>요청 납기</dt>
              <dd>{project.due_on || "미입력"}</dd>
            </div>
            <div>
              <dt>납품일</dt>
              <dd>{project.delivered_date || "미입력"}</dd>
            </div>
          </dl>
          <h3>공정별 진척</h3>
          <Progress project={project} />
          <h3>품질</h3>
          <p>
            최초 검사 {project.chains}건 · 최종 합격률{" "}
            {project.chains
              ? number(project.final_pass_rate, "%")
              : "검사 없음"}
          </p>
          {("budget_cost" in project || "actual_cost" in project) && (
            <>
              <h3>원가</h3>
              <dl className="production-facts">
                <div>
                  <dt>예산 원가</dt>
                  <dd>{number(project.budget_cost, "원")}</dd>
                </div>
                <div>
                  <dt>실제 원가</dt>
                  <dd>{number(project.actual_cost, "원")}</dd>
                </div>
              </dl>
              <p className="production-muted">
                예산은 현재 등록 금액, 실제 원가는 기준일까지 납품한 정산
                금액입니다.
              </p>
            </>
          )}
          <div className="project-links">
            <Link className="primary" to={`/projects/${project.id}`}>
              프로젝트 업무 열기
            </Link>
            <Link to={reportLink("production", project, state.query)}>
              생산현황
            </Link>
            <Link to={reportLink("quality", project, state.query)}>
              검사 이력 확인
            </Link>
            <Link to={`/projects/${project.id}?tab=documents`}>자료실</Link>
          </div>
        </ProductionDialog>
      )}
    </div>
  );
}
function Progress({ project }: { project: Project }) {
  return (
    <div className="project-progress">
      {project.progress.length ? (
        project.progress.map((group) => (
          <div key={`${group.process_code}/${group.unit}`}>
            <div>
              <strong>
                {group.process_code} · {group.unit}
              </strong>
              <span>{number(group.progress_percent, "%")}</span>
            </div>
            {group.progress_percent != null && (
              <progress
                aria-label={`${group.process_code} ${group.unit} 진척률`}
                max={100}
                value={Math.min(100, Math.max(0, group.progress_percent))}
              />
            )}
            <small>
              승인 계획 {number(group.planned, group.unit)} · 기간 실적{" "}
              {number(group.completed, group.unit)} · 지연 계획{" "}
              {group.delayed_plans}건
            </small>
          </div>
        ))
      ) : (
        <p className="production-muted">조회 기간에 계획·실적이 없습니다.</p>
      )}
    </div>
  );
}
