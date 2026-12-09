import { useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox, Head, Modal, Panel, Table } from "../../components/common";
import { WorkspaceFilters } from "../../components/workspace";
import { workspaceRequest } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import { LoadState, useProcessData } from "../process/shared";
import {
  ProjectChoice,
  roles,
  stamp,
  SystemPager,
  useSystemFilters,
} from "./shared";

const kinds = {
  purchase_delays: "납기 초과 미입고 발주",
  fat_failures: "최종 FAT 불합격",
  equipment_stale: "최근 관측이 오래된 설비",
};
const channels = {
  in_app: "화면 알림",
  external_unconnected: "외부 채널 · 미연결",
};
const statuses = {
  eligible: "화면 알림 조건 충족",
  below_threshold: "임계 건수 미달",
  unconnected: "외부 채널 미연결",
  disabled: "규칙 비활성",
  no_recipients: "조건에 맞는 활성 계정 없음",
};

const guidance = {
  purchase_delays: {
    title: "발주 지연을 놓치지 않기",
    description: "필요일이 지났는데 입고가 끝나지 않은 발주를 확인합니다.",
    role: "buyer",
  },
  fat_failures: {
    title: "FAT 불합격 후속 조치",
    description: "재검사 결과를 반영한 최종 불합격 건을 확인합니다.",
    role: "quality",
  },
  equipment_stale: {
    title: "설비 데이터 끊김 확인",
    description: "시스템 설정의 미확인 기준을 넘긴 설비를 확인합니다.",
    role: "manager",
  },
} as const;
const nextSteps: Record<keyof typeof statuses, string> = {
  eligible:
    "조건에 맞습니다. 아래 저장을 눌러 규칙을 적용하세요. 미리보기만으로는 알림이 생성되지 않습니다.",
  below_threshold:
    "현재 발생 건수가 설정 건수보다 적습니다. 필요하면 기준을 낮추거나 이 조건으로 저장하세요.",
  no_recipients:
    "수신 역할과 계정의 활성 상태·실제 프로젝트 배정을 확인하세요.",
  unconnected:
    "외부 전송은 작동하지 않습니다. 실제 화면 알림을 사용하려면 채널을 화면 알림으로 변경하세요.",
  disabled: "중지 상태로 저장됩니다. 알림을 사용하려면 활성으로 변경하세요.",
};
type Draft = {
  kind: keyof typeof kinds;
  threshold: number;
  project_id: number | null;
  recipient_role: keyof typeof roles;
  channel: keyof typeof channels;
  enabled: boolean;
};
type Rule = Draft & {
  id: number;
  project_label?: string | null;
  version: number;
  updated_by: string;
  updated_at: string;
  is_synthetic: boolean;
};
type Preview = {
  as_of: string;
  observed_count: number;
  threshold_met: boolean;
  recipient_count: number;
  status: keyof typeof statuses;
};

const initial: Draft = {
  kind: "purchase_delays",
  threshold: 1,
  project_id: null,
  recipient_role: "buyer",
  channel: "in_app",
  enabled: true,
};

