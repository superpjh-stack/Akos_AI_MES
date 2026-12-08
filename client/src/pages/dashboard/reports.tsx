import { type ReactNode } from "react";
import { Link } from "react-router-dom";
import { filterParams } from "../../workspace/api";
import { DataChart } from "../../components/workspace";
import type { SeriesPoint } from "../../workspace/types";
import { Grid, projectLabel, sourceLink, stamp } from "../fat/shared";
import { states } from "../fat/event-editor";

import type {
  Equipment,
  Production,
  Project,
  Projects,
  Quality,
  WorkGroup,
} from "./types";

import { riskNames, statusNames } from "./types";
const fmt = (n: number | null | undefined, unit = "") =>
  n == null
    ? "미수집"
    : [n.toLocaleString("ko-KR", { maximumFractionDigits: 3 }), unit]
        .filter(Boolean)
        .join(" ");

function Chart({
  title,
  points,
  unit,
  domainMax,
}: {
  title: string;
  points: SeriesPoint[];
  unit: string;
  domainMax?: number;
}) {
  return (
    <section>
      <h3>{title}</h3>
      <DataChart points={points} unit={unit} domainMax={domainMax} />
    </section>
  );
}

export function ProductionView({ data }: { data: Production }) {
  return (
    <>
      <section className="panel">
        <h2>공정별 계획과 실적</h2>
        <p>
          계획은 납기일로 조회합니다. 실적은 기간 내 시작해 종료일과 집계
          시각까지 완료한 작업입니다. 진척률은 승인 계획량 대비 연결된 완료
          수량의 비율입니다.
        </p>
        <Grid
          rows={data.groups}
          empty="조회된 계획과 실적이 없습니다."
          columns={[
            [
              "프로젝트",
              (r) => (
                <Link to={`/projects/${r.project_id}`}>#{r.project_id}</Link>
              ),
            ],
            ["공정", (r) => r.process_code],
            ["단위", (r) => r.unit],
            ["승인 계획량", (r) => fmt(r.planned)],
            ["기간 실적량", (r) => fmt(r.completed)],
            ["계획 진척률", (r) => fmt(r.progress_percent, "%")],
            ["실적 공수", (r) => fmt(r.actual_hours, "h")],
            ["기한 경과 미완료", (r) => fmt(r.delayed_plans, "건")],
            ...(data.filters.include_synthetic
              ? [
                  [
                    "가상 근거 포함 행",
                    (r: WorkGroup) => r.synthetic_count,
                  ] as [string, (r: WorkGroup) => ReactNode],
                ]
              : []),
          ]}
        />
        <Chart
          title="공정별 실적 공수"
          points={data.series.actual_hours}
          unit="h"
        />
      </section>
      <section className="panel">
        <h2>계획·작업 근거</h2>
        <Grid
          rows={data.rows.items}
          empty="이 페이지에 표시할 근거가 없습니다."
          columns={[
            ["기준일", (r) => r.day],
            ["프로젝트", projectLabel],
            [
              "원자료",
              (r) => (
                <Link
                  to={
                    data.evidence.find(
                      (e) =>
                        e.id === r.id &&
                        e.kind ===
                          (r.kind === "plan" ? "work_plan" : "process_result"),
                    )!.href
                  }
                >
                  {r.kind === "plan"
                    ? "승인 계획"
                    : r.kind === "prior_result"
                      ? "기간 전 연결 실적"
                      : "작업 실적"}{" "}
                  #{r.id}
                </Link>
              ),
            ],
            ["수량", (r) => fmt(r.planned ?? r.completed, r.unit)],
            ["실적 공수", (r) => fmt(r.actual_hours, "h")],
            [
              "기한 경과",
              (r) =>
                r.delayed == null ? "—" : r.delayed ? "미완료" : "해당 없음",
            ],
          ]}
        />
      </section>
    </>
  );
}

