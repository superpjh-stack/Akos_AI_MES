import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Field,
  Head,
  Modal,
  Panel,
  RecordForm,
  Table,
} from "../components/common";
import { WorkspaceFilters } from "../components/workspace";
import { workspaceRequest } from "../workspace/api";
import type { Page } from "../workspace/types";
import { LoadState, useProcessData } from "./process/shared";
import {
  ProjectChoice,
  stamp,
  SystemPager,
  useSystemFilters,
} from "./system/shared";

export { NotificationRules } from "./system/notifications";

type Log = {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string;
  project_id: number | null;
  details: Record<string, unknown> | null;
  is_synthetic: boolean;
};

export function SystemLogs() {
  const { controls, params, update, reset } = useSystemFilters();
  const kind = params.get("kind") === "operation" ? "operation" : "security";
  const response = useProcessData<Page<Log>>("/system/logs", {
    ...controls.value,
    kind,
    actor: params.get("actor"),
    action: params.get("action"),
  });
  const [opened, setOpened] = useState<Log | null>(null);
  const page = response?.data;
  const details = opened?.details;
  const syntheticProjects = details?.synthetic_project_ids;
  const syntheticLabels = Array.isArray(syntheticProjects)
    ? syntheticProjects.map((id) => `#${id}`).join(", ")
    : "";
  const hasChanges = !!details && ("before" in details || "after" in details);
  return (
    <>
      <Head
        title="로그 관리"
        sub="접속, 권한 변경 및 프로젝트 업무 기록을 조회합니다."
      />
      <nav className="tabs" aria-label="로그 종류">
        <button
          aria-pressed={kind === "security"}
          onClick={() => update({ kind: "security" })}
        >
          보안 로그
        </button>
        <button
          aria-pressed={kind === "operation"}
          onClick={() => update({ kind: "operation" })}
        >
          업무 로그
        </button>
      </nav>
      <WorkspaceFilters
        {...controls}
        onReset={reset}
        projectControl={
          <ProjectChoice
            label="프로젝트"
            value={controls.value.project_id ?? null}
            synthetic={controls.value.include_synthetic}
            emptyLabel="전체"
            onChange={(value) =>
              update({ project_id: value ? String(value) : "" })
            }
          />
        }
      />
      <div className="workspace-filters">
        <label className="field">
          사용자
          <input
            type="search"
            maxLength={150}
            value={params.get("actor") ?? ""}
            onChange={(e) => update({ actor: e.target.value })}
          />
        </label>
        <label className="field">
          작업 유형
          <input
            type="search"
            maxLength={150}
            value={params.get("action") ?? ""}
            onChange={(e) => update({ action: e.target.value })}
          />
        </label>
      </div>
      <Panel title={kind === "security" ? "보안 기록" : "업무 변경 기록"}>
        <LoadState response={response} />
        {page && (
          <>
            <Table
              paginate={false}
              rows={page.items}
              empty="조건에 맞는 로그가 없습니다."
              columns={[
                ["at", "기록 시각 (서울)", (row) => stamp(row.at)],
                ["actor", "사용자"],
                [
                  "action",
                  "작업",
                  (row) => row.action + (row.is_synthetic ? " · 가상" : ""),
                ],
                ["target", "대상"],
                [
                  "project_id",
                  "프로젝트",
                  (row) =>
                    row.project_id ? (
                      <Link to={`/projects/${row.project_id}`}>
                        #{row.project_id}
                      </Link>
                    ) : (
                      "공통"
                    ),
                ],
                [
                  "details",
                  "상세",
                  (row) => (
                    <button
                      className="subtle"
                      onClick={() => setOpened(row as Log)}
                    >
                      상세 보기
                    </button>
                  ),
                ],
              ]}
            />
            <SystemPager data={page} controls={controls} />
          </>
        )}
      </Panel>
      {opened && (
        <Modal title="로그 상세" onClose={() => setOpened(null)}>
          <p>
            {stamp(opened.at)} · {opened.actor} · {opened.action}
          </p>
          <p>대상 {opened.target || "기록 없음"}</p>
          {syntheticLabels && <p>가상 프로젝트 참조 {syntheticLabels}</p>}
          {hasChanges ? (
            <div className="system-log-diff">
              <section>
                <h3>변경 전</h3>
                <pre>{JSON.stringify(details.before ?? null, null, 2)}</pre>
              </section>
              <section>
                <h3>변경 후</h3>
                <pre>{JSON.stringify(details.after ?? null, null, 2)}</pre>
              </section>
            </div>
          ) : details ? (
            <pre>{JSON.stringify(details, null, 2)}</pre>
          ) : (
            <p>추가 상세 기록이 없습니다.</p>
          )}
        </Modal>
      )}
    </>
  );
}

