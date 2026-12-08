import { useRef, useState } from "react";
import { OrderBoard } from "./order-board";
import { projectName, type Order, type EditOrder } from "./shared";

export function OrderWorkbench({
  rows,
  context,
  writable,
  synthetic,
  open,
  reset,
}: {
  rows: Order[];
  context: string;
  writable: boolean;
  synthetic: boolean;
  open: (editor: EditOrder) => void;
  reset: () => void;
}) {
  const detailRef = useRef<HTMLElement>(null);
  const [selection, setSelection] = useState<{
    context: string;
    id: number | null;
  }>();
  const selected =
    selection?.context === context
      ? rows.find((r) => r.id === selection.id)
      : rows[0];
  if (!rows.length)
    return (
      <OrderBoard
        rows={rows}
        writable={writable}
        synthetic={synthetic}
        open={open}
        reset={reset}
      />
    );
  return (
    <div className="order-split-view">
      <div className="order-master" aria-label="발주 선택 목록">
        <div className="order-master-caption">
          <span>발주·자재</span>
          <span>납기·잔량</span>
        </div>
        {rows.map((row) => (
          <button
            key={row.id}
            className="order-master-row"
            aria-label={`${row.reference} 상세 보기`}
            aria-pressed={selected?.id === row.id}
            onClick={() => {
              setSelection({ context, id: row.id });
              if (window.matchMedia?.("(max-width: 1000px)").matches)
                detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
          >
            <div>
              <strong>{row.material || "자재 미확인"}</strong>
              <span>
                {row.reference} · {projectName(row)}
              </span>
              <small>{row.supplier || "공급사 미확인"}</small>
            </div>
            <div>
              <span
                className={`purchase-status ${["납기 초과", "지연 예상", "지연 입고"].includes(row.risk) ? "warning" : ""}`}
              >
                {row.status === "cancelled" ? "발주 취소" : row.risk}
              </span>
              <strong>
                {row.remaining} {row.unit}
              </strong>
              <small>필요 {row.needed_on}</small>
            </div>
          </button>
        ))}
      </div>
      <aside ref={detailRef} className="order-detail-pane" aria-label="선택한 발주 상세">
        <header>
          <div>
            <span className="purchase-eyebrow">ORDER DETAIL</span>
            <h3>
              {selected ? `${selected.reference} 상세` : "발주를 선택하세요"}
            </h3>
          </div>
          {selected && (
            <button
              className="secondary"
              onClick={() => setSelection({ context, id: null })}
            >
              상세 닫기
            </button>
          )}
        </header>
        {selected ? (
          <OrderBoard
            rows={[selected]}
            writable={writable}
            synthetic={synthetic}
            open={open}
            reset={reset}
          />
        ) : (
          <p className="muted">
            목록에서 발주를 선택하면 납기·수량·입고 이력을 확인할 수 있습니다.
          </p>
        )}
      </aside>
    </div>
  );
}
