import { useState } from "react";
import { Link } from "react-router-dom";
import type { Page } from "../../workspace/types";
import { Panel } from "../../components/common";
import { Filters, Pager, stamp, useFatFilters } from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import { Select } from "./shared";

type Truth = {
  id: number;
  project_code: string;
  is_synthetic: boolean;
  status: string;
  has_actual_cost: boolean;
  has_actual_days: boolean;
  has_confirmed_quote: boolean;
  cost_usable: boolean;
  days_usable: boolean;
  learnable: boolean;
};
type Review = Page<Truth> & {
  candidate_count: number;
  cost_missing: number;
  days_missing: number;
  paired_truth: number;
  learnable_count: number;
  as_of: string;
};
export function TrainingReview() {
  const state = useFatFilters();
  const [refresh, setRefresh] = useState(0);
  const status = state.params.get("status") ?? "";
  const readiness = state.params.get("readiness") ?? "";
  const response = useProcessData<Review>(
    "/data/training",
    { ...state.query, status, readiness },
    refresh,
  );
  const data = response?.data;
  return (
    <div className="training-review">
      <header className="training-section-heading">
        <div>
          <h2>학습 후보 프로젝트 검토</h2>
          <p className="muted">
            프로젝트를 완료하고, 확정 견적과 정산 실적을 연결하면 학습 후보가
            됩니다.
          </p>
        </div>
        <button className="secondary" onClick={() => setRefresh((v) => v + 1)}>
          준비 상태 새로고침
        </button>
      </header>
      <div className="alarm-summary">
        <article>
          <span>조회 범위의 학습 가능</span>
          <strong>
            {data?.learnable_count ?? "—"}
            <small> 건</small>
          </strong>
          <small>완료 · 확정 견적 · 0이 아닌 원가와 소요일수</small>
        </article>
        <article>
          <span>보완이 필요한 프로젝트</span>
          <strong>
            {data
              ? (data.candidate_count ?? data.total) - data.learnable_count
              : "—"}
            <small> 건</small>
          </strong>
          <small>아래 체크리스트에서 미충족 조건 확인</small>
        </article>
        <article>
          <span>정산 실적 미입력</span>
          <strong>
            {data?.cost_missing ?? "—"}
            <small> 원가 / </small>
            {data?.days_missing ?? "—"}
            <small> 소요일수</small>
          </strong>
          <small>항목별 건수이며 같은 프로젝트가 중복될 수 있습니다</small>
        </article>
      </div>
      <Panel title="검토할 프로젝트 범위">
        <p className="muted">
          기간은 프로젝트 등록일 기준입니다. 위 요약은 프로젝트·기간·완료 여부
          기준이며, 아래 준비 상태 선택과 별개입니다.
        </p>
        <Filters state={state} showSyntheticToggle={false}>
          <Select
            label="완료 여부"
            options={{ "": "전체", done: "완료", unfinished: "미완료" }}
            value={status}
            onChange={(v) => state.set("status", v)}
          />
        </Filters>
        <div className="training-tabs" role="group" aria-label="학습 준비 상태">
          {(
            [
              ["", "전체 후보"],
              ["needs_review", "보완 필요"],
              ["ready", "학습 가능"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              className="secondary"
              aria-pressed={readiness === value}
              onClick={() => state.set("readiness", value)}
            >
              {label}
            </button>
          ))}
        </div>
      </Panel>
      <LoadState response={response} />
      {data && (
        <>
          <p className="muted">
            조회 기준 (서울) {stamp(data.as_of)} ·{" "}
            {state.query.include_synthetic
              ? "가상 자료 포함"
              : "실제 자료 기준"}{" "}
            · 보완 필요 프로젝트부터 표시합니다.
          </p>
          <div className="training-candidates">
            {data.items.map((row) => {
              const checks = [
                {
                  label: "프로젝트 완료",
                  ok: row.status === "done",
                  reason: "프로젝트 완료 상태 확인",
                },
                {
                  label: "확정 견적",
                  ok: row.has_confirmed_quote,
                  reason: "확정 견적 확인",
                },
                {
                  label: "정산 원가",
                  ok: row.cost_usable,
                  reason: row.has_actual_cost
                    ? "정산 원가가 0입니다"
                    : "정산 원가 미입력",
                },
                {
                  label: "실제 소요일수",
                  ok: row.days_usable,
                  reason: row.has_actual_days
                    ? "실제 소요일수가 0입니다"
                    : "실제 소요일수 미입력",
                },
              ];
              return (
                <article className="training-candidate" key={row.id}>
                  <header>
                    <div>
                      <span className="muted">
                        {row.is_synthetic ? "가상 프로젝트" : "실제 프로젝트"}
                      </span>
                      <h3>
                        <Link to={`/projects/${row.id}`}>
                          {row.project_code}
                        </Link>
                      </h3>
                    </div>
                    <span
                      className={
                        row.learnable ? "training-ready" : "training-needs"
                      }
                    >
                      {row.learnable ? "학습 가능" : "보완 필요"}
                    </span>
                  </header>
                  <ul className="training-checklist">
                    {checks.map((check) => (
                      <li
                        key={check.label}
                        className={check.ok ? "ready" : "needs"}
                      >
                        <span aria-hidden="true">{check.ok ? "✓" : "!"}</span>
                        <div>
                          <strong>{check.label}</strong>
                          <small>{check.ok ? "조건 충족" : check.reason}</small>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <p>
                    {row.learnable
                      ? "학습 후보 조건을 충족했습니다. 전체 학습 자료와 평가 조건을 확인한 뒤 재학습하세요."
                      : "실제 근거에 맞게 보완하세요. 학습을 위해 임의의 실적을 입력하지 않습니다."}
                  </p>
                  <div className="actions">
                    <Link to={`/projects/${row.id}`}>프로젝트·정산 확인 →</Link>
                    {!row.has_confirmed_quote && (
                      <Link
                        to={`/estimating/quotes?project_id=${row.id}${state.query.include_synthetic ? "&include_synthetic=true" : ""}`}
                      >
                        견적 확인 →
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          {!data.items.length && (
            <div className="panel">
              <h3>
                {data.total
                  ? "현재 페이지에 프로젝트가 없습니다"
                  : readiness === "needs_review"
                    ? "현재 조건에서 보완할 프로젝트가 없습니다"
                    : "조건에 맞는 학습 후보가 없습니다"}
              </h3>
              <p>조회 범위와 준비 상태를 확인하세요.</p>
              <div className="actions">
                {data.total > 0 && (
                  <button
                    className="secondary"
                    onClick={() => state.set("page", "1")}
                  >
                    첫 페이지로
                  </button>
                )}
                {readiness && (
                  <button
                    className="secondary"
                    onClick={() => state.set("readiness", "")}
                  >
                    전체 후보 보기
                  </button>
                )}
                <button className="secondary" onClick={state.reset}>
                  조회 조건 초기화
                </button>
              </div>
            </div>
          )}
          <Pager page={data} state={state} />
        </>
      )}
    </div>
  );
}
