import type { ReactNode } from "react";
import { ArrowRight, PackageCheck, Truck, AlertTriangle } from "lucide-react";
import { Link } from "react-router-dom";
import {
  base,
  evidence,
  projectName,
  type EditOrder,
  type Order,
} from "./shared";

export function OrderPriorities({
  selected,
  select,
  total,
  actions,
}: {
  selected: string;
  select: (value: string) => void;
  total?: number;
  actions?: ReactNode;
}) {
  return (
    <>
      <header className="order-compact-header">
        <div>
          <span className="purchase-eyebrow">PURCHASE OPERATIONS</span>
          <h2>
            발주 현황{" "}
            <span>{total == null ? "—" : total.toLocaleString()}건</span>
          </h2>
          <p>납기를 확인하고, 선택한 발주의 입고·수정 작업을 처리하세요.</p>
        </div>
        <div className="order-header-actions">{actions}</div>
      </header>
      <details className="order-help">
        <summary>발주관리 사용 안내</summary>
        <p>
          필요일 기준으로 조회합니다. 목록에서 발주를 선택하면 상세가 열립니다.
          새 발주는 프로젝트를 선택한 뒤 등록하세요. 입고·사용 이력에서 LOT
          사용처를 확인할 수 있습니다.
        </p>
      </details>
      <nav className="purchase-priorities" aria-label="발주 업무 바로가기">
        {[
          ["", "전체 발주", "진행 상황 한눈에 보기"],
          ["납기 초과", "납기 초과", "공급사 일정 확인이 필요합니다"],
          ["지연 예상", "지연 예상", "필요일보다 늦은 약속일 확인"],
          ["납기 미확인", "약속일 미확인", "공급사 납기 답변을 등록하세요"],
        ].map(([value, label, hint]) => (
          <button
            key={value}
            aria-pressed={selected === value}
            onClick={() => select(value)}
          >
            <span>
              {value === "납기 초과" ? (
                <AlertTriangle size={19} />
              ) : (
                <Truck size={19} />
              )}
              {label}
            </span>
            <small>{hint}</small>
            <ArrowRight size={16} />
          </button>
        ))}
      </nav>
    </>
  );
}

export function OrderBoard({
  rows,
  writable,
  synthetic,
  open,
  reset,
}: {
  rows: Order[];
  writable: boolean;
  synthetic: boolean;
  open: (editor: EditOrder) => void;
  reset: () => void;
}) {
  if (!rows.length)
    return (
      <div className="purchase-empty">
        <PackageCheck size={32} />
        <h3>조건에 해당하는 발주가 없습니다.</h3>
        <p>검색 조건을 변경하거나 프로젝트를 선택해 새 발주를 등록하세요.</p>
        <button className="secondary" onClick={reset}>
          조회 조건 초기화
        </button>
      </div>
    );
  return (
    <div className="purchase-list">
      {rows.map((row) => {
        const total = Number(row.quantity),
          received = Number(row.received);
        const percent =
          total > 0 && Number.isFinite(received)
            ? Math.min(100, Math.max(0, (received / total) * 100))
            : null;
        const cancelled = row.status === "cancelled";
        const done = Number(row.remaining) === 0;
        const warning = ["납기 초과", "지연 예상", "지연 입고"].includes(
          row.risk,
        );
        return (
          <article
            className={`purchase-row ${warning ? "needs-attention" : ""}`}
            key={row.id}
            aria-label={`${row.reference} 발주`}
          >
            <div className="purchase-row-heading">
              <span className={`purchase-status ${warning ? "warning" : ""}`}>
                {cancelled ? "발주 취소" : row.risk || "납기 미확인"}
              </span>
              <span>
                {row.reference} · {projectName(row)}
              </span>
            </div>
            <div className="purchase-row-body">
              <div className="purchase-material">
                <h3>{row.material || "자재 미확인"}</h3>
                <p>{row.supplier || "공급사 미확인"}</p>
                <small>발주일 {row.ordered_on || "미확인"}</small>
              </div>
              <div className="purchase-balance">
                <div>
                  <span>입고 진행</span>
                  <strong>
                    {percent == null ? "미확인" : `${Math.round(percent)}%`}
                  </strong>
                </div>
                {percent != null && (
                  <progress
                    aria-label={`${row.reference} 입고 진행률`}
                    value={percent}
                    max={100}
                  />
                )}
                <p>
                  입고 {row.received ?? "—"} / 발주 {row.quantity ?? "—"}{" "}
                  {row.unit}
                </p>
                <strong>
                  {cancelled ? "취소 잔량" : "미입고 잔량"}{" "}
                  {row.remaining ?? "—"} {row.unit}
                </strong>
                {row.synthetic_receipts > 0 && (
                  <small>가상 입고 {row.synthetic_receipts}건 반영</small>
                )}
              </div>
              <dl className="purchase-dates">
                <dt>필요일</dt>
                <dd>{row.needed_on || "미확인"}</dd>
                <dt>공급사 약속일</dt>
                <dd>{row.promised_on || "약속일 미수집"}</dd>
                {row.delay_days != null && row.delay_days > 0 && (
                  <>
                    <dt>지연</dt>
                    <dd className="purchase-late">{row.delay_days}일</dd>
                  </>
                )}
                {row.last_received_on && (
                  <>
                    <dt>최종 입고</dt>
                    <dd>{row.last_received_on}</dd>
                  </>
                )}
              </dl>
            </div>
            <footer className="purchase-row-actions">
              <Link
                to={evidence(
                  base + "/materials",
                  row,
                  { record_id: String(row.id) },
                  synthetic,
                )}
              >
                입고·사용 이력
              </Link>
              <div>
                {cancelled ? (
                  <span>취소된 발주 · 입고 이력 조회 가능</span>
                ) : done ? (
                  <span>전량 입고 · 납기 실적 보존</span>
                ) : writable && row.status === "active" ? (
                  <>
                    <button
                      className="primary"
                      onClick={() => open({ action: "receipt", row })}
                    >
                      입고 등록
                    </button>
                    <button
                      className="secondary"
                      onClick={() => open({ action: "edit", row })}
                    >
                      발주 수정
                    </button>
                    <button
                      className="subtle"
                      onClick={() => open({ action: "cancel", row })}
                    >
                      잔량 취소
                    </button>
                  </>
                ) : (
                  <span>조회 전용</span>
                )}
              </div>
            </footer>
          </article>
        );
      })}
    </div>
  );
}
