import { useState, type FormEvent } from "react";
import { ProductionDialog } from "../dashboard/production-detail";
import { ClipboardCheck } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { workspaceRequest } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import { LoadState, useProcessData } from "../process/shared";
import {
  Field,
  Filters,
  Pager,
  Search,
  projectLabel,
  sourceLink,
  stamp,
  useFatFilters,
  useMutation,
  type WriteProps,
} from "./shared";

type Candidate = {
  project_id: number;
  item: string;
  source_fat_id: number;
  standard_revision_id: number;
  issue: string;
  tested_on: string;
  standard_code: string;
  revision: number;
  standard_name: string;
  judgment_type: string;
  lower: number | null;
  upper: number | null;
  unit: string | null;
  product_code: string | null;
  is_synthetic: boolean;
};
type Check = Candidate & {
  id: number;
  assignee: string;
  status: "open" | "done";
  note: string;
  version: number;
  checked_at: string | null;
};

function evidence(row: Candidate) {
  return (
    <>
      <Link
        to={sourceLink(row.source_fat_id, row.project_id, row.is_synthetic)}
      >
        시험 #{row.source_fat_id}
      </Link>{" "}
      · {row.tested_on}
      <br />
      {row.issue}
    </>
  );
}
function criterion(row: Candidate) {
  const q = new URLSearchParams({
    code: row.standard_code,
    revision: String(row.revision),
  });
  if (row.is_synthetic) q.set("include_synthetic", "true");
  return (
    <>
      <Link to={`/master/quality?${q}`}>
        {row.standard_code} · 개정 {row.revision}
      </Link>{" "}
      · {row.standard_name}
      <br />
      {row.judgment_type} {row.product_code && ` · ${row.product_code}`}{" "}
      {row.lower != null && ` · 하한 ${row.lower}`}{" "}
      {row.upper != null && ` · 상한 ${row.upper}`} {row.unit}
    </>
  );
}

