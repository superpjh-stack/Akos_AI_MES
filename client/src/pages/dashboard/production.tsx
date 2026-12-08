import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, CalendarDays, Plus, RefreshCw } from "lucide-react";
import { day } from "../../api";
import {
  WorkspaceFilters,
  WorkspacePagination,
} from "../../components/workspace";
import { useWorkspaceFilters } from "../../workspace/api";
import { ReferenceInput } from "../process/reference";
import { LoadState, localDateTime, useProcessData } from "../process/shared";
import { ProcessEditor } from "../process/editor";
import {
  ActivityList,
  ProductionDialog,
  TaskDetail,
} from "./production-detail";
import { quantity, statusNames, type Workbench } from "./production-types";

export function ProductionWorkbench({
  canCreate = false,
}: {
  canCreate?: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const { value: base } = useWorkspaceFilters();
  const defaultRange =
    !params.has("start") && !params.has("end") && !params.has("range");
  const filters = {
    ...base,
    ...(defaultRange ? { start: day(), end: day() } : {}),
    process_code: params.get("process_code") || null,
    task_status: params.get("task_status") || "open",
    task_id: params.get("task_id") ? Number(params.get("task_id")) : null,
    result_page: Math.max(1, Number(params.get("result_page")) || 1),
  };
  const [refresh, setRefresh] = useState(0),
    [create, setCreate] = useState<"plans" | "results" | null>(null);
  const [editing, setEditing] = useState(false),
    [notice, setNotice] = useState("");
  const listRef = useRef<HTMLElement>(null);
  const response = useProcessData<Workbench>(
    "/analytics/production/workbench",
    filters,
    refresh,
  );
  const data = response?.data,
    activity = params.get("view") === "activity";
  useEffect(() => {
    if (defaultRange) {
      const next = new URLSearchParams(params);
      next.set("start", day());
      next.set("end", day());
      setParams(next, { replace: true });
    }
  }, [defaultRange, params, setParams]);
  function change(
    values: Record<string, string | number | boolean | null | undefined>,
    reset = true,
  ) {
    const next = new URLSearchParams(params);
    if (defaultRange) {
      next.set("start", day());
      next.set("end", day());
    }
    Object.entries(values).forEach(([k, v]) =>
      v == null || v === "" ? next.delete(k) : next.set(k, String(v)),
    );
    if (reset) {
      next.delete("page");
      next.delete("result_page");
      next.delete("task_id");
      setEditing(false);
    }
    setParams(next);
  }
  function preset(kind: "today" | "week" | "all") {
    const today = day(),
      date = new Date(today + "T12:00:00Z");
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    change({
      start:
        kind === "all"
          ? null
          : kind === "today"
            ? today
            : date.toISOString().slice(0, 10),
      end: kind === "all" ? null : today,
      range: kind,
    });
  }
  function saved() {
    setCreate(null);
    setEditing(false);
    setNotice("실적을 저장했습니다. 최신 진행 상황을 다시 조회했습니다.");
    setRefresh((x) => x + 1);
  }
  function show(view: string, status = "open") {
    change({ view, task_status: status });
    listRef.current?.focus();
  }
  const tabs = [
    ["open", "전체 미완료"],
    ["overdue", "기한 경과"],
    ["due", "기준일 마감"],
    ["all", "완료 포함"],
  ] as const;
  return (
    <div className="production-workbench">
      <header className="production-heading">
        <div>
          <p className="production-eyebrow">PRODUCTION · DAILY WORKSPACE</p>
          <h1>생산현황분석</h1>
          <p>먼저 확인할 작업부터, 실적 입력과 진행 확인까지.</p>
        </div>
        <div className="actions">
          <button
            className="secondary"
            onClick={() => setRefresh((x) => x + 1)}
          >
            <RefreshCw size={16} /> 새로고침
          </button>
          {canCreate && (
            <button
              className="primary"
              onClick={() => {
                setNotice("");
                setCreate("results");
              }}
            >
              <Plus size={16} /> 실적 입력
            </button>
          )}
        </div>
      </header>
      {notice && (
        <p role="status" className="production-notice">
          {notice}
        </p>
      )}
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRefresh((x) => x + 1)}>
          다시 불러오기
        </button>
      )}
      {data && (
        <>
          <div className="production-report-meta">
            <span>집계 {localDateTime.format(new Date(data.as_of))}</span>
            <span>
              작업 판단 기준일 {data.cutoff} ·{" "}
              {filters.include_synthetic ? "가상 데이터 포함" : "실제 데이터만"}
            </span>
          </div>
          <div className="production-summary" aria-label="생산 요약">
            {[
              {
                label: "기한 경과 미완료",
                value: data.summary.overdue,
                unit: "건",
                hint: "시작일 이전의 지연 작업도 포함",
                status: "overdue",
                tone: "danger",
              },
              {
                label: "기준일 마감 미완료",
                value: data.summary.due,
                unit: "건",
                hint: `${data.cutoff} 예정 작업`,
                status: "due",
                tone: "warning",
              },
              {
                label: "기간 내 완료 실적",
                value: data.summary.recorded_results,
                unit: "건",
                hint: "수량 합계가 아닌 실적 기록 수",
                view: "activity",
                tone: "normal",
              },
              {
                label: "기간 내 기록 공수",
                value: data.summary.actual_hours,
                unit: "h",
                hint: "실적이 없으면 미입력",
                view: "activity",
                tone: "normal",
              },
            ].map((card) => (
              <button
                key={card.label}
                className={`production-summary-card ${card.tone}`}
                onClick={() => show(card.view || "tasks", card.status)}
              >
                <span>{card.label}</span>
                <strong>{quantity(card.value, card.unit)}</strong>
                <small>{card.hint}</small>
                <ArrowRight size={17} />
              </button>
            ))}
          </div>
        </>
      )}
      <section className="production-filter-panel" aria-label="생산 조회 범위">
        <div className="production-period">
          <span>
            <CalendarDays size={16} /> 실적 조회 기간
          </span>
          {(
            [
              ["today", "오늘"],
              ["week", "이번 주"],
              ["all", "전체 기간"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              className="secondary"
              type="button"
              onClick={() => preset(key)}
            >
              {label}
            </button>
          ))}
          <span className="production-muted">서울 기준</span>
        </div>
        <details
          className="production-advanced"
          open={Boolean(
            filters.project_id ||
            filters.process_code ||
            params.get("range") === "custom",
          )}
        >
          <summary>
            프로젝트·공정·기간 설정{" "}
            <span>
              {filters.start || "처음"} ~ {filters.end || "현재"}
              {filters.process_code ? ` · ${filters.process_code}` : ""}
              {filters.project_id ? " · 프로젝트 선택 적용" : ""}
              {filters.include_synthetic ? " · 가상 포함" : ""}
            </span>
          </summary>
          <WorkspaceFilters
            value={filters}
            onChange={(next) =>
              change({
                ...next,
                range: "custom",
                ...(filters.include_synthetic && !next.include_synthetic
                  ? { project_id: null }
                  : {}),
              })
            }
            onReset={() => setParams({ start: day(), end: day() })}
            projectControl={
              <ReferenceInput
                path="/equipment/references/projects"
                label="프로젝트"
                optional
                disabled={false}
                query={{ include_synthetic: filters.include_synthetic }}
                value={String(filters.project_id || "")}
                onChange={(choice) => change({ project_id: choice?.id })}
              />
            }
          />
          <label className="field production-process">
            <span>공정</span>
            <select
              value={filters.process_code || ""}
              onChange={(e) => change({ process_code: e.target.value })}
            >
              <option value="">전체 공정</option>
              {filters.process_code &&
                !data?.process_choices.includes(filters.process_code) && (
                  <option>{filters.process_code}</option>
                )}
              {data?.process_choices.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </label>
        </details>
      </section>
      {data && (
        <>
          {!data.summary.registered_plans &&
            !data.summary.registered_results && (
              <section className="production-onboarding">
                <div>
                  <h2>생산 현황을 확인할 첫 기록을 등록하세요</h2>
                  <p>
                    승인된 계획과 연결 실적이 있어야 남은 수량과 진척률을 확인할
                    수 있습니다. 선택한 프로젝트·공정에 아직 기록이 없습니다.
                  </p>
                </div>
                {canCreate ? (
                  <button
                    className="primary"
                    onClick={() => setCreate("plans")}
                  >
                    첫 계획 등록
                  </button>
                ) : (
                  <p>생산관리 담당자에게 계획·실적 등록을 요청하세요.</p>
                )}
              </section>
            )}
          <div className="production-columns">
            <section
              className="panel production-task-panel"
              tabIndex={-1}
              ref={listRef}
              aria-label="우선 처리 작업"
            >
              <div className="panel-title">
                <div>
                  <h2>{activity ? "기간 내 완료 실적" : "먼저 확인할 작업"}</h2>
                  <p className="production-muted">
                    {activity
                      ? "기간 내 시작하고 기준 시각까지 완료한 실적입니다."
                      : `조회 시작일과 무관하게 ${data.cutoff}까지의 완료량을 반영합니다. 지연 작업이 먼저 표시됩니다.`}
                  </p>
                </div>
                {canCreate && (
                  <button
                    className="secondary"
                    onClick={() => setCreate("plans")}
                  >
                    계획 등록
                  </button>
                )}
              </div>
              <div className="production-tabs" aria-label="작업 보기">
                {tabs.map(([key, label]) => (
                  <button
                    key={key}
                    aria-pressed={!activity && filters.task_status === key}
                    onClick={() => show("tasks", key)}
                  >
                    {label}
                  </button>
                ))}
                <button
                  aria-pressed={activity}
                  onClick={() => show("activity")}
                >
                  완료 실적
                </button>
              </div>
              {activity ? (
                <>
                  <ActivityList
                    rows={data.activity.items}
                    synthetic={filters.include_synthetic}
                  />
                  {!data.activity.total && (
                    <div className="production-empty">
                      <h3>이 기간에 완료한 실적이 없습니다</h3>
                      <p>
                        기간을 넓혀 확인하거나 작업을 마친 뒤 실적을 입력하세요.
                      </p>
                      {canCreate && (
                        <button
                          className="secondary"
                          onClick={() => setCreate("results")}
                        >
                          실적 입력하기
                        </button>
                      )}
                    </div>
                  )}
                  <WorkspacePagination
                    {...data.activity}
                    onChange={(n) => change({ result_page: n }, false)}
                  />
                </>
              ) : (
                <>
                  <div className="production-task-list">
                    {data.tasks.items.map((task) => (
                      <button
                        key={task.id}
                        className="production-task"
                        onClick={() => change({ task_id: task.id }, false)}
                      >
                        <span className={`production-status ${task.status}`}>
                          {statusNames[task.status]}
                          {task.status === "overdue"
                            ? ` ${task.late_days}일`
                            : ""}
                        </span>
                        <span className="production-task-name">
                          <strong>{task.project_name}</strong>
                          <small>
                            {task.project_code} · {task.process_code}
                            {task.is_synthetic ? " · 가상 포함" : ""}
                          </small>
                        </span>
                        <span>
                          <strong>
                            남은 {quantity(task.remaining, task.unit)}
                          </strong>
                          <small>
                            계획 {quantity(task.planned_quantity, task.unit)} ·
                            완료 {quantity(task.completed, task.unit)}
                          </small>
                        </span>
                        <span>
                          <strong>{task.due_on}</strong>
                          <small>{task.operator || "담당 미지정"}</small>
                        </span>
                        <ArrowRight size={18} />
                      </button>
                    ))}
                  </div>
                  {!data.tasks.total && (
                    <div className="production-empty">
                      <h3>
                        {filters.task_status === "overdue"
                          ? "기한이 지난 미완료 작업이 없습니다"
                          : "해당 조건의 작업이 없습니다"}
                      </h3>
                      <p>
                        작업 범위를 변경하거나 완료된 기록을 확인할 수 있습니다.
                        승인 전 계획은 이 목록에 표시되지 않습니다.
                      </p>
                      <Link
                        to={`/process/results?tab=plans${filters.project_id ? `&project_id=${filters.project_id}` : ""}&include_synthetic=${filters.include_synthetic}`}
                      >
                        계획·승인 상태 확인
                      </Link>
                      <br />
                      <button
                        className="secondary"
                        onClick={() => show("tasks", "all")}
                      >
                        완료 포함해서 보기
                      </button>
                    </div>
                  )}
                  <WorkspacePagination
                    {...data.tasks}
                    onChange={(n) => change({ page: n }, false)}
                  />
                </>
              )}
            </section>
            <section className="panel production-progress-panel">
              <h2>공정별 진행 상황</h2>
              <p className="production-muted">
                계획은 예정일, 기간 실적은 시작일 기준입니다. 진척률은 선택
                기간의 계획에 연결된 전체 완료량을 반영합니다.
              </p>
              {data.groups.map((g) => (
                <article
                  key={`${g.project_id}-${g.process_code}-${g.unit}`}
                  className="production-progress-item"
                >
                  <div>
                    <Link to={`/projects/${g.project_id}`}>
                      {g.project_name}
                    </Link>
                    <span>
                      {g.process_code} · {g.unit}
                    </span>
                  </div>
                  <strong>
                    {g.progress_percent == null
                      ? "계획 미등록"
                      : quantity(g.progress_percent, "%")}
                  </strong>
                  {g.progress_percent != null && (
                    <progress
                      max={100}
                      value={Math.min(100, Math.max(0, g.progress_percent))}
                      aria-label={`${g.project_name} ${g.process_code} ${g.unit} 계획 진척률`}
                    />
                  )}
                  <small>
                    승인 계획 {quantity(g.planned, g.unit)} · 기간 실적{" "}
                    {quantity(g.completed, g.unit)} ·{" "}
                    {quantity(g.actual_hours, "h")}
                    {g.synthetic_count > 0 ? " · 가상 근거 포함" : ""}
                  </small>
                  {g.delayed_plans > 0 && (
                    <button
                      className="production-text-action"
                      onClick={() =>
                        change({
                          project_id: g.project_id,
                          process_code: g.process_code,
                          view: "tasks",
                          task_status: "overdue",
                        })
                      }
                    >
                      기한 경과 {g.delayed_plans}건 확인 →
                    </button>
                  )}
                </article>
              ))}
              {!data.groups.length && (
                <div className="production-empty">
                  <p>이 기간에 예정된 승인 계획 또는 완료 실적이 없습니다.</p>
                  <button className="secondary" onClick={() => preset("all")}>
                    전체 기간 확인
                  </button>
                </div>
              )}
            </section>
          </div>
          {filters.task_id && data.selected_task && (
            <TaskDetail
              task={data.selected_task}
              rows={data.linked_activity}
              total={data.linked_total}
              cutoff={data.cutoff}
              synthetic={filters.include_synthetic}
              canCreate={canCreate}
              editing={editing}
              setEditing={setEditing}
              saved={saved}
              close={() => {
                setEditing(false);
                change({ task_id: null }, false);
              }}
            />
          )}
          {filters.task_id && !data.selected_task && (
            <p role="status">
              선택한 작업을 현재 조회 범위에서 찾을 수 없습니다.{" "}
              <button onClick={() => change({ task_id: null }, false)}>
                선택 해제
              </button>
            </p>
          )}
        </>
      )}
      {create && (
        <ProductionDialog
          title={create === "plans" ? "공정 계획 등록" : "작업 실적 입력"}
          editing
          close={() => setCreate(null)}
        >
          <ProcessEditor
            embedded
            kind={create}
            row={null}
            projectId={filters.project_id}
            synthetic={filters.include_synthetic}
            initialValues={{ process_code: filters.process_code || "" }}
            dismiss={() => setCreate(null)}
            saved={() => {
              const wasPlan = create === "plans";
              saved();
              if (wasPlan)
                setNotice(
                  "계획을 저장했습니다. 승인된 계획은 작업 현황에 반영됩니다.",
                );
            }}
          />
        </ProductionDialog>
      )}
    </div>
  );
}
