import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BellRing } from "lucide-react";
import type { Evidence, Page } from "../../workspace/types";
import { workspaceRequest } from "../../workspace/api";
import {
  Filters,
  Pager,
  stamp,
  useFatFilters,
  useMutation,
} from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import { ReferenceInput } from "../process/reference";
import { Select } from "./shared";

const kinds = {
  purchase_delays: "구매 지연",
  fat_failures: "FAT 최종 실패",
  equipment_stale: "설비 관측 지연",
};
const states = {
  open: "미처리",
  acknowledged: "확인",
  snoozed: "보류",
  done: "완료",
};
const severity = { warning: "주의", critical: "긴급" };
interface Item {
  id: number;
  project_id: number;
  rule_id: number;
  version: number;
  is_synthetic: boolean;
  status: keyof typeof states;
  kind: keyof typeof kinds;
  severity: keyof typeof severity;
  assignee: number | null;
  assignee_name: string | null;
  created_at: string;
  threshold: number;
  action: string;
  evidence: Evidence;
}
export function AgentRecommendations({ writable }: { writable: boolean }) {
  const state = useFatFilters(),
    [refresh, bump] = useState(0);
  const [, setParams] = useSearchParams();
  function quick(status: string, urgent = false) {
    const next = new URLSearchParams(state.params);
    next.delete("page");
    next.delete("severity");
    next.delete("status");
    if (status) next.set("status", status);
    if (urgent) next.set("severity", "critical");
    setParams(next);
  }
  const fields = {
    ...state.query,
    kind: state.params.get("kind"),
    severity: state.params.get("severity"),
    status: state.params.get("status"),
  };
  const response = useProcessData<
    Page<Item> & { retention_days: number; as_of: string }
  >("/agents/recommendations", fields, refresh, true);
  const rows = response?.data?.items ?? [];
  const pending = rows.filter((r) => r.status !== "done");
  const ordered = [...rows].sort(
    (a, b) =>
      Number(a.status === "done") - Number(b.status === "done") ||
      Number(b.severity === "critical") - Number(a.severity === "critical"),
  );
  return (
    <div className="purchase-workbench recommendation-workbench">
      <h1>알림 및 추천</h1>
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">ACTION INBOX</span>
          <h2>놓치기 쉬운 신호를 확인하고, 다음 조치를 정하세요.</h2>
          <p>우선순위 확인 → 원자료 검토 → 담당자 지정 → 처리 기록</p>
          <small>
            구매 지연·FAT 최종 실패·설비 관측 지연을 등록된 알림 규칙으로
            확인합니다.
          </small>
        </div>
        <BellRing size={46} aria-hidden="true" />
      </header>
      <div className="alarm-summary">
        <article>
          <span>조회 조건 전체 알림</span>
          <strong>
            {response?.data?.total ?? "—"}
            <small> 건</small>
          </strong>
          <small>내 권한과 수신 역할에 해당하는 알림</small>
        </article>
        <article>
          <span>현재 페이지의 미완료</span>
          <strong>
            {response?.data ? pending.length : "—"}
            <small> 건</small>
          </strong>
          <small>미처리·확인·보류 포함</small>
        </article>
        <article>
          <span>현재 페이지의 긴급 미완료</span>
          <strong>
            {response?.data
              ? pending.filter((r) => r.severity === "critical").length
              : "—"}
            <small> 건</small>
          </strong>
          <small>원자료를 먼저 확인하세요</small>
        </article>
      </div>
      <section className="panel">
        <h2>확인할 알림 좁히기</h2>
        <div className="training-tabs" role="group" aria-label="빠른 알림 조회">
          <button
            className="secondary"
            aria-pressed={!fields.status && !fields.severity}
            onClick={() => quick("")}
          >
            전체 상태
          </button>
          <button
            className="secondary"
            aria-pressed={fields.status === "open" && !fields.severity}
            onClick={() => quick("open")}
          >
            미처리 보기
          </button>
          <button
            className="secondary"
            aria-pressed={
              fields.status === "open" && fields.severity === "critical"
            }
            onClick={() => quick("open", true)}
          >
            긴급 미처리
          </button>
          <button
            className="secondary"
            aria-pressed={fields.status === "snoozed" && !fields.severity}
            onClick={() => quick("snoozed")}
          >
            보류 다시 확인
          </button>
        </div>
        <p className="muted">
          기간은 알림 발생일 기준입니다. 프로젝트·업무 조건은 빠른 조회에서도
          유지됩니다.
        </p>
        <Filters state={state} showSyntheticToggle={false}>
          {(
            [
              ["kind", "업무", kinds],
              ["severity", "심각도", severity],
              ["status", "처리 상태", states],
            ] as const
          ).map(([key, label, values]) => (
            <Select
              key={key}
              label={label}
              value={fields[key] ?? ""}
              onChange={(v) => state.set(key, v)}
              values={values}
              empty="전체"
            />
          ))}
        </Filters>
      </section>
      <div className="training-section-heading">
        <div>
          <h2>처리할 알림</h2>
          <p className="muted">
            현재 페이지 안에서 미완료·긴급 알림을 먼저 표시합니다. 담당자 선택은
            처리 버튼을 누를 때 함께 저장됩니다.
          </p>
        </div>
        <button className="secondary" onClick={() => bump((n) => n + 1)}>
          알림 새로고침
        </button>
      </div>
      <p className="muted">
        {state.query.include_synthetic
          ? "샘플·가상 알림 포함"
          : "실제 알림 기준"}{" "}
        ·{" "}
        <Link
          to={
            state.query.include_synthetic
              ? "/agents/recommendations?include_synthetic=false"
              : "/agents/recommendations?include_synthetic=true"
          }
        >
          {state.query.include_synthetic
            ? "실제 알림만 보기"
            : "샘플 포함 알림 보기"}
        </Link>
      </p>
      {!writable && (
        <p className="notice">
          조회 권한으로 권장 조치와 원자료 근거를 확인할 수 있습니다.
        </p>
      )}
      <LoadState response={response} />
      {response?.data && (
        <>
          <p>
            조회 시각 (서울) {stamp(response.data.as_of)} · 보관 기간{" "}
            {response.data.retention_days}일 · 앱 내 알림
          </p>
          {!response.data.items.length && (
            <div className="unified-answer-placeholder">
              <h3>조건에 해당하는 수신 알림이 없습니다</h3>
              <p>
                프로젝트·기간·처리 상태를 확인하세요. 활성 규칙, 수신 역할, 보관
                기간에 따라 보이는 알림이 달라집니다.
              </p>
              <button className="secondary" onClick={() => quick("")}>
                전체 상태 확인
              </button>
              <button className="secondary" onClick={state.reset}>
                조회 조건 초기화
              </button>
            </div>
          )}
          <div className="recommendation-list">
            {ordered.map((r) => (
              <Card
                key={r.id}
                row={r}
                writable={writable}
                reload={() => bump((n) => n + 1)}
              />
            ))}
          </div>
          <Pager page={response.data} state={state} />
        </>
      )}
    </div>
  );
}
function Card({
  row: r,
  writable,
  reload,
}: {
  row: Item;
  writable: boolean;
  reload: () => void;
}) {
  const [assignee, setAssignee] = useState<string | null>(null);
  const [observed, setObserved] = useState(r.version);
  const action = useMutation();
  const stale = observed !== r.version;
  async function handle(status: string) {
    if (action.pending || stale) return;
    await action.save(async () => {
      const result = await workspaceRequest<Item>(
        "/agents/recommendations/" + r.id,
        { include_synthetic: r.is_synthetic },
        "PUT",
        {
          version: observed,
          status,
          assignee:
            assignee === null ? r.assignee : assignee ? Number(assignee) : null,
        },
      );
      setObserved(result.version);
      setAssignee(null);
      reload();
    }, "처리 기록을 저장했습니다.");
  }
  return (
    <article
      className={`panel recommendation-card ${r.severity} ${r.status === "done" ? "completed" : ""}`}
    >
      <header>
        <h2>
          {kinds[r.kind]} · {severity[r.severity]}
        </h2>
        <span className="recommendation-status">{states[r.status]}</span>
      </header>
      <p className="muted">
        프로젝트 #{r.project_id}
        {r.is_synthetic && " · 가상"} · 규칙 #{r.rule_id} · 기준 {r.threshold}건
        이상 · 발생 {stamp(r.created_at)}
      </p>
      <div className="recommendation-action">
        <span>권장 확인 사항</span>
        <p>{r.action}</p>
        <Link to={r.evidence.href}>{r.evidence.label}</Link>
      </div>
      <p>
        처리 상태 · {states[r.status]} / 담당자 · {r.assignee_name ?? "미지정"}
      </p>
      {writable && (
        <>
          <div className="recommendation-handling">
            <h3>담당자와 처리 상태</h3>
            <ReferenceInput
              path={`/agents/recommendations/${r.id}/assignees`}
              label="담당자"
              optional
              disabled={action.pending}
              value={assignee ?? String(r.assignee ?? "")}
              query={{ include_synthetic: r.is_synthetic }}
              onChange={(s) => setAssignee(String(s?.id ?? ""))}
            />
            <p className="muted">
              확인: 내용 검토 기록 · 보류: 추가 검토 필요 · 완료: 알림 처리
              종료. 원본 업무의 상태는 변경하지 않습니다.
            </p>
            {assignee !== null && (
              <p role="status">
                담당자 변경이 아직 저장되지 않았습니다. 아래 처리 버튼으로 함께
                저장하세요.
              </p>
            )}
            <div className="actions">
              {(["acknowledged", "snoozed", "done"] as const).map((status) => (
                <button
                  key={status}
                  className={status === "done" ? "primary" : "secondary"}
                  disabled={action.pending || stale}
                  onClick={() => handle(status)}
                >
                  {states[status]}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="secondary"
              disabled={action.pending}
              onClick={reload}
            >
              처리 기록 다시 조회
            </button>
            {stale && (
              <p>
                변경된 처리 기록을 확인한 뒤 현재 버전을 적용하세요.{" "}
                <button onClick={() => setObserved(r.version)}>
                  현재 버전 적용
                </button>
              </p>
            )}
            {action.feedback}
          </div>
        </>
      )}
    </article>
  );
}
