import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Activity, Clock, RefreshCw } from "lucide-react";
import { states, eventPath, EventEditor } from "./event-editor";
import type { Page } from "../../workspace/types";
import { filterParams } from "../../workspace/api";
import { LoadState, useProcessData } from "../process/shared";
import { ProductionDialog } from "../dashboard/production-detail";
import {
  Filters,
  Pager,
  Search,
  projectLabel,
  stamp,
  useFatFilters,
  useMutation,
  type WriteProps,
} from "./shared";

type Observation = {
  id: number;
  project_id: number;
  equipment_code: string;
  recorded_by: string;
  is_synthetic: boolean;
  observed_at: string;
  process_code: string | null;
  state: keyof typeof states;
  stale: boolean;
  stale_minutes: number;
  work_hours: number | null;
};
type ObservationPage = Page<Observation> & {
  stale_minutes: number;
  as_of?: string;
  summary?: {
    total: number;
    equipment: number;
    stopped: number;
    stale: number;
  };
};

export function EquipmentMonitoring({ writable }: WriteProps) {
  const state = useFatFilters(),
    mutation = useMutation();
  const [now, setNow] = useState(Date.now());
  const [retry, setRetry] = useState(0);
  const [editor, setEditor] = useState<{
    context: string;
    project: number;
    equipment: string;
    synthetic: boolean;
  } | null>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(id);
  }, []);
  const context = state.params.toString();
  const latest = state.params.get("view") !== "history";
  const latestOverall =
    latest &&
    !state.query.start &&
    !state.query.end &&
    !state.params.get("process_code") &&
    !state.params.get("record_id");
  const response = useProcessData<ObservationPage>(
    eventPath(true),
    {
      ...state.query,
      equipment_code: state.params.get("equipment_code"),
      process_code: state.params.get("process_code"),
      latest_only: latest,
      record_id: state.params.get("record_id"),
      observation_state: state.params.get("observation_state"),
      freshness: state.params.get("freshness"),
    },
    mutation.refresh + retry,
  );
  const page = response?.data;
  const editing = editor?.context === context ? editor : null;
  function register(row?: Observation) {
    setEditor({
      context,
      project: row?.project_id ?? state.query.project_id ?? 0,
      equipment:
        row?.equipment_code ?? state.params.get("equipment_code") ?? "",
      synthetic: row?.is_synthetic ?? state.query.include_synthetic,
    });
  }
  function toggle(key: string, value: string) {
    state.set(key, state.params.get(key) === value ? "" : value);
  }
  return (
    <div className="purchase-workbench monitoring-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">PROCESS MONITORING</span>
          <h2>설비의 마지막 기록을 보고, 확인할 곳을 찾으세요.</h2>
          <p>수동 관측 기록 기반 · 실시간 설비 연결 없음</p>
          <small>
            {latestOverall
              ? `설비의 마지막 관측 후 ${page?.stale_minutes ?? "설정된 기준"}분이 지나면 현재 상태를 미확인으로 표시합니다.`
              : "관측 당시의 상태와 관측 시각을 표시합니다."}
          </small>
        </div>
        <Activity size={46} aria-hidden="true" />
      </header>
      <div className="alarm-summary">
        <article>
          <span>관측된 설비</span>
          <strong>
            {page?.summary?.equipment ?? "—"}
            <small> 대</small>
          </strong>
          <small>프로젝트·설비 조합 기준</small>
        </article>
        <button
          aria-pressed={state.params.get("observation_state") === "stopped"}
          onClick={() => toggle("observation_state", "stopped")}
        >
          <span>정지 관측 기록</span>
          <strong>
            {page?.summary?.stopped ?? "—"}
            <small> 건</small>
          </strong>
          <small>관측 당시 정지 · 눌러서 조회</small>
        </button>
        <button
          aria-pressed={state.params.get("freshness") === "stale"}
          onClick={() => toggle("freshness", "stale")}
        >
          <span>장시간 미갱신 기록</span>
          <strong>
            {page?.summary?.stale ?? "—"}
            <small> 건</small>
          </strong>
          <small>기준시간 초과 · 눌러서 조회</small>
        </button>
      </div>
      <div className="monitoring-toolbar">
        <div>
          <strong>
            {latest ? "조회 범위 내 마지막 관측" : "관측 타임라인"}
          </strong>
          <p className="muted">
            요약은 상태·경과시간 필터 적용 전 전체 조회 범위입니다. 정지와
            미갱신 건수는 중복될 수 있습니다.
          </p>
          <small>
            집계 시각 · {page?.as_of ? stamp(page.as_of) : "조회 중"} · 시간이
            지난 뒤에는 다시 조회하세요.
          </small>
        </div>
        <div className="actions">
          <button onClick={() => setRetry((v) => v + 1)}>
            <RefreshCw size={15} /> 새로고침
          </button>
          {writable && (
            <button
              className="primary"
              disabled={!state.query.project_id}
              onClick={() => register()}
            >
              관측 기록 등록
            </button>
          )}
        </div>
      </div>
      {writable && !state.query.project_id && (
        <p className="muted">
          새 관측은 프로젝트를 선택하거나 설비 카드의 ‘새 관측 기록’을 눌러
          등록하세요.
        </p>
      )}
      <section className="panel">
        <h2>조회 범위와 설비 찾기</h2>
        <p className="muted">
          기간과 공정을 지정하면 그 범위 안에서 마지막 기록을 찾습니다. 현재
          상태 확인과 과거 이력 조회를 구분해 주세요.
        </p>
        <Filters state={state} domain="equipment" showSyntheticToggle={false}>
          <Search state={state} name="equipment_code" label="설비 코드" />
          <Search state={state} name="process_code" label="공정 코드" />
          <label className="field">
            관측 상태 필터
            <select
              value={state.params.get("observation_state") ?? ""}
              onChange={(e) => state.set("observation_state", e.target.value)}
            >
              <option value="">전체 상태</option>
              {Object.entries(states).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            관측 경과 필터
            <select
              value={state.params.get("freshness") ?? ""}
              onChange={(e) => state.set("freshness", e.target.value)}
            >
              <option value="">전체 기록</option>
              <option value="stale">기준시간 초과</option>
              <option value="recent">기준시간 이내</option>
            </select>
          </label>
        </Filters>
        {state.params.get("record_id") && (
          <button onClick={() => state.set("record_id", "")}>
            단일 관측 조건 해제
          </button>
        )}
      </section>
      <nav className="tabs" aria-label="관측 보기">
        <button
          aria-pressed={latest}
          onClick={() => state.set("view", "latest")}
        >
          조회 범위 내 마지막 관측
        </button>
        <button
          aria-pressed={!latest}
          onClick={() => state.set("view", "history")}
        >
          관측 타임라인
        </button>
      </nav>
      {!editing && mutation.feedback}
      {editing && (
        <ProductionDialog
          title="새 설비 관측 기록"
          close={() => setEditor(null)}
          editing={mutation.pending}
        >
          <p>
            대상 설비를 확인하고, 관측한 상태·시각과 작업시간을 기록하세요.
            작업시간이 없으면 비워 두세요.
          </p>
          <EventEditor
            key={`${editing.project}/${editing.equipment}`}
            observation
            initiallyOpen
            project={editing.project}
            synthetic={editing.synthetic}
            initialEquipment={editing.equipment}
            mutation={mutation}
            onSaved={() => setEditor(null)}
            onClose={() => setEditor(null)}
          />
          {mutation.feedback}
        </ProductionDialog>
      )}
      <section className="panel">
        <h2>{latest ? "설비별 마지막 관측" : "시간순 관측 기록"}</h2>
        <LoadState response={response} />
        {response?.error && (
          <button onClick={() => setRetry((v) => v + 1)}>
            관측 다시 불러오기
          </button>
        )}
        {page && !page.items.length && (
          <div className="precheck-empty">
            <Activity size={32} />
            <h3>조건에 맞는 설비 관측이 없습니다.</h3>
            <p>
              검색 조건을 조정하거나 현장 확인 후 관측을 등록하세요. 기록이
              없다고 설비가 정상인 것은 아닙니다.
            </p>
          </div>
        )}
        <div className={latest ? "monitoring-grid" : "monitoring-timeline"}>
          {page?.items.map((row) => {
            const age = Math.max(0, now - Date.parse(row.observed_at));
            const stale = row.stale || age > row.stale_minutes * 60000;
            const scope = {
              project_id: row.project_id,
              equipment_code: row.equipment_code,
              include_synthetic:
                row.is_synthetic || state.query.include_synthetic,
            };
            return (
              <article
                key={row.id}
                className={`monitoring-card ${stale ? "is-stale" : row.state}`}
              >
                <div className="panel-title">
                  <div>
                    <small>{projectLabel(row)}</small>
                    <h3>{row.equipment_code}</h3>
                  </div>
                  <span
                    className={`precheck-status ${!stale && row.state === "running" ? "done" : ""}`}
                  >
                    {stale && latestOverall
                      ? "현재 미확인"
                      : `관측 당시 ${states[row.state]}`}
                  </span>
                </div>
                <p>공정 · {row.process_code ?? "미기록"}</p>
                <div className="monitoring-time">
                  <Clock size={17} />
                  <strong>
                    {Math.floor(age / 60000)}분 경과
                    {stale && !latestOverall
                      ? ` · ${row.stale_minutes}분 초과`
                      : ""}
                  </strong>
                </div>
                <p>관측 시각 · {stamp(row.observed_at)}</p>
                <dl>
                  <div>
                    <dt>관측 당시 상태</dt>
                    <dd>{states[row.state]}</dd>
                  </div>
                  <div>
                    <dt>기록 작업시간</dt>
                    <dd>
                      {row.work_hours == null
                        ? "미수집"
                        : `${row.work_hours} h`}
                    </dd>
                  </div>
                </dl>
                {stale && (
                  <p className="monitoring-note">
                    기록이 오래되었습니다. 현장 확인 후 새 관측을 남겨 주세요.
                  </p>
                )}
                <small>
                  수동 기록 · {row.recorded_by} · 관측 #{row.id}
                </small>
                <footer>
                  <Link
                    to={`/process/monitoring?${filterParams({ ...scope, view: "history", start: state.query.start, end: state.query.end })}`}
                  >
                    설비 관측 이력
                  </Link>
                  <Link to={`/fat/alarms?${filterParams(scope)}`}>
                    알람 기록
                  </Link>
                  <Link
                    to={`/process/results?${filterParams({ ...scope, tab: "results" })}`}
                  >
                    작업 실적
                  </Link>
                  {writable && (
                    <button onClick={() => register(row)}>새 관측 기록</button>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
        {page && <Pager page={page} state={state} />}
        <p className="muted">
          알람·작업 실적은 해당 설비의 전체 기간으로 연결됩니다. 관측 기록만으로
          고장 원인이나 가동률을 판단하지 않습니다.
        </p>
      </section>
    </div>
  );
}

export { FatAlarms } from "./alarms";