export function QualityView({ data }: { data: Quality }) {
  return (
    <>
      <section className="panel">
        <h2>최초 시험일별 합격 추이</h2>
        <p>
          기간 내 시작된 시험 체인을 한 건으로 셉니다. 최종 판정에는
          종료일까지의 재시험을 반영합니다.
        </p>
        <div className="form-grid">
          <Chart
            title="초회 합격률"
            points={data.series.first_pass_rate}
            domainMax={100}
            unit="%"
          />
          <Chart
            title="최종 합격률"
            points={data.series.final_pass_rate}
            domainMax={100}
            unit="%"
          />
        </div>
        <Chart
          title="최종 FAIL 항목 분포"
          points={data.series.final_failures}
          unit="건"
        />
      </section>
      <section className="panel">
        <h2>시험 체인 근거</h2>
        <Grid
          rows={data.rows.items}
          empty="이 페이지에 표시할 시험 체인이 없습니다."
          columns={[
            ["프로젝트", projectLabel],
            ["시험 항목", (r) => r.item_code],
            [
              "초회 시험",
              (r) => (
                <Link to={sourceLink(r.root_id, r.project_id, r.is_synthetic)}>
                  {r.first_day} · {r.first_result}
                </Link>
              ),
            ],
            ["재시험", (r) => fmt(r.retests, "회")],
            [
              "기준일 최종 시험",
              (r) => (
                <Link to={sourceLink(r.id, r.project_id, r.is_synthetic)}>
                  {r.tested_on} · {r.final_result}
                </Link>
              ),
            ],
          ]}
        />
      </section>
    </>
  );
}

export function EquipmentView({
  data,
  pager,
}: {
  data: Equipment;
  pager: ReactNode;
}) {
  return (
    <>
      <section className="panel">
        <h2>설비 현재 상태</h2>
        <p>
          조회 범위의 마지막 관측을 기준으로 합니다. 공정을 선택하면 해당 공정의
          기록으로 집계합니다. 관측 후 {data.stale_minutes}분이 지나면
          미확인입니다. 날짜 필터는 아래 관측 타임라인에 적용됩니다. 현재 상태를
          선택하면 해당 설비들의 관측 이력을 표시합니다.
        </p>
        {data.filters.include_synthetic && (
          <p>
            현재 상태에 가상 근거가 포함된 설비 {data.synthetic_equipment}대
          </p>
        )}
        <div className="workspace-metrics">
          {data.equipment.items.map((r) => (
            <article key={r.equipment_code} className="workspace-metric">
              <h3>
                {r.equipment_code}
                {r.is_synthetic && " · 가상"}
              </h3>
              <strong>{states[r.current_state]}</strong>
              <small>
                {r.project_id == null
                  ? r.project_count > 1
                    ? `프로젝트 ${r.project_count}곳에서 확인`
                    : "공통 설비 기준정보"
                  : `${r.observed_at ? "최근 관측 프로젝트" : "프로젝트"} #${r.project_id}`}
              </small>
              <small>
                {r.observed_at
                  ? `수동 관측 · ${stamp(r.observed_at)}`
                  : "관측 이력 없음"}
              </small>
              {r.stale && (
                <small>
                  {data.stale_minutes}분 초과 · 마지막 관측{" "}
                  {r.state && states[r.state]}
                </small>
              )}
            </article>
          ))}
        </div>
        {!data.equipment.total && (
          <p className="empty">조회 범위에 등록된 설비가 없습니다.</p>
        )}
        {pager}
      </section>
      <section className="panel">
        <h2>기간별 관측 타임라인</h2>
        <Grid
          rows={data.rows.items}
          empty="이 페이지에 표시할 관측이 없습니다."
          columns={[
            ["관측 시각 (서울)", (r) => stamp(r.observed_at)],
            [
              "설비",
              (r) => (
                <Link to={data.evidence.find((e) => e.id === r.id)!.href}>
                  {r.equipment_code} · #{r.id}
                </Link>
              ),
            ],
            ["프로젝트", projectLabel],
            ["관측 당시 상태", (r) => states[r.state]],
            ["측정 공수", (r) => fmt(r.work_hours, "h")],
            [
              "출처",
              (r) =>
                (r.source === "manual" ? "수동" : r.source) +
                " · " +
                r.recorded_by,
            ],
          ]}
        />
      </section>
    </>
  );
}

