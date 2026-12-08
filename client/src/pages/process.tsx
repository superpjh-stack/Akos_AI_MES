import { ConditionCards, ConditionEvidence } from "./process/condition-cards";
import { ClipboardList } from "lucide-react";
import { ProductionDialog } from "./dashboard/production-detail";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox } from "../components/common";
import { workspaceRequest } from "../workspace/api";
import type { Page } from "../workspace/types";
import {
  names,
  ProcessEditor,
  type Collection,
  type WorkRow,
} from "./process/editor";
import {
  ListPagination,
  LoadState,
  localDateTime,
  ProcessFilterBar,
  useProcessData,
  useProcessFilters,
} from "./process/shared";

export { ProcessHistory, ProcessAnalytics } from "./process/review";

const tabs = ["plans", "results", "material-usages"] as const;
const display = (value: unknown) => (value == null ? "미수집" : String(value));
const quantity = (value: unknown, unit: unknown) =>
  value == null
    ? "미수집"
    : `${Number(value).toLocaleString("ko-KR", {
        maximumFractionDigits: 8,
      })} ${unit ?? ""}`.trim();
const headings: Record<Collection, string[]> = {
  plans: [
    "계획 / 공정",
    "예정일",
    "계획 수량",
    "계획 공수",
    "담당 / 설비 / 부품",
    "상태",
  ],
  results: [
    "실적 / 계획",
    "시작 → 종료 (서울)",
    "완료 수량",
    "실적 공수",
    "담당 / 설비 / 부품",
    "생산 LOT",
    "상태",
  ],
  "material-usages": [
    "투입 / 실적",
    "입고 LOT",
    "발주 / 입고 번호",
    "투입량",
    "상태",
  ],
  conditions: [
    "항목 / 공정",
    "표준 개정",
    "적용일",
    "설정값",
    "허용 범위",
    "판정",
    "상태",
  ],
};

function lotLink(row: WorkRow) {
  return row.lot ? (
    <Link
      to={`/process/history?${new URLSearchParams({
        project_id: String(row.project_id),
        lot: String(row.lot),
        ...(row.is_synthetic ? { include_synthetic: "true" } : {}),
      })}`}
    >
      {row.lot}
    </Link>
  ) : (
    "미수집"
  );
}

function stateOf(row: WorkRow, ready: string) {
  if (row.cancelled_at) return "취소";
  if (row.superseded_at) return "이전 개정";
  return ready;
}