export function FatPrechecks({ writable }: WriteProps) {
  const [, setParams] = useSearchParams();
  function setSavedStatus(status: string) {
    const next = new URLSearchParams(state.params);
    next.set("tab", "saved");
    next.set("check_status", status);
    next.delete("page");
    setParams(next);
  }
  const state = useFatFilters(),
    mutation = useMutation();
  const view = state.params.get("tab") === "saved" ? "saved" : "candidates";
  const [editing, setEditing] = useState<Candidate | Check | null>(null);
  const [retry, setRetry] = useState(0);
  const params = {
    ...state.query,
    item: state.params.get("item"),
    equipment_type: state.params.get("equipment_type"),
    source_fat_id: state.params.get("source_fat_id"),
  };
  const candidates = useProcessData<Page<Candidate>>(
    "/fat/prechecks/candidates",
    params,
    (mutation.refresh + retry) * 2 + (view === "saved" ? 1 : 0),
  );
  const checks = useProcessData<
    Page<Check> & { summary?: { open: number; done: number } }
  >(
    "/fat/prechecks",
    {
      ...params,
      assignee: state.params.get("assignee"),
      check_status: state.params.get("check_status"),
    },
    (mutation.refresh + retry) * 2 + (view === "saved" ? 1 : 0),
  );
  const response = view === "saved" ? checks : candidates;
  const context = state.params.toString();
  const [editContext, setEditContext] = useState("");
  function edit(row: Candidate | Check) {
    setEditing(row);
    setEditContext(context);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing || editContext !== context) return;
    const form = new FormData(e.currentTarget);
    const common = { assignee: form.get("assignee"), note: form.get("note") };
    void mutation.save(async () => {
      if ("id" in editing)
        await workspaceRequest(`/fat/prechecks/${editing.id}`, {}, "PUT", {
          ...common,
          status: form.get("status"),
          version: editing.version,
        });
      else
        await workspaceRequest("/fat/prechecks", {}, "POST", {
          ...common,
          project_id: editing.project_id,
          item: editing.item,
          source_fat_id: editing.source_fat_id,
          standard_revision_id: editing.standard_revision_id,
        });
      setEditing(null);
    });
  }
  return (
    <div className="purchase-workbench precheck-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">PRECHECK WORKSPACE</span>
          <h2>실패했던 항목부터, 다음 시험 전에 확인하세요.</h2>
          <p>
            실패 시험과 현재 적용 가능한 승인 품질기준을 연결한 점검 후보입니다.
          </p>
        </div>
        <ClipboardCheck size={44} aria-hidden="true" />
      </header>
      <div className="alarm-summary">
        <button
          aria-pressed={view === "candidates"}
          onClick={() => state.set("tab", "candidates")}
        >
          <span>등록할 점검 후보</span>
          <strong>
            {candidates?.data?.total ?? "—"}
            <small> 건</small>
          </strong>
          <small>실패 근거와 기준을 확인하고 등록</small>
        </button>
        {(
          [
            ["open", "미확인 점검"],
            ["done", "확인 완료"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            aria-pressed={
              view === "saved" && state.params.get("check_status") === key
            }
            onClick={() => setSavedStatus(key)}
          >
            <span>{label}</span>
            <strong>
              {checks?.data?.summary?.[key] ?? "—"}
              <small> 건</small>
            </strong>
            <small>
              {key === "open"
                ? "담당자와 확인 내용을 정리하세요"
                : "완료 기록과 적용 기준 확인"}
            </small>
          </button>
        ))}
      </div>
      <section className="panel">
        <h2>점검 범위 찾기</h2>
        <p className="muted">
          후보의 기간은 원 시험일, 저장된 점검의 기간은 등록일 기준입니다.
          미확인·완료 집계는 담당자 조건을 포함하며 상태 필터 적용 전 전체
          건수입니다.
        </p>
        <Filters state={state} showSyntheticToggle={false}>
          <Search state={state} name="item" label="시험 항목" />
          <Search
            state={state}
            name="equipment_type"
            label="프로젝트 설비 유형"
          />
          {view === "saved" && (
            <>
              <Search state={state} name="assignee" label="담당자 검색" />
              <label className="field">
                확인 상태 필터
                <select
                  value={state.params.get("check_status") ?? ""}
                  onChange={(e) => state.set("check_status", e.target.value)}
                >
                  <option value="">전체 상태</option>
                  <option value="open">미확인</option>
                  <option value="done">확인 완료</option>
                </select>
              </label>
            </>
          )}
        </Filters>
        {state.params.get("source_fat_id") && (
          <button onClick={() => state.set("source_fat_id", "")}>
            원 시험 조건 해제
          </button>
        )}
      </section>
      <nav className="tabs" aria-label="사전점검 보기">
        {[
          ["candidates", "점검 후보"],
          ["saved", "저장된 점검"],
        ].map(([key, label]) => (
          <button
            key={key}
            aria-pressed={view === key}
            onClick={() => state.set("tab", key)}
          >
            {label}
          </button>
        ))}
      </nav>
      {!(editing && editContext === context) && mutation.feedback}
      {editing && editContext === context && (
        <ProductionDialog
          title={`${editing.item} 점검`}
          close={() => setEditing(null)}
          editing={mutation.pending}
        >
          <div className="precheck-evidence">
            <section>
              <h3>원 시험에서 발생한 문제</h3>
              {evidence(editing)}
            </section>
            <section>
              <h3>확인할 품질기준</h3>
              {criterion(editing)}
            </section>
          </div>
          <form
            key={`${editing.source_fat_id}-${editing.standard_revision_id}`}
            onSubmit={submit}
          >
            <fieldset disabled={mutation.pending} className="precheck-form">
              <Field
                label="담당자"
                name="assignee"
                defaultValue={"id" in editing ? editing.assignee : ""}
                maxLength={200}
                required
              />
              <label className="field">
                확인 내용
                <textarea
                  name="note"
                  rows={5}
                  defaultValue={"id" in editing ? editing.note : ""}
                  maxLength={4000}
                  placeholder="확인한 조건, 측정값, 조치 내용과 남은 사항을 기록하세요."
                />
              </label>
              {"id" in editing && (
                <label className="field">
                  확인 상태
                  <select name="status" defaultValue={editing.status}>
                    <option value="open">미확인</option>
                    <option value="done">확인 완료</option>
                  </select>
                </label>
              )}
              <p className="muted">
                점검 완료는 FAT 합격 판정이 아닙니다. 재시험 결과는 FAT 결과
                화면에서 기록하세요.
              </p>
              <button className="primary">
                {mutation.pending ? "저장 중…" : "저장"}
              </button>
            </fieldset>
            {mutation.feedback}
          </form>
        </ProductionDialog>
      )}
      <section className="panel">
        <div className="panel-title">
          <h2>
            {view === "saved"
              ? "실행할 점검과 완료 기록"
              : "실패 근거가 있는 점검 후보"}
          </h2>
          <span className="muted">
            {view === "saved" ? "미확인 우선 · 최근 등록순" : "최근 시험순"}
          </span>
        </div>
        <LoadState response={response} />
        {response?.error && (
          <button onClick={() => setRetry((v) => v + 1)}>
            점검 다시 불러오기
          </button>
        )}
        {response?.data && !response.data.items.length && (
          <div className="precheck-empty">
            <ClipboardCheck size={32} />
            <h3>
              {view === "saved"
                ? "조회 조건에 맞는 점검이 없습니다"
                : "등록할 점검 후보가 없습니다"}
            </h3>
            <p>
              {view === "saved"
                ? "점검 후보에서 근거를 확인하고 담당자를 지정해 등록하세요."
                : "실패 시험과 적용 가능한 승인 품질기준이 있어야 후보가 표시됩니다. 이미 등록된 후보는 저장된 점검에서 확인하세요."}
            </p>
            <button
              onClick={() =>
                state.set("tab", view === "saved" ? "candidates" : "saved")
              }
            >
              {view === "saved" ? "점검 후보 보기" : "저장된 점검 보기"}
            </button>
          </div>
        )}
        <div className="precheck-list">
          {response?.data?.items.map((row) => {
            const check = "id" in row ? (row as Check) : null;
            return (
              <article
                className="precheck-card"
                key={`${row.source_fat_id}-${row.standard_revision_id}`}
              >
                <div className="panel-title">
                  <div>
                    <span className="muted">{projectLabel(row)}</span>
                    <h3>
                      {row.item} · {row.standard_name}
                    </h3>
                  </div>
                  <span
                    className={`precheck-status ${check?.status === "done" ? "done" : ""}`}
                  >
                    {check
                      ? check.status === "done"
                        ? "확인 완료"
                        : "미확인"
                      : "등록 전"}
                  </span>
                </div>
                <div className="precheck-evidence">
                  <section>
                    <h4>01 · 점검이 필요한 이유</h4>
                    {evidence(row)}
                  </section>
                  <section>
                    <h4>02 · 확인할 기준</h4>
                    {criterion(row)}
                  </section>
                </div>
                {check && (
                  <div className="precheck-record">
                    <strong>담당자 · {check.assignee}</strong>
                    <span>
                      {check.status === "done"
                        ? `확인 시각 · ${stamp(check.checked_at)}`
                        : "점검 후 확인 내용을 기록해 주세요."}
                    </span>
                    <p>{check.note || "아직 확인 내용이 없습니다."}</p>
                  </div>
                )}
                <footer>
                  <small>
                    {check
                      ? "등록 당시 품질기준을 보존합니다."
                      : "실패 이력 기반 후보 · 현재 고장 여부를 의미하지 않습니다."}
                  </small>
                  {writable && (
                    <button className="primary" onClick={() => edit(row)}>
                      {check ? "점검 수정" : "점검 목록에 추가"}
                    </button>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
        {response?.data && <Pager page={response.data} state={state} />}
      </section>
    </div>
  );
}