export function ProjectsView({ data }: { data: Projects }) {
  function reportLink(domain: string, r: Project) {
    return (
      "/dashboard/" +
      domain +
      "?" +
      filterParams({
        start: data.filters.start,
        end: data.filters.end,
        include_synthetic: data.filters.include_synthetic,
        page_size: data.filters.page_size,
        project_id: r.id,
        page: 1,
      }).toString()
    );
  }
  const costs: [string, (r: Project) => ReactNode][] = data.rows.items.some(
    (r) => "budget_cost" in r,
  )
    ? [
        ["예산 원가", (r) => fmt(r.budget_cost, "원")],
        ["실제 원가", (r) => fmt(r.actual_cost, "원")],
      ]
    : [];
  return (
    <>
      <section className="panel">
        <h2>프로젝트별 납기·진척·품질</h2>
        <p>
          프로젝트별로 조회 기간의 승인 계획과 최초 시험을 집계합니다. 요청
          납기는 수주일과 요청 일수를 기준으로 하며 납품일은 정산 기록을
          사용합니다. 요청 납기가 가까운 순서로 표시하며 미등록 납기는 마지막에
          표시합니다. 납기 위험도는 실제 납품일 또는 조회 기준일(종료일과 서울
          오늘 중 이른 날)이 요청 납기를 넘으면 납기 초과입니다. 요청 납기가
          없거나 완료 상태에서 기준일까지의 납품일을 확인할 수 없으면
          미확인입니다.
        </p>
        <Grid
          rows={data.rows.items}
          empty="이 페이지에 표시할 프로젝트가 없습니다."
          columns={[
            [
              "프로젝트",
              (r) => (
                <>
                  <Link to={`/projects/${r.id}`}>{r.project_code}</Link>
                  <br />
                  {r.name}
                  {r.is_synthetic && " · 가상 근거 포함"}
                </>
              ),
            ],
            ["고객", (r) => r.customer],
            ["납기 위험도", (r) => riskNames[r.risk]],
            ["상태", (r) => statusNames[r.status] ?? r.status],
            ["요청 납기", (r) => r.due_on ?? "미수집"],
            ["납품일", (r) => r.delivered_date ?? "미수집"],
            [
              "공정 진척률",
              (r) =>
                r.progress.length ? (
                  <Link to={reportLink("production", r)}>
                    {r.progress.map((g) => (
                      <div key={g.process_code + "/" + g.unit}>
                        {g.process_code} ({g.unit}){" "}
                        {fmt(g.progress_percent, "%")}
                      </div>
                    ))}
                  </Link>
                ) : (
                  "미수집"
                ),
            ],
            [
              "최종 합격률",
              (r) =>
                r.chains ? (
                  <Link to={reportLink("quality", r)}>
                    {fmt(r.final_pass_rate, "%")}
                  </Link>
                ) : (
                  "미수집"
                ),
            ],
            ["시험 체인", (r) => fmt(r.chains, "건")],
            ...costs,
            [
              "관련 자료",
              (r) => <Link to={`/projects/${r.id}?tab=documents`}>자료실</Link>,
            ],
          ]}
        />
        {costs.length > 0 && (
          <p>
            예산은 현재 등록 금액, 실제 원가는 기준일까지 납품한 정산
            금액입니다.
          </p>
        )}
        <Chart
          title="프로젝트 상태 분포"
          points={(data.series.project_status ?? []).map((p) => ({
            ...p,
            label: statusNames[p.label] ?? p.label,
          }))}
          unit="건"
        />
      </section>
    </>
  );
}
