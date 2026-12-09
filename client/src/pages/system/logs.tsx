import { useState } from "react";
import { Link } from "react-router-dom";
import { Head, Modal, Panel, Table } from "../../components/common";
import { WorkspaceFilters } from "../../components/workspace";
import type { Page } from "../../workspace/types";
import { LoadState, useProcessData } from "../process/shared";
import {
  ProjectChoice,
  stamp,
  SystemPager,
  useSystemFilters,
  roles,
} from "./shared";
const actions: Record<string, string> = {
  "notification.created": "알림 규칙 등록",
  "notification.updated": "알림 규칙 수정",
  "login.success": "로그인 성공",
  "login.failed": "로그인 실패",
  logout: "로그아웃",
  "account.created": "계정 등록",
  "account.bootstrap": "최초 관리자 등록",
  "account.access_changed": "계정 권한·배정 변경",
  "account.password_reset": "비밀번호 재설정",
  "system.settings_changed": "시스템 설정 변경",
  "master.created": "기준정보 등록",
  "master.updated": "기준정보 수정",
  "master.deactivated": "기준정보 비활성화",
};
function actionLabel(action: string) {
  if (actions[action]) return actions[action];
  const pieces = action.split(".");
  const verbs: Record<string, string> = {
    created: "등록",
    updated: "수정",
    cancelled: "취소",
    recorded: "기록",
    imported: "가져오기",
    approved: "승인",
    rejected: "반려",
  };
  const subjects: Record<string, string> = {
    project: "프로젝트",
    purchase: "발주",
    receipt: "입고",
    fat: "FAT 검사",
    alarm_event: "알람 이벤트",
    substitute: "대체품",
    sample: "샘플 자료",
    process: "공정 데이터",
  };
  return subjects[pieces[0]] && verbs[pieces[pieces.length - 1]]
    ? `${subjects[pieces[0]]} ${verbs[pieces[pieces.length - 1]]}`
    : action;
}
const fieldLabels: Record<string, string> = {
  role: "역할",
  active: "활성 상태",
  project_ids: "배정 프로젝트",
  project_id: "프로젝트",
  username: "아이디",
  display_name: "표시 이름",
  default_page_size: "기본 표시 건수",
  equipment_stale_minutes: "설비 미확인 기준 (분)",
  notification_retention_days: "알림 보관 기간 (일)",
  quantity: "수량",
  status: "상태",
  version: "버전",
  is_synthetic: "테스트 자료",
  promised_on: "약속 납기",
  needed_on: "필요일",
  supplier: "공급사",
  material: "자재",
  values: "운영 설정",
};
function displayValue(value: unknown, key: string): string {
  if (value === undefined || value === null) return "기록 없음";
  if (typeof value === "boolean") return value ? "예" : "아니오";
  if (key === "role")
    return roles[value as keyof typeof roles] ?? String(value);
  if (Array.isArray(value))
    return value.length
      ? value
          .map((v) =>
            typeof v === "object"
              ? JSON.stringify(v)
              : key === "project_ids"
                ? `#${v}`
                : String(v),
          )
          .join(", ")
      : "없음";
  if (typeof value === "object")
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${fieldLabels[k] ?? k}: ${displayValue(v, k)}`)
      .join(" · ");
  return String(value);
}
function ChangeComparison({
  before,
  after,
}: {
  before: unknown;
  after: unknown;
}) {
  const b =
    before && typeof before === "object"
      ? (before as Record<string, unknown>)
      : {};
  const a =
    after && typeof after === "object"
      ? (after as Record<string, unknown>)
      : {};
  const keys = Array.from(new Set([...Object.keys(b), ...Object.keys(a)]));
  return (
    <div className="log-comparison">
      <table>
        <thead>
          <tr>
            <th>항목</th>
            <th>변경 전</th>
            <th>변경 후</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => (
            <tr
              key={key}
              className={
                JSON.stringify(b[key]) !== JSON.stringify(a[key])
                  ? "log-value-changed"
                  : ""
              }
            >
              <th>
                {fieldLabels[key] ?? key}
                {JSON.stringify(b[key]) !== JSON.stringify(a[key]) && (
                  <small>변경</small>
                )}
              </th>
              <td>{displayValue(b[key], key)}</td>
              <td>{displayValue(a[key], key)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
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
  const [refresh, setRefresh] = useState(0);
  const response = useProcessData<Page<Log>>(
    "/system/logs",
    {
      ...controls.value,
      kind,
      actor: params.get("actor"),
      action: params.get("action"),
      target: params.get("target"),
    },
    refresh,
  );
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
        sub="누가, 언제, 무엇을 변경했는지 확인하고 필요한 기록까지 좁혀보세요."
      >
        <button className="secondary" onClick={() => setRefresh((n) => n + 1)}>
          새로고침
        </button>
      </Head>
      <div className="log-overview">
        <section>
          <span>조회 조건에 맞는 기록</span>
          <strong>
            {page?.total?.toLocaleString() ?? "—"}
            <small>건</small>
          </strong>
        </section>
        <section>
          <span>현재 조회 범위</span>
          <strong>
            {kind === "security" ? "보안 · 계정" : "프로젝트 업무"}
          </strong>
          <small>최신 기록부터 · 서울 시간 기준</small>
        </section>
        <section>
          <span>기록 보존</span>
          <strong>조회 전용</strong>
          <small>원본 로그는 이 화면에서 수정하거나 삭제하지 않습니다.</small>
        </section>
      </div>
      <nav className="tabs" aria-label="로그 종류">
        <button
          aria-pressed={kind === "security"}
          onClick={() => update({ kind: "security", action: "", target: "" })}
        >
          보안 로그
        </button>
        <button
          aria-pressed={kind === "operation"}
          onClick={() => update({ kind: "operation", action: "", target: "" })}
        >
          업무 로그
        </button>
      </nav>
      <div className="log-shortcuts" aria-label="자주 찾는 기록">
        {[
          ["전체 기록", ""],
          ...(kind === "security"
            ? [
                ["로그인 실패", "login.failed"],
                ["로그인 성공", "login.success"],
                ["계정·권한 변경", "account."],
                ["시스템 설정", "system.settings_changed"],
              ]
            : [
                ["발주 변경", "purchase."],
                ["입고 기록", "receipt."],
                ["공정 기록", "process."],
                ["샘플 생성", "sample."],
              ]),
        ].map(([label, value]) => (
          <button
            key={label}
            aria-pressed={(params.get("action") ?? "") === value}
            onClick={() => update({ action: value })}
          >
            {label}
          </button>
        ))}
      </div>
      <WorkspaceFilters
        showSyntheticToggle={false}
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
          자료 범위
          <select
            value={controls.value.include_synthetic ? "all" : "real"}
            onChange={(e) =>
              update({
                include_synthetic: e.target.value === "all" ? "true" : "",
              })
            }
          >
            <option value="real">실제 운영 기록</option>
            <option value="all">전체 · 테스트 기록 포함</option>
          </select>
        </label>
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
            placeholder="작업 코드로 검색 (예: account.)"
            type="search"
            maxLength={150}
            value={params.get("action") ?? ""}
            onChange={(e) => update({ action: e.target.value })}
          />
        </label>
      </div>
      <label className="field log-target">
        대상 검색
        <input
          type="search"
          maxLength={150}
          placeholder={
            kind === "security"
              ? "대상 아이디·이름 검색"
              : "대상 기록 번호 검색"
          }
          value={params.get("target") ?? ""}
          onChange={(e) => update({ target: e.target.value })}
        />
      </label>
      <p className="muted">
        {kind === "security"
          ? "보안 로그는 로그인 시도와 계정·설정 변경을 보여줍니다. 로그인 실패만으로 침해 여부를 판단하지 마세요."
          : "업무 로그는 프로젝트 내 데이터 등록·변경 이력을 보여줍니다."}{" "}
        사용자명을 누르면 해당 사용자의 기록으로 좁혀집니다.
      </p>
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
                [
                  "actor",
                  "사용자",
                  (row) => (
                    <button
                      className="subtle"
                      title="이 사용자의 기록 조회"
                      onClick={() => update({ actor: row.actor })}
                    >
                      {row.actor}
                    </button>
                  ),
                ],
                [
                  "action",
                  "작업",
                  (row) => (
                    <div
                      className={
                        row.action === "login.failed"
                          ? "log-action log-action-failed"
                          : "log-action"
                      }
                    >
                      <strong>{actionLabel(row.action)}</strong>
                      <small>
                        {row.action}
                        {row.is_synthetic ? " · 테스트" : ""}
                      </small>
                    </div>
                  ),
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
          <div className="log-detail-heading">
            <strong>{actionLabel(opened.action)}</strong>
            <p>
              {stamp(opened.at)} · {opened.actor}
            </p>
            <small>
              기록 #{opened.id} · {opened.action}
            </small>
          </div>
          <div className="log-shortcuts">
            <button
              onClick={() => {
                update({ actor: opened.actor });
                setOpened(null);
              }}
            >
              같은 사용자 기록
            </button>
            {opened.target && (
              <button
                onClick={() => {
                  update({ target: opened.target });
                  setOpened(null);
                }}
              >
                같은 대상 기록
              </button>
            )}
          </div>
          <p>대상 {opened.target || "기록 없음"}</p>
          {syntheticLabels && <p>가상 프로젝트 참조 {syntheticLabels}</p>}
          {hasChanges ? (
            <ChangeComparison before={details?.before} after={details?.after} />
          ) : details ? (
            <dl className="log-details">
              {Object.entries(details).map(([key, value]) => (
                <div key={key}>
                  <dt>{fieldLabels[key] ?? key}</dt>
                  <dd>{displayValue(value, key)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>이 기록에는 추가 상세 정보가 없습니다.</p>
          )}
          {details && (
            <details className="log-raw">
              <summary>원본 상세 데이터 보기</summary>
              <pre>{JSON.stringify(details, null, 2)}</pre>
            </details>
          )}
        </Modal>
      )}
    </>
  );
}