type SettingValues = {
  equipment_stale_minutes: number;
  default_page_size: number;
  notification_retention_days: number;
};
type Settings = {
  values: SettingValues;
  version: number;
  updated_by: string | null;
  updated_at: string | null;
};
type Connection = {
  service: string;
  status: string;
  last_seen: string | null;
  description: string;
};

const connectionLabels: Record<string, string> = {
  database: "데이터베이스",
  document_worker: "문서 처리 워커",
  document_ingestion: "문서 수집",
  connected: "응답 확인",
  active: "작동 확인",
  no_heartbeat: "최근 신호 없음",
  configured: "설정됨",
  unconfigured: "설정 미확인",
};

export function SystemSettings({
  onPageSizeChange,
}: {
  onPageSizeChange: (size: number) => void;
}) {
  const [refresh, setRefresh] = useState(0);
  const [saved, setSaved] = useState(false);
  const response = useProcessData<Settings>("/system/settings", {}, refresh);
  const connections = useProcessData<Connection[]>(
    "/system/connections",
    {},
    refresh,
  );
  const data = response?.data;
  return (
    <>
      <Head
        title="시스템 설정"
        sub="공통 운영 기준과 내부 서비스 상태를 확인합니다."
      >
        <button
          className="secondary"
          onClick={() => {
            setSaved(false);
            setRefresh(refresh + 1);
          }}
        >
          새로고침
        </button>
      </Head>
      <Panel title="운영 기준">
        <LoadState response={response} />
        {saved && <p role="status">설정을 저장했습니다.</p>}
        {data && (
          <>
            <p>적용 범위 · 워크스페이스 공통</p>
            <p>
              최종 변경 · {stamp(data.updated_at)} ·{" "}
              {data.updated_by ?? "기본값"} · 버전 {data.version}
            </p>
            <Link to="/system/logs?kind=security&action=system.settings_changed">
              설정 변경 이력
            </Link>
            <RecordForm
              key={data.version}
              onDone={() => {
                setSaved(true);
                setRefresh(refresh + 1);
              }}
              onSave={async (form) => {
                const result = await workspaceRequest<Settings>(
                  "/system/settings",
                  {},
                  "PUT",
                  {
                    version: data.version,
                    values: {
                      equipment_stale_minutes: Number(
                        form.equipment_stale_minutes,
                      ),
                      default_page_size: Number(form.default_page_size),
                      notification_retention_days: Number(
                        form.notification_retention_days,
                      ),
                    },
                  },
                );
                onPageSizeChange(result.values.default_page_size);
              }}
            >
              <label className="field">
                설비 미확인 기준 (분)
                <input
                  type="number"
                  name="equipment_stale_minutes"
                  min={1}
                  max={1440}
                  required
                  defaultValue={data.values.equipment_stale_minutes}
                />
              </label>
              <Field
                name="default_page_size"
                label="목록 기본 표시 건수"
                options={["10", "25", "50", "100"]}
                value={String(data.values.default_page_size)}
              />
              <label className="field">
                화면 알림 이력 보관 (일)
                <input
                  type="number"
                  name="notification_retention_days"
                  min={1}
                  max={365}
                  required
                  defaultValue={data.values.notification_retention_days}
                />
              </label>
            </RecordForm>
          </>
        )}
      </Panel>
      <Panel title="내부 서비스 상태">
        <LoadState response={connections} />
        {connections?.data && (
          <Table
            paginate={false}
            rows={connections.data}
            columns={[
              [
                "service",
                "서비스",
                (row) => connectionLabels[row.service] ?? row.service,
              ],
              [
                "status",
                "상태",
                (row) => connectionLabels[row.status] ?? row.status,
              ],
              [
                "last_seen",
                "마지막 확인 (서울)",
                (row) => stamp(row.last_seen),
              ],
              ["description", "확인 내용"],
            ]}
          />
        )}
      </Panel>
    </>
  );
}
