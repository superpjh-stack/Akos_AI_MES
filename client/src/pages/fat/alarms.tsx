import { useState } from "react";
import { Activity, ArrowRight } from "lucide-react";
import type { Page } from "../../workspace/types";
import { ProductionDialog } from "../dashboard/production-detail";
import { LoadState, useProcessData } from "../process/shared";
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
import { severity, EventEditor, Upload } from "./event-editor";
import { AlarmDetail, type Alarm } from "./alarm-detail";
type AlarmPage = Page<Alarm> & {
  summary?: { total: number; critical: number; missing_clearance: number };
  by_code?: { label: string; count: number }[];
  by_equipment?: { label: string; count: number }[];
};
export function FatAlarms({ writable }: WriteProps) {
  const state = useFatFilters(),
    mutation = useMutation();
  const [retry, setRetry] = useState(0);
  const [editor, setEditor] = useState<string | null>(null);
  const [selected, setSelected] = useState<{
    id: number;
    context: string;
  } | null>(null);
  const context = state.params.toString(),
    project = state.query.project_id ?? 0;
  const response = useProcessData<AlarmPage>(
    "/fat/alarms",
    {
      ...state.query,
      code: state.params.get("code"),
      equipment_code: state.params.get("equipment_code"),
      severity: state.params.get("severity"),
      clearance: state.params.get("clearance"),
      record_id: state.params.get("record_id"),
    },
    mutation.refresh + retry,
  );
  const data = response?.data;
  const detail =
    selected?.context === context
      ? data?.items.find((row) => row.id === selected.id)
      : undefined;
  return (
    <div className="purchase-workbench alarm-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">PLC / ALARM LOG REVIEW</span>
          <h2>알람의 흐름을 읽고, 확인할 설비를 찾으세요.</h2>
          <p>수동 기록 및 CSV 적재 자료 · PLC 실시간 연결 없음</p>
        </div>
        <Activity size={44} aria-hidden="true" />
      </header>
      <div className="alarm-summary">
        <article>
          <span>조회 범위 전체 알람</span>
          <strong>
            {data?.summary?.total ?? data?.total ?? "—"}
            <small> 건</small>
          </strong>
        </article>
        <button
          aria-pressed={state.params.get("severity") === "critical"}
          onClick={() =>
            state.set(
              "severity",
              state.params.get("severity") === "critical" ? "" : "critical",
            )
          }
        >
          <span>심각 알람</span>
          <strong>
            {data?.summary?.critical ?? "—"}
            <small> 건</small>
          </strong>
          <small>눌러서 심각도 필터 전환</small>
        </button>
        <button
          aria-pressed={state.params.get("clearance") === "missing"}
          onClick={() =>
            state.set(
              "clearance",
              state.params.get("clearance") === "missing" ? "" : "missing",
            )
          }
        >
          <span>해제 기록 없음</span>
          <strong>
            {data?.summary?.missing_clearance ?? "—"}
            <small> 건</small>
          </strong>
          <small>현재 설비 상태를 의미하지 않습니다</small>
        </button>
      </div>
      <section className="material-search">
        <div className="purchase-section-heading">
          <h2>분석할 로그 찾기</h2>
          <p>
            발생 시각 기준으로 조회합니다. 요약·순위는 현재 검색 조건 전체
            기준이며 필터 선택 시 함께 바뀝니다.
          </p>
        </div>
        <Filters state={state} showSyntheticToggle={false}>
          <Search state={state} name="equipment_code" label="설비 코드" />
          <Search state={state} name="code" label="알람 코드" />
          <label className="field">
            심각도
            <select
              value={state.params.get("severity") || ""}
              onChange={(e) => state.set("severity", e.target.value)}
            >
              <option value="">전체</option>
              {Object.entries(severity).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            해제 기록
            <select
              value={state.params.get("clearance") || ""}
              onChange={(e) => state.set("clearance", e.target.value)}
            >
              <option value="">전체</option>
              <option value="missing">해제 기록 없음</option>
              <option value="cleared">해제 기록 있음</option>
            </select>
          </label>
        </Filters>
        {state.params.get("record_id") && (
          <button
            className="secondary"
            onClick={() => state.set("record_id", "")}
          >
            특정 알람 조회 해제
          </button>
        )}
      </section>
      {writable && (
        <section className="alarm-input">
          <div className="purchase-section-heading">
            <h2>로그 추가</h2>
            <p>
              {project
                ? `프로젝트 #${project}에 기록합니다.`
                : "등록·CSV 적재를 하려면 위에서 프로젝트를 선택하세요."}
            </p>
          </div>
          <button
            className="primary"
            disabled={!project || mutation.pending}
            onClick={() => setEditor(context)}
          >
            알람 기록 등록
          </button>
          <Upload
            key={`${project}-${state.query.include_synthetic}`}
            project={project}
            mutation={mutation}
          />
        </section>
      )}
      {editor !== context && mutation.feedback}
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRetry((n) => n + 1)}>
          알람 다시 불러오기
        </button>
      )}
      {data && (
        <>
          <section className="alarm-rankings" aria-label="반복 발생 분석">
            {[
              ["알람 코드별 발생 빈도", "code", data.by_code],
              ["설비별 발생 빈도", "equipment_code", data.by_equipment],
            ].map(([title, key, rows]) => (
              <div className="panel" key={String(key)}>
                <h2>{String(title)}</h2>
                <p>
                  조회 범위 전체 · 빈도는 원인이나 고장 심각도를 뜻하지
                  않습니다.
                </p>
                {Array.isArray(rows) && rows.length ? (
                  <ol>
                    {rows.map((row) => (
                      <li key={row.label}>
                        <button
                          onClick={() => state.set(String(key), row.label)}
                        >
                          <span>{row.label}</span>
                          <strong>
                            {row.count}건 <ArrowRight size={14} />
                          </strong>
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p>집계된 항목이 없습니다.</p>
                )}
              </div>
            ))}
          </section>
          <section className="alarm-log-list">
            <div className="material-results-heading">
              <h2>알람 타임라인</h2>
              <span>
                전체 {data.total}건 · 현재 페이지 {data.items.length}건 · 최신
                발생순
              </span>
            </div>
            {!data.items.length ? (
              <div className="purchase-empty">
                <h3>조회된 알람 이벤트가 없습니다.</h3>
                <p>
                  프로젝트·기간·설비 코드를 확인하세요. 로그 미수집과 알람
                  미발생은 다릅니다.
                </p>
                <button className="secondary" onClick={state.reset}>
                  조회 조건 초기화
                </button>
              </div>
            ) : (
              <div className="alarm-cards">
                {data.items.map((row) => (
                  <article key={row.id}>
                    <header>
                      <span className={`alarm-severity ${row.severity}`}>
                        {severity[row.severity]}
                      </span>
                      <strong>{row.code}</strong>
                      <span>
                        {projectLabel(row)} ·{" "}
                        {row.source === "csv" ? "CSV" : "수동"}
                      </span>
                    </header>
                    <h3>{row.equipment_code}</h3>
                    <p className="alarm-card-message">
                      {row.message || "메시지 없음"}
                    </p>
                    <dl>
                      <div>
                        <dt>발생 (서울)</dt>
                        <dd>{stamp(row.occurred_at)}</dd>
                      </div>
                      <div>
                        <dt>해제 (서울)</dt>
                        <dd>
                          {row.cleared_at
                            ? stamp(row.cleared_at)
                            : "해제 기록 없음"}
                        </dd>
                      </div>
                      <div>
                        <dt>기록된 지속시간</dt>
                        <dd>
                          {row.duration_seconds == null
                            ? "미확정"
                            : `${row.duration_seconds}초`}
                        </dd>
                      </div>
                    </dl>
                    <footer>
                      <span>이벤트 {row.event_key}</span>
                      <button
                        className="secondary"
                        aria-label={`${row.event_key} 알람 상세`}
                        onClick={() => setSelected({ id: row.id, context })}
                      >
                        상세·연관 기록
                      </button>
                    </footer>
                  </article>
                ))}
              </div>
            )}
            <Pager page={data} state={state} />
          </section>
        </>
      )}
      {detail && (
        <AlarmDetail
          row={detail}
          synthetic={state.query.include_synthetic}
          close={() => setSelected(null)}
        />
      )}
      {writable && project > 0 && editor === context && (
        <ProductionDialog
          title="알람 기록 등록"
          editing={mutation.pending}
          close={() => setEditor(null)}
        >
          <EventEditor
            key={`${project}-${state.query.include_synthetic}`}
            observation={false}
            project={project}
            synthetic={state.query.include_synthetic}
            mutation={mutation}
            initiallyOpen
            onSaved={() => setEditor(null)}
            onClose={() => setEditor(null)}
          />
          {mutation.feedback}
        </ProductionDialog>
      )}
    </div>
  );
}
