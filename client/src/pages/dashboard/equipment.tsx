import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { RefreshCw, Plus, ArrowRight } from "lucide-react";
import { WorkspacePagination } from "../../components/workspace";
import { Filters, Search, Grid, stamp, useFatFilters } from "../fat/shared";
import { states } from "../fat/event-editor";
import { LoadState, useProcessData } from "../process/shared";
import { EquipmentDetail, ObservationDialog } from "./equipment-detail";
import type { Equipment } from "./types";
export type Device = Equipment["equipment"]["items"][number] & {
  equipment_name: string;
  project_name: string | null;
  source: string | null;
};
export type Workbench = Omit<Equipment, "equipment" | "rows"> & {
  summary: Record<keyof typeof states, number>;
  equipment: Omit<Equipment["equipment"], "items"> & { items: Device[] };
  rows: Omit<Equipment["rows"], "items"> & {
    items: (Equipment["rows"]["items"][number] & {
      project_name: string;
      process_code: string | null;
    })[];
  };
};
export const sourceName = (source: string | null) =>
  source === "manual"
    ? "수동 관측"
    : source === "csv"
      ? "CSV 기록"
      : source || "출처 미기록";
export function EquipmentWorkbench({
  canCreate = false,
}: {
  canCreate?: boolean;
}) {
  const state = useFatFilters();
  const [params, setParams] = useSearchParams();
  const [refresh, setRefresh] = useState(0);
  const [automatic, setAutomatic] = useState(true);
  const [selected, setSelected] = useState<{
    device: Device;
    context: string;
  } | null>(null);
  const [create, setCreate] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!automatic) return;
    const timer = window.setInterval(() => setRefresh((n) => n + 1), 30000);
    return () => window.clearInterval(timer);
  }, [automatic]);
  const query = {
    ...state.query,
    equipment_code: params.get("equipment_code"),
    process_code: params.get("process_code"),
    state: params.get("state"),
    equipment_page: Number(params.get("equipment_page")) || 1,
  };
  const response = useProcessData<Workbench>(
    "/analytics/equipment/workbench",
    query,
    refresh,
    true,
  );
  const data = response?.data;
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    next.delete("equipment_page");
    setParams(next);
  }
  const controls = {
    ...state,
    set: filter,
    controls: {
      ...state.controls,
      onChange: (next: typeof state.query = state.query) => {
        const p = new URLSearchParams(params);
        p.delete("equipment_page");
        for (const [key, value] of Object.entries(next)) {
          if (value == null || value === "") p.delete(key);
          else p.set(key, String(value));
        }
        setParams(p);
      },
    },
  };
  function saved() {
    setCreate(false);
    setSelected(null);
    setRefresh((n) => n + 1);
    setNotice(
      "관측을 저장했습니다. 최신 상태와 선택 기간의 이력을 다시 조회합니다.",
    );
  }
  return (
    <div className="production-workbench equipment-workbench">
      <header className="production-heading">
        <div>
          <p className="production-eyebrow">EQUIPMENT · MONITORING WORKSPACE</p>
          <h1>설비상태 모니터링</h1>
          <p>
            점검이 필요한 설비부터 확인하고, 현장에서 확인한 상태를 기록하세요.
          </p>
        </div>
        <div className="actions">
          <button
            className="secondary"
            onClick={() => setRefresh((n) => n + 1)}
          >
            <RefreshCw size={16} /> 새로고침
          </button>
          {canCreate && (
            <button className="primary" onClick={() => setCreate(true)}>
              <Plus size={16} /> 상태 기록
            </button>
          )}
        </div>
      </header>
      {notice && (
        <p role="status" className="production-notice">
          {notice}
        </p>
      )}
      <div className="production-report-meta">
        <span>
          {data ? `마지막 조회 ${stamp(data.as_of)}` : "상태 조회 중"}
        </span>
        <label>
          <input
            type="checkbox"
            checked={automatic}
            onChange={(e) => setAutomatic(e.target.checked)}
          />{" "}
          30초 자동 조회
        </label>
      </div>
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRefresh((n) => n + 1)}>
          다시 불러오기
        </button>
      )}
      {data && (
        <>
          <div className="production-summary" aria-label="설비 상태 요약">
            {(["stopped", "unknown", "running", "idle"] as const).map((key) => (
              <button
                key={key}
                className={`production-summary-card ${key === "stopped" ? "danger" : key === "unknown" ? "warning" : ""}`}
                aria-pressed={query.state === key}
                onClick={() => filter("state", query.state === key ? "" : key)}
              >
                <span>{states[key]}</span>
                <strong>{data.summary[key]}대</strong>
                <small>
                  {key === "unknown"
                    ? "관측 없음·오래된 기록·미확인 상태"
                    : "조회 범위의 최근 관측 기준"}
                </small>
                <ArrowRight size={17} />
              </button>
            ))}
          </div>
          <p className="production-muted">
            현재 상태는 최근 기록 기준입니다. 관측 후 {data.stale_minutes}분이
            지나면 미확인으로 표시합니다. 아래 날짜는 관측 이력에만 적용됩니다.
          </p>
        </>
      )}
      <section className="production-filter-panel" aria-label="설비 조회 범위">
        <h2>설비·프로젝트 및 이력 조회 기간</h2>
        <Filters state={controls} domain="equipment">
          <Search state={controls} name="equipment_code" label="설비 코드" />
          <Search state={controls} name="process_code" label="공정 코드" />
          <label className="field">
            <span>설비 현재 상태</span>
            <select
              value={query.state || ""}
              onChange={(e) => filter("state", e.target.value)}
            >
              <option value="">전체 상태</option>
              {Object.entries(states).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </Filters>
      </section>
      {data && (
        <>
          <section className="panel">
            <div className="panel-title">
              <div>
                <h2>먼저 확인할 설비</h2>
                <p className="production-muted">
                  정지 → 미확인 → 대기 → 가동 순서 · 설비를 선택하면 이력과 상태
                  기록을 확인할 수 있습니다.
                </p>
              </div>
              <button className="secondary" onClick={() => filter("state", "")}>
                전체 상태 보기
              </button>
            </div>
            <div className="equipment-card-grid">
              {data.equipment.items.map((device) => (
                <button
                  className={`equipment-card ${device.current_state}`}
                  key={device.equipment_code}
                  onClick={() =>
                    setSelected({ device, context: params.toString() })
                  }
                >
                  <div className="panel-title">
                    <strong>{device.equipment_name}</strong>
                    <span
                      className={`production-status ${device.current_state === "stopped" ? "overdue" : device.current_state === "running" ? "complete" : "due"}`}
                    >
                      {states[device.current_state]}
                    </span>
                  </div>
                  <small>
                    {device.equipment_code}
                    {device.is_synthetic ? " · 가상 포함" : ""}
                  </small>
                  <p>
                    {device.project_name ||
                      (device.project_count > 1
                        ? `${device.project_count}개 프로젝트에서 사용`
                        : "공통 설비 기준정보")}
                  </p>
                  <p>
                    {device.observed_at
                      ? `${sourceName(device.source)} · ${stamp(device.observed_at)}`
                      : "관측 이력 없음 · 첫 상태를 기록하세요"}
                  </p>
                  {device.stale && (
                    <p className="equipment-stale">
                      {data.stale_minutes}분 초과 · 마지막 관측{" "}
                      {device.state ? states[device.state] : "미확인"}
                    </p>
                  )}
                  <span className="equipment-open">
                    상세·이력 확인 <ArrowRight size={16} />
                  </span>
                </button>
              ))}
            </div>
            {!data.equipment.total && (
              <div className="production-empty">
                <h3>조건에 맞는 설비가 없습니다</h3>
                <p>
                  상태·공정·프로젝트 조건을 확인하세요. 등록된 설비가 없다면
                  설비 기준정보나 작업 계획에 설비를 먼저 등록하세요.
                </p>
                <Link to="/master/codes?group=equipment">
                  설비 기준정보 보기
                </Link>
              </div>
            )}
            <WorkspacePagination
              {...data.equipment}
              onChange={(page) => {
                const next = new URLSearchParams(params);
                next.set("equipment_page", String(page));
                setParams(next);
              }}
            />
          </section>
          <section className="panel">
            <h2>기간별 관측 이력</h2>
            <p className="production-muted">
              기록 당시의 상태입니다. 현재 상태와 다를 수 있습니다.
            </p>
            <ObservationHistory data={data} />
            <WorkspacePagination
              {...data.rows}
              onChange={(page) =>
                state.controls.onChange({ ...state.query, page })
              }
            />
          </section>
        </>
      )}
      {selected?.context === params.toString() && (
        <EquipmentDetail
          device={selected.device}
          query={query}
          refresh={refresh}
          writable={canCreate}
          close={() => setSelected(null)}
          saved={saved}
        />
      )}
      {create && (
        <ObservationDialog
          project={state.query.project_id ?? null}
          equipment=""
          synthetic={state.query.include_synthetic}
          close={() => setCreate(false)}
          saved={saved}
        />
      )}
    </div>
  );
}
export function ObservationHistory({ data }: { data: Workbench }) {
  return (
    <Grid
      rows={data.rows.items}
      empty="선택한 기간에 관측 기록이 없습니다."
      columns={[
        ["관측 시각 (서울)", (r) => stamp(r.observed_at)],
        [
          "설비",
          (r) => (
            <Link
              to={
                data.evidence.find((e) => e.id === r.id)?.href ||
                "/process/monitoring"
              }
            >
              {r.equipment_code} · #{r.id}
            </Link>
          ),
        ],
        ["프로젝트", (r) => r.project_name],
        ["관측 당시 상태", (r) => states[r.state]],
        ["공정", (r) => r.process_code || "미기록"],
        [
          "기록 작업시간",
          (r) => (r.work_hours == null ? "미기록" : `${r.work_hours} h`),
        ],
        [
          "출처·기록자",
          (r) =>
            `${sourceName(r.source)} · ${r.recorded_by}${r.is_synthetic ? " · 가상" : ""}`,
        ],
      ]}
    />
  );
}