function RuleEditor({
  rule,
  close,
  saved,
  showSynthetic,
  preset,
}: {
  rule: Rule | null;
  close: () => void;
  saved: () => void;
  showSynthetic: boolean;
  preset: Draft["kind"];
}) {
  const [draft, setDraft] = useState<Draft>(
    rule
      ? {
          kind: rule.kind,
          threshold: rule.threshold,
          project_id: rule.project_id,
          recipient_role: rule.recipient_role,
          channel: rule.channel,
          enabled: rule.enabled,
        }
      : { ...initial, kind: preset, recipient_role: guidance[preset].role },
  );
  const [projectLabel, setProjectLabel] = useState(
    rule?.project_label ??
      (rule?.project_id
        ? `프로젝트 #${rule.project_id}`
        : "전체 실제 프로젝트"),
  );
  const [result, setResult] = useState<Preview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"save" | "preview">();
  function change(next: Partial<Draft>) {
    setDraft({ ...draft, ...next });
    setResult(undefined);
  }
  async function send(action: "save" | "preview") {
    setBusy(action);
    setError("");
    setResult(undefined);
    try {
      if (action === "preview") {
        setResult(
          await workspaceRequest<Preview>(
            "/system/notifications/preview",
            {},
            "POST",
            draft,
          ),
        );
      } else {
        await workspaceRequest(
          `/system/notifications${rule ? `/${rule.id}` : ""}`,
          {},
          rule ? "PUT" : "POST",
          rule ? { ...draft, version: rule.version } : draft,
        );
        saved();
      }
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <Modal title={rule ? "알림 규칙 수정" : "알림 규칙 등록"} onClose={close}>
      <div className="notification-rule-summary">
        <span>이 규칙이 하는 일</span>
        <strong>
          {kinds[draft.kind]}가{" "}
          {Number.isFinite(draft.threshold) ? draft.threshold : "—"}건 이상이면
        </strong>
        <p>
          {projectLabel} · {roles[draft.recipient_role]}에게{" "}
          {channels[draft.channel]}
          {draft.enabled ? " 적용" : " 중지"}
        </p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const button = (e.nativeEvent as SubmitEvent).submitter;
          if (!busy)
            void send(
              button?.getAttribute("value") === "preview" ? "preview" : "save",
            );
        }}
      >
        <fieldset className="form-grid system-rule-fields" disabled={!!busy}>
          <legend>1. 어떤 상황을 확인할까요?</legend>
          <label className="field">
            알림 유형
            <select
              value={draft.kind}
              onChange={(e) =>
                change({ kind: e.target.value as Draft["kind"] })
              }
            >
              {Object.entries(kinds).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            임계 건수
            <input
              type="number"
              value={Number.isNaN(draft.threshold) ? "" : draft.threshold}
              min={1}
              max={2147483647}
              required
              onChange={(e) => change({ threshold: e.target.valueAsNumber })}
            />
          </label>
          <p className="form-wide muted">
            {guidance[draft.kind].description} 발생 건수가 설정한 건수 이상이면
            조건을 충족합니다.
          </p>
          <h3 className="form-wide notification-step">
            2. 적용 범위와 수신자를 정하세요
          </h3>
          <ProjectChoice
            label="적용 프로젝트"
            value={draft.project_id}
            synthetic={showSynthetic}
            emptyLabel="전체 프로젝트"
            onChange={(project_id, label) => {
              change({ project_id });
              setProjectLabel(
                project_id
                  ? (label ?? `프로젝트 #${project_id}`)
                  : "전체 실제 프로젝트",
              );
            }}
          />
          <label className="field">
            수신 역할
            <select
              value={draft.recipient_role}
              onChange={(e) =>
                change({
                  recipient_role: e.target.value as Draft["recipient_role"],
                })
              }
            >
              {Object.entries(roles).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p className="form-wide muted">
            선택한 역할의 활성 계정 중 실제 프로젝트에 접근할 수 있는 사용자가
            수신 대상입니다. 관리자는 프로젝트 배정 없이 접근합니다.
          </p>
          <h3 className="form-wide notification-step">
            3. 전달 방법과 사용 상태를 정하세요
          </h3>
          <label className="field">
            채널
            <select
              value={draft.channel}
              onChange={(e) =>
                change({ channel: e.target.value as Draft["channel"] })
              }
            >
              {Object.entries(channels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => change({ enabled: e.target.checked })}
            />{" "}
            활성
          </label>
          <div className="form-wide notice">
            {draft.channel === "external_unconnected"
              ? "외부 채널은 아직 연결되지 않았습니다. 저장해도 이메일·문자 등의 외부 알림은 전송되지 않습니다."
              : "화면 알림은 알림 및 추천 화면에서 확인합니다."}
            <p>
              미리보기는 실제 운영 데이터만 집계합니다. 테스트 프로젝트는 발생
              건수에 포함되지 않습니다.
            </p>
          </div>
        </fieldset>
        <p className="muted">
          저장 전에 현재 조건의 발생 건수와 수신 가능 계정을 미리 확인하세요.
        </p>
        <ErrorBox message={error} />
        <div className="form-footer">
          <button
            type="submit"
            value="preview"
            className="secondary"
            disabled={!!busy}
          >
            {busy === "preview" ? "계산 중…" : "화면 알림 미리보기"}
          </button>
          <button
            type="submit"
            value="save"
            className="primary"
            disabled={!!busy}
          >
            {busy === "save" ? "저장 중…" : "저장"}
          </button>
        </div>
      </form>
      {result && (
        <section className="notice" aria-label="미리보기 결과" role="status">
          <strong>{statuses[result.status]}</strong>
          <p>
            {stamp(result.as_of)} · 실제 대상 데이터 {result.observed_count}건 ·
            임계 {draft.threshold}건
          </p>
          <p>{nextSteps[result.status]}</p>
          {result.status === "no_recipients" && (
            <Link to="/system/users" onClick={close}>
              사용자 권한·배정 확인
            </Link>
          )}
          <p>
            수신 역할 {roles[draft.recipient_role]} · 조건에 맞는 활성 계정{" "}
            {result.recipient_count}명
          </p>
        </section>
      )}
    </Modal>
  );
}

export function NotificationRules() {
  const { controls, params, update, reset } = useSystemFilters();
  const [editing, setEditing] = useState<Rule | null | undefined>();
  const [refresh, setRefresh] = useState(0);
  const [preset, setPreset] = useState<Draft["kind"]>("purchase_delays");
  const [message, setMessage] = useState("");
  function create(kind: Draft["kind"]) {
    setPreset(kind);
    setEditing(null);
    setMessage("");
  }
  const response = useProcessData<Page<Rule>>(
    "/system/notifications",
    {
      ...controls.value,
      scope: params.get("scope"),
      enabled: params.get("enabled"),
      kind: params.get("kind"),
    },
    refresh,
  );
  const page = response?.data;
  const projectChoice =
    params.get("scope") === "global" ? "global" : controls.value.project_id;
  return (
    <>
      <Head
        title="알림 설정"
        sub="놓치면 안 되는 상황을 정하고, 담당자가 확인할 화면 알림을 설정하세요."
      >
        <button className="primary" onClick={() => create("purchase_delays")}>
          규칙 등록
        </button>
      </Head>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      <section className="notification-templates" aria-label="상황별 알림 시작">
        {Object.entries(guidance).map(([key, info]) => (
          <article key={key}>
            <span>{roles[info.role]} 추천</span>
            <h3>{info.title}</h3>
            <p>{info.description}</p>
            <button
              className="secondary"
              onClick={() => create(key as Draft["kind"])}
            >
              {kinds[key as Draft["kind"]]} 설정
            </button>
          </article>
        ))}
      </section>
      <div className="notification-toolbar">
        <strong>조건에 맞는 규칙 {page?.total ?? "—"}개</strong>
        <span>화면 알림 사용 가능 · 외부 채널 미연결</span>
        <Link to="/system/logs?kind=security&action=notification.">
          설정 변경 이력
        </Link>
        <button className="subtle" onClick={() => setRefresh((n) => n + 1)}>
          새로고침
        </button>
      </div>
      <details className="notification-filters" open>
        <summary>규칙 찾기 · 기간은 최종 변경일 기준</summary>
        <WorkspaceFilters
          showSyntheticToggle={false}
          {...controls}
          onReset={reset}
          projectControl={
            <div>
              <ProjectChoice
                label="프로젝트"
                value={
                  projectChoice === "global" ? null : (projectChoice ?? null)
                }
                synthetic={controls.value.include_synthetic}
                emptyLabel="전체 범위"
                onChange={(value) =>
                  update({ project_id: value ? String(value) : "", scope: "" })
                }
              />
              <label className="check">
                <input
                  type="checkbox"
                  checked={projectChoice === "global"}
                  onChange={(e) =>
                    update({
                      scope: e.target.checked ? "global" : "",
                      project_id: "",
                    })
                  }
                />{" "}
                공통 규칙만
              </label>
            </div>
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
              <option value="real">실제 운영 규칙</option>
              <option value="all">전체 · 테스트 규칙 포함</option>
            </select>
          </label>
          <label className="field">
            규칙 유형
            <select
              value={params.get("kind") ?? ""}
              onChange={(e) => update({ kind: e.target.value })}
            >
              <option value="">전체 유형</option>
              {Object.entries(kinds).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            활성 여부
            <select
              value={params.get("enabled") ?? ""}
              onChange={(e) => update({ enabled: e.target.value })}
            >
              <option value="">전체 상태</option>
              <option value="true">활성</option>
              <option value="false">비활성</option>
            </select>
          </label>
        </div>
      </details>
      <Panel title="알림 규칙 목록">
        <LoadState response={response} />
        {page && (
          <>
            <Table
              rows={page.items}
              paginate={false}
              empty="조건에 맞는 규칙이 없습니다. 필터를 초기화하거나 위의 상황별 카드로 첫 규칙을 만들어보세요."
              columns={[
                [
                  "kind",
                  "발생 조건",
                  (r) => (
                    <div className="notification-condition">
                      <strong>{kinds[r.kind as Draft["kind"]]}</strong>
                      <span>{r.threshold}건 이상 발생 시</span>
                    </div>
                  ),
                ],
                [
                  "project_id",
                  "적용 범위",
                  (r) =>
                    r.project_id == null ? (
                      "전체 프로젝트"
                    ) : (
                      <Link to={`/projects/${r.project_id}`}>
                        {r.project_label ?? `프로젝트 #${r.project_id}`}
                        {r.is_synthetic ? " · 테스트" : ""}
                      </Link>
                    ),
                ],
                [
                  "recipient_role",
                  "수신 역할",
                  (r) => roles[r.recipient_role as Draft["recipient_role"]],
                ],
                [
                  "channel",
                  "채널",
                  (r) => channels[r.channel as Draft["channel"]],
                ],
                [
                  "enabled",
                  "사용 상태",
                  (r) => (
                    <span
                      className={
                        r.enabled && r.channel === "in_app"
                          ? "notification-state on"
                          : "notification-state"
                      }
                    >
                      {!r.enabled
                        ? "사용 중지"
                        : r.channel === "external_unconnected"
                          ? "전송 불가 · 미연결"
                          : "사용 중"}
                    </span>
                  ),
                ],
                [
                  "updated_at",
                  "최종 변경 (서울)",
                  (r) =>
                    `${stamp(r.updated_at)} · ${r.updated_by} · v${r.version}`,
                ],
                [
                  "edit",
                  "관리",
                  (r) => (
                    <button
                      className="subtle"
                      onClick={() => setEditing(r as Rule)}
                    >
                      수정
                    </button>
                  ),
                ],
              ]}
            />
            <SystemPager data={page} controls={controls} />
          </>
        )}
      </Panel>
      {editing !== undefined && (
        <RuleEditor
          rule={editing}
          preset={preset}
          showSynthetic={controls.value.include_synthetic}
          close={() => setEditing(undefined)}
          saved={() => {
            setEditing(undefined);
            setMessage(
              "알림 규칙을 저장했습니다. 저장은 즉시 발송을 의미하지 않으며 조건과 수신 권한에 따라 화면 알림이 표시됩니다.",
            );
            setRefresh(refresh + 1);
          }}
        />
      )}
    </>
  );
}