function cells(kind: Collection, row: WorkRow) {
  const assignment = [row.operator, row.equipment_code, row.part_code]
    .map(display)
    .join(" / ");
  const record = (
    <>
      <strong>#{row.id}</strong> {row.process_code}
      <small> · 프로젝트 #{row.project_id}</small>
    </>
  );
  if (kind === "plans")
    return [
      record,
      row.due_on,
      quantity(row.planned_quantity, row.unit),
      quantity(row.planned_hours, "h"),
      assignment,
      stateOf(row, row.approved ? "승인" : "계획"),
    ];
  if (kind === "results")
    return [
      <>
        {record}
        {row.plan_id ? <div>계획 #{row.plan_id}</div> : null}
      </>,
      <>
        {localDateTime.format(new Date(String(row.started_at)))}
        <br />
        {localDateTime.format(new Date(String(row.ended_at)))}
      </>,
      quantity(row.quantity, row.unit),
      quantity(row.hours, "h"),
      assignment,
      lotLink(row),
      stateOf(row, row.is_rework ? "재작업" : "완료"),
    ];
  if (kind === "material-usages")
    return [
      <>
        <strong>#{row.id}</strong> · 실적 #{row.result_id}
        <br />
        <small>프로젝트 #{row.project_id}</small>
      </>,
      lotLink(row),
      `${row.purchase_reference} / ${row.receipt_reference}`,
      quantity(row.quantity, row.unit),
      stateOf(row, "투입"),
    ];
  const outside =
    (row.lower != null && Number(row.value) < Number(row.lower)) ||
    (row.upper != null && Number(row.value) > Number(row.upper));
  return [
    <>
      <strong>{row.parameter}</strong>
      <br />
      <small>
        {row.process_code} · 프로젝트 #{row.project_id}
      </small>
    </>,
    `${row.standard_code} · 개정 ${row.standard_revision} (#${row.standard_id})`,
    row.applied_on,
    quantity(row.value, row.unit),
    `${display(row.lower)} ~ ${display(row.upper)}`,
    row.lower == null && row.upper == null
      ? "기준 미수집"
      : outside
        ? "범위 이탈"
        : "범위 내",
    `${stateOf(row, "현재")} · 개정 ${row.revision}`,
  ];
}

function ProcessTable({
  kind,
  writable,
  state,
}: {
  kind: Collection;
  writable: boolean;
  state: ReturnType<typeof useProcessFilters>;
}) {
  const [editing, setEditing] = useState<WorkRow | null | undefined>();
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [cancelRow, setCancelRow] = useState<WorkRow | null>(null);
  const [pending, setPending] = useState(false);
  const response = useProcessData<
    Page<WorkRow> & {
      summary?: {
        total: number;
        rework: number;
        unlinked: number;
        hours: number;
        current?: number;
        outside?: number;
        missing?: number;
      };
      quantities?: { unit: string; quantity: number }[];
    }
  >(
    `/process/${kind}`,
    {
      ...state.filters,
      record_id: state.params.get("record_id"),
      ...(kind === "conditions"
        ? {
            condition_status:
              state.params.get("condition_status") ??
              (state.params.get("record_id") ? null : "current"),
            condition_judgment: state.params.get("condition_judgment"),
          }
        : {}),
    },
    refresh,
  );
  const page = response?.data;
  const name = names[kind];
  function saved(message: string) {
    setEditing(undefined);
    setCancelRow(null);
    setRefresh((count) => count + 1);
    setError("");
    setNotice(message);
  }

  async function cancel(row: WorkRow) {
    setPending(true);
    setError("");
    try {
      await workspaceRequest(`/process/${kind}/${row.id}/cancel`, {}, "POST", {
        version: row.version,
      });
      saved("기록이 취소되었습니다.");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setPending(false);
    }
  }

  function conditionFilter(key: string, value: string) {
    const query = new URLSearchParams(state.params);
    query.set(key, value);
    if (key === "condition_judgment" && value)
      query.set("condition_status", "current");
    query.delete("page");
    query.delete("record_id");
    state.setParams(query);
  }
  return (
    <>
      {kind === "conditions" && (
        <>
          <div className="alarm-summary">
            <button
              onClick={() => {
                const q = new URLSearchParams(state.params);
                q.set("condition_status", "current");
                q.delete("condition_judgment");
                q.delete("record_id");
                q.delete("page");
                state.setParams(q);
              }}
            >
              <span>현재 조건</span>
              <strong>
                {page?.summary?.current ?? "—"}
                <small> 건</small>
              </strong>
              <small>취소·이전 개정 제외</small>
            </button>
            <button
              onClick={() => conditionFilter("condition_judgment", "outside")}
            >
              <span>현재 조건 중 범위 이탈</span>
              <strong>
                {page?.summary?.outside ?? "—"}
                <small> 건</small>
              </strong>
              <small>입력한 하한·상한과 비교</small>
            </button>
            <button
              onClick={() => conditionFilter("condition_judgment", "missing")}
            >
              <span>현재 조건 중 허용 범위 미입력</span>
              <strong>
                {page?.summary?.missing ?? "—"}
                <small> 건</small>
              </strong>
              <small>범위 판정에 필요한 값 확인</small>
            </button>
          </div>
          <section className="panel">
            <h2>작업 대상과 적용기간 찾기</h2>
            <p className="muted">
              요약은 상태·판정 필터 적용 전 현재 개정 기준입니다. ‘현재 개정’은
              취소되거나 대체되지 않은 기록이며, 실제 적용 여부는 적용일과 함께
              확인하세요.
            </p>
            <ProcessFilterBar
              state={state}
              showSyntheticToggle={false}
              hideLot
            />
            <div className="workspace-filters">
              <label className="field">
                개정 상태
                <select
                  value={
                    state.params.get("condition_status") ??
                    (state.params.get("record_id") ? "" : "current")
                  }
                  onChange={(e) =>
                    conditionFilter("condition_status", e.target.value)
                  }
                >
                  <option value="">전체 개정</option>
                  <option value="current">현재 개정</option>
                  <option value="previous">이전 개정</option>
                  <option value="cancelled">취소</option>
                </select>
              </label>
              <label className="field">
                범위 판정
                <select
                  value={state.params.get("condition_judgment") ?? ""}
                  onChange={(e) =>
                    conditionFilter("condition_judgment", e.target.value)
                  }
                >
                  <option value="">전체 판정</option>
                  <option value="outside">범위 이탈</option>
                  <option value="within">범위 내</option>
                  <option value="missing">허용 범위 미입력</option>
                </select>
              </label>
            </div>
            {state.params.get("record_id") && (
              <button
                onClick={() => {
                  const q = new URLSearchParams(state.params);
                  q.delete("record_id");
                  state.setParams(q);
                }}
              >
                단일 조건 조회 해제
              </button>
            )}
          </section>
        </>
      )}
      {kind === "results" && (
        <>
          <div className="alarm-summary">
            <article>
              <span>유효 작업 실적</span>
              <strong>
                {page?.summary?.total ?? "—"}
                <small> 건</small>
              </strong>
              <small>전체 검색 범위 · 취소 제외</small>
            </article>
            <article>
              <span>재작업 실적</span>
              <strong>
                {page?.summary?.rework ?? "—"}
                <small> 건</small>
              </strong>
              <small>재작업으로 등록한 기록</small>
            </article>
            <article>
              <span>계획 미연결</span>
              <strong>
                {page?.summary?.unlinked ?? "—"}
                <small> 건</small>
              </strong>
              <small>계획 연결 여부를 확인하세요</small>
            </article>
          </div>
          <div className="panel">
            <strong>완료 수량 · </strong>
            {page?.quantities
              ?.map((q) => quantity(q.quantity, q.unit))
              .join(" / ") || "—"}
            <span>　총 실적 공수 · {quantity(page?.summary?.hours, "h")}</span>
            <p className="muted">
              공수는 기록된 작업량이며 시작~종료 경과시간과 다를 수 있습니다.
            </p>
          </div>
        </>
      )}
      {kind !== "conditions" && (
        <section className="panel">
          <h2>조회 범위와 작업 찾기</h2>
          <p className="muted">
            계획은 예정일, 실적은 시작 시각, 자재 투입은 등록일 기준입니다.
          </p>
          <ProcessFilterBar state={state} showSyntheticToggle={false} />
        </section>
      )}
      {editing !== undefined && (
        <ProductionDialog
          title={`${name} ${editing ? (kind === "conditions" ? "개정" : "수정") : "등록"}`}
          editing
          close={() => setEditing(undefined)}
        >
          {kind === "conditions" && editing && (
            <div className="condition-before">
              <h3>개정 전 조건 · {editing.revision}차</h3>
              <p>
                {editing.parameter} · {editing.value} {editing.unit} / 하한{" "}
                {editing.lower ?? "미입력"} ~ 상한 {editing.upper ?? "미입력"}
              </p>
              <ConditionEvidence row={editing} />
              <p>
                저장하면 새 개정이 생성되고 기존 값은 이전 개정으로 보존됩니다.
              </p>
            </div>
          )}
          <ProcessEditor
            kind={kind}
            embedded
            guided={kind === "results" || kind === "conditions"}
            row={editing}
            projectId={state.filters.project_id}
            synthetic={state.filters.include_synthetic}
            dismiss={() => setEditing(undefined)}
            saved={() => saved("저장했습니다.")}
          />
        </ProductionDialog>
      )}
      <section className="panel" aria-label={name}>
        <div className="panel-title">
          <h2>{name}</h2>
          {writable && editing === undefined && (
            <button
              type="button"
              className="primary"
              onClick={() => {
                setNotice("");
                setEditing(null);
              }}
            >
              {name} 등록
            </button>
          )}
        </div>
        {notice && <p role="status">{notice}</p>}
        <ErrorBox message={error} />
        {cancelRow && (
          <div role="group" aria-label="취소 확인">
            <p>#{cancelRow.id} 기록을 취소하시겠습니까?</p>
            <button
              className="primary"
              onClick={() => void cancel(cancelRow)}
              disabled={pending}
            >
              취소 확정
            </button>
            <button
              className="secondary"
              onClick={() => setCancelRow(null)}
              disabled={pending}
            >
              닫기
            </button>
          </div>
        )}
        <LoadState response={response} />
        {response?.error && (
          <button onClick={() => setRefresh((v) => v + 1)}>
            다시 불러오기
          </button>
        )}
        {kind === "results" && page && (
          <div className="precheck-list">
            {page.items.map((row) => (
              <article key={row.id} className="precheck-card">
                <div className="panel-title">
                  <div>
                    <small>
                      실적 #{row.id} · 프로젝트 #{row.project_id}
                      {row.is_synthetic ? " · 가상" : ""}
                    </small>
                    <h3>
                      {row.process_code} · {display(row.operator)}
                    </h3>
                  </div>
                  <span className="precheck-status">
                    {stateOf(row, row.is_rework ? "재작업" : "완료")}
                  </span>
                </div>
                <div className="precheck-evidence">
                  <section>
                    <h4>생산 결과</h4>
                    <strong>
                      {quantity(row.quantity, row.unit)} ·{" "}
                      {quantity(row.hours, "h")}
                    </strong>
                    <p>생산 LOT · {lotLink(row)}</p>
                    <span>
                      {row.plan_id
                        ? `연결 계획 #${row.plan_id}`
                        : "계획 미연결 · 필요 시 수정에서 연결하세요"}
                    </span>
                  </section>
                  <section>
                    <h4>작업 정보</h4>
                    <p>
                      설비 · {display(row.equipment_code)} / 부품 ·{" "}
                      {display(row.part_code)}
                    </p>
                    <span>
                      {localDateTime.format(new Date(String(row.started_at)))} →{" "}
                      {localDateTime.format(new Date(String(row.ended_at)))}
                    </span>
                  </section>
                </div>
                <footer>
                  <small>
                    {row.cancelled_at
                      ? "취소된 기록은 요약 집계에서 제외됩니다."
                      : "기록을 수정하거나 생산 LOT를 눌러 이력을 확인하세요."}
                  </small>
                  {writable && !row.cancelled_at && (
                    <div className="actions">
                      <button
                        onClick={() => {
                          setNotice("");
                          setEditing(row);
                        }}
                        disabled={pending}
                      >
                        수정
                      </button>
                      <button
                        onClick={() => setCancelRow(row)}
                        disabled={pending}
                      >
                        취소
                      </button>
                    </div>
                  )}
                </footer>
              </article>
            ))}
            {!page.items.length && (
              <div className="precheck-empty">
                <h3>조회된 작업 실적이 없습니다</h3>
                <p>
                  조회 조건을 조정하거나 작업 실적 등록으로 완료 수량과 작업
                  시간을 기록하세요.
                </p>
              </div>
            )}
          </div>
        )}

        {kind !== "results" &&
          kind !== "conditions" &&
          page &&
          (page.items.length > 0 ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {headings[kind].map((heading) => (
                      <th key={heading} scope="col">
                        {heading}
                      </th>
                    ))}
                    {writable && <th scope="col">관리</th>}
                  </tr>
                </thead>
                <tbody>
                  {page.items.map((row) => (
                    <tr key={row.id}>
                      {cells(kind, row).map((cell, index) => (
                        <td key={index}>
                          {cell}
                          {index === 0 && row.is_synthetic && (
                            <small> · 가상</small>
                          )}
                        </td>
                      ))}
                      {writable && (
                        <td>
                          {!row.cancelled_at && !row.superseded_at && (
                            <>
                              <button
                                className="secondary"
                                onClick={() => {
                                  setNotice("");
                                  setEditing(row);
                                }}
                                disabled={editing !== undefined || pending}
                              >
                                수정
                              </button>
                              <button
                                className="secondary"
                                onClick={() => setCancelRow(row)}
                                disabled={editing !== undefined || pending}
                              >
                                취소
                              </button>
                            </>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty">
              조회된 {name}
              {kind === "material-usages" ? "가" : "이"} 없습니다.
            </p>
          ))}
        {kind === "conditions" && page && (
          <ConditionCards
            rows={page.items}
            writable={writable}
            busy={pending}
            edit={(row) => {
              setNotice("");
              setEditing(row);
            }}
            cancel={setCancelRow}
            previous={(id) => {
              state.setParams({
                record_id: id,
                include_synthetic: String(state.filters.include_synthetic),
              });
            }}
          />
        )}
        {page && <ListPagination page={page} state={state} />}
      </section>
    </>
  );
}

export function ProcessResults({ writable }: { writable: boolean }) {
  const state = useProcessFilters();
  const tab =
    tabs.find((entry) => entry === state.params.get("tab")) ?? "results";
  return (
    <div className="purchase-workbench process-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">PROCESS WORKSPACE</span>
          <h2>완료한 작업을 기록하고, 생산 흐름을 이어가세요.</h2>
          <p>
            계획 → 작업 실적 → 자재 투입을 연결해 수량과 LOT 이력을 관리합니다.
          </p>
        </div>
        <ClipboardList size={44} aria-hidden="true" />
      </header>
      <nav className="tabs" aria-label="공정 등록 업무">
        {tabs.map((entry) => (
          <button
            type="button"
            key={entry}
            className={entry === tab ? "selected" : ""}
            aria-pressed={entry === tab}
            onClick={() => {
              const query = new URLSearchParams(state.params);
              query.set("tab", entry);
              query.delete("page");
              query.delete("record_id");
              state.setParams(query);
            }}
          >
            {names[entry]}
          </button>
        ))}
      </nav>
      {state.params.get("record_id") && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const query = new URLSearchParams(state.params);
            query.delete("record_id");
            state.setParams(query);
          }}
        >
          #{state.params.get("record_id")} · 전체 기록 보기
        </button>
      )}
      <ProcessTable key={tab} kind={tab} writable={writable} state={state} />
    </div>
  );
}

export function ProcessConditions({ writable }: { writable: boolean }) {
  const state = useProcessFilters();
  return (
    <div className="purchase-workbench conditions-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">WORK CONDITIONS</span>
          <h2>작업 전 조건을 확인하고, 변경은 근거와 함께 남기세요.</h2>
          <p>설정값과 허용 범위, 승인 작업표준을 한곳에서 확인합니다.</p>
        </div>
        <ClipboardList size={44} aria-hidden="true" />
      </header>
      <ProcessTable kind="conditions" writable={writable} state={state} />
    </div>
  );
}
