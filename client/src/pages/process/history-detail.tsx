import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { ProductionDialog } from "../dashboard/production-detail";
import { localDateTime } from "./shared";
export type Snapshot = Record<
  string,
  string | number | boolean | null | undefined
>;
export type HistoryEvent = {
  id: string;
  entity_id: number;
  project_id: number;
  occurred_at: string;
  actor: string;
  action: string;
  before: Snapshot | null;
  after: Snapshot;
  is_synthetic: boolean;
};
export const actionLabels: Record<string, string> = {
  "receipt.created": "LOT 입고",
  "process.plans.created": "계획 등록",
  "process.plans.updated": "계획 수정",
  "process.plans.cancelled": "계획 취소",
  "process.results.created": "실적 등록",
  "process.results.updated": "실적 수정",
  "process.results.cancelled": "실적 취소",
  "process.conditions.created": "조건 등록",
  "process.conditions.revised": "조건 개정",
  "process.conditions.cancelled": "조건 취소",
  "process.material-usages.created": "자재 투입",
  "process.material-usages.updated": "투입 수정",
  "process.material-usages.cancelled": "투입 취소",
};
const labels: Record<string, string> = {
  approved: "계획 승인",
  applied_on: "적용일",
  cancelled_at: "취소 시각",
  due_on: "예정일",
  ended_at: "작업 종료",
  equipment_code: "설비",
  hours: "실적 공수",
  is_rework: "재작업",
  lot: "LOT",
  lower: "하한",
  operator: "작업자",
  parameter: "관리 항목",
  part_code: "부품",
  plan_id: "계획 ID",
  planned_hours: "계획 공수",
  planned_quantity: "계획 수량",
  process_code: "공정",
  purchase_reference: "발주 번호",
  quantity: "수량",
  receipt_id: "입고 ID",
  receipt_reference: "입고 번호",
  result_id: "실적 ID",
  result_lot: "생산 LOT",
  revision: "개정",
  standard_id: "표준 ID",
  standard_revision: "표준 개정",
  started_at: "작업 시작",
  unit: "단위",
  upper: "상한",
  value: "설정값",
};
export function formatField(key: string, value: Snapshot[string]) {
  if (value == null || value === "") return "미수집";
  if (typeof value === "boolean") return value ? "예" : "아니요";
  if (key.endsWith("_at")) {
    const date = new Date(String(value));
    return Number.isNaN(date.getTime())
      ? String(value)
      : localDateTime.format(date);
  }
  return String(value);
}
export function eventTime(event: HistoryEvent) {
  if (event.action === "receipt.created")
    return new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      dateStyle: "medium",
    }).format(new Date(event.occurred_at));
  return formatField("occurred_at", event.occurred_at);
}
export function HistorySources({
  event,
  synthetic,
}: {
  event: HistoryEvent;
  synthetic: boolean;
}) {
  const data = event.after;
  const base = {
    project_id: String(event.project_id),
    ...(synthetic || event.is_synthetic ? { include_synthetic: "true" } : {}),
  };
  const link = (path: string, query: Record<string, string>) =>
    path + "?" + new URLSearchParams({ ...base, ...query });
  const kind = event.action.split(".")[1];
  const receiptId =
    event.action === "receipt.created" ? event.entity_id : data.receipt_id;
  return (
    <div className="history-sources">
      {receiptId != null && (
        <Link
          to={link("/procurement/materials", { receipt_id: String(receiptId) })}
        >
          입고·사용 이력
        </Link>
      )}
      {event.action.startsWith("process.") &&
        ["plans", "results", "material-usages"].includes(kind) && (
          <Link
            to={link("/process/results", {
              tab: kind,
              record_id: String(event.entity_id),
            })}
          >
            원본{" "}
            {kind === "plans"
              ? "계획"
              : kind === "results"
                ? "실적"
                : "자재 투입"}
          </Link>
        )}
      {kind === "conditions" && (
        <Link
          to={link("/process/conditions", {
            record_id: String(event.entity_id),
          })}
        >
          원본 작업조건
        </Link>
      )}
      {data.result_id != null && kind !== "results" && (
        <Link
          to={link("/process/results", {
            tab: "results",
            record_id: String(data.result_id),
          })}
        >
          연결 공정 실적
        </Link>
      )}
    </div>
  );
}
export function LotConnection({
  event,
  onLot,
}: {
  event: HistoryEvent;
  onLot: (lot: string) => void;
}) {
  const data = event.after;
  const isResult = event.action.startsWith("process.results.");
  const input = !isResult && data.lot ? String(data.lot) : null;
  const output = data.result_lot
    ? String(data.result_lot)
    : isResult && data.lot
      ? String(data.lot)
      : null;
  if (!input && !output)
    return (
      <p className="history-no-lot">이 기록에는 LOT 연결 정보가 없습니다.</p>
    );
  return (
    <div className="history-lot-flow">
      {input && (
        <div>
          <span>입고 LOT</span>
          <button onClick={() => onLot(input)}>{input}</button>
        </div>
      )}
      {input && output && <ArrowRight size={20} aria-label="연결" />}
      {output && (
        <div>
          <span>생산 LOT</span>
          <button onClick={() => onLot(output)}>{output}</button>
        </div>
      )}
      {input && !output && <small>생산 LOT 연결 정보 없음</small>}
    </div>
  );
}
export function HistoryChangePreview({ event }: { event: HistoryEvent }) {
  if (!event.before) return null;
  const priority = [
    "quantity",
    "value",
    "lower",
    "upper",
    "lot",
    "result_lot",
    "hours",
    "operator",
  ];
  const keys = [
    ...priority,
    ...Object.keys(labels).filter((key) => !priority.includes(key)),
  ];
  const changes = keys
    .filter((key) => event.before?.[key] !== event.after[key])
    .map((key) => [key, labels[key]]);
  return (
    <div className="history-change-preview">
      <strong>핵심 변경</strong>
      {changes.slice(0, 3).map(([key, label]) => (
        <p key={key}>
          <span>{label}</span> {formatField(key, event.before?.[key])} →{" "}
          <b>{formatField(key, event.after[key])}</b>
        </p>
      ))}
      {changes.length > 3 && (
        <small>외 {changes.length - 3}개 항목 · 변경 전후 비교에서 확인</small>
      )}
      {!changes.length && <p>표시 가능한 주요 항목의 변경이 없습니다.</p>}
    </div>
  );
}
export function HistoryDetail({
  event,
  synthetic,
  close,
}: {
  event: HistoryEvent;
  synthetic: boolean;
  close: () => void;
}) {
  const fields = Object.entries(labels).filter(([key]) =>
    event.before
      ? event.before[key] !== event.after[key]
      : event.after[key] != null,
  );
  return (
    <ProductionDialog
      title={`${actionLabels[event.action] || event.action} · 변경 상세`}
      close={close}
    >
      <p className="production-muted">
        프로젝트 #{event.project_id} · 기록 #{event.entity_id} ·{" "}
        {event.actor || "등록자 미수집"}
        {event.is_synthetic ? " · 가상" : ""}
      </p>
      <p>
        {event.action === "receipt.created" ? "입고일" : "기록 시각 (서울)"}{" "}
        {eventTime(event)}
      </p>
      <h3>{event.before ? "변경 전후 비교" : "등록된 내용"}</h3>
      {fields.length ? (
        <div className="table-wrap">
          <table className="history-change-table">
            <caption>이력 시점의 저장값</caption>
            <thead>
              <tr>
                <th>항목</th>
                {event.before && <th>변경 전</th>}
                <th>{event.before ? "변경 후" : "등록값"}</th>
              </tr>
            </thead>
            <tbody>
              {fields.map(([key, label]) => (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  {event.before && (
                    <td>{formatField(key, event.before[key])}</td>
                  )}
                  <td>{formatField(key, event.after[key])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>업무 값이 유지되었습니다.</p>
      )}
      <p className="production-muted">
        위 값은 이력 당시의 기록입니다. 원본 화면에는 현재 값이 표시됩니다.
      </p>
      <HistorySources event={event} synthetic={synthetic} />
    </ProductionDialog>
  );
}
