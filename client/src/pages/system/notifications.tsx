import { useState } from "react";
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
}: {
  rule: Rule | null;
  close: () => void;
  saved: () => void;
  showSynthetic: boolean;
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
      : initial,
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
          <ProjectChoice
            label="적용 프로젝트"
            value={draft.project_id}
            synthetic={showSynthetic}
            emptyLabel="전체 프로젝트"
            onChange={(project_id) => change({ project_id })}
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
        </fieldset>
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
        sub="집계 건수가 임계값에 도달했을 때의 화면 알림 규칙을 관리합니다."
      >
        <button className="primary" onClick={() => setEditing(null)}>
          규칙 등록
        </button>
      </Head>
      <WorkspaceFilters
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
      <Panel title="알림 규칙 목록">
        <LoadState response={response} />
        {page && (
          <>
            <Table
              rows={page.items}
              paginate={false}
              empty="조건에 맞는 규칙이 없습니다."
              columns={[
                ["kind", "알림 유형", (r) => kinds[r.kind as Draft["kind"]]],
                [
                  "project_id",
                  "적용 범위",
                  (r) =>
                    r.project_id == null
                      ? "전체 프로젝트"
                      : `#${r.project_id}${r.is_synthetic ? " · 가상" : ""}`,
                ],
                ["threshold", "임계 건수"],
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
                ["enabled", "상태", (r) => (r.enabled ? "활성" : "비활성")],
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
          showSynthetic={controls.value.include_synthetic}
          close={() => setEditing(undefined)}
          saved={() => {
            setEditing(undefined);
            setRefresh(refresh + 1);
          }}
        />
      )}
    </>
  );
}
