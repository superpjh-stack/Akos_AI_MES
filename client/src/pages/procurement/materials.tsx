import { useRef, useState } from "react";
import { Boxes } from "lucide-react";
import type { Page } from "../../workspace/types";
import { Filters, Pager, Search, useFatFilters } from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import { base, projectName } from "./shared";
import { MaterialDetail, type Stock } from "./material-detail";

export function ProcurementMaterials() {
  const state = useFatFilters();
  const detailRef = useRef<HTMLElement>(null);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<{
    id: number;
    context: string;
  } | null>(null);
  const context = state.params.toString();
  const response = useProcessData<Page<Stock>>(
    base + "/material-history",
    {
      ...state.query,
      lot: state.params.get("lot"),
      material: state.params.get("material"),
      supplier: state.params.get("supplier"),
      record_id: state.params.get("record_id"),
      receipt_id: state.params.get("receipt_id"),
    },
    retry,
    true,
  );
  const data = response?.data;
  const detail =
    selected?.context === context
      ? (data?.items.find((row) => row.id === selected.id) ?? data?.items[0])
      : data?.items[0];
  return (
    <div className="material-workbench purchase-workbench">
      <header className="order-compact-header">
        <div>
          <span className="purchase-eyebrow">MATERIAL TRACEABILITY</span>
          <h2>입고 LOT {data ? data.total.toLocaleString() : "—"}건</h2>
          <p>가용 수량을 확인하고, 선택한 LOT의 사용처를 바로 추적하세요.</p>
        </div>
        <button className="secondary" onClick={() => setRetry((n) => n + 1)}>
          새로고침
        </button>
      </header>
      <section className="material-search">
        <div className="purchase-section-heading">
          <h2>어떤 자재를 찾으시나요?</h2>
          <p>LOT·자재·공급사를 검색하세요. 조회 기간은 입고일 기준입니다.</p>
        </div>
        <div className="workspace-filters">
          <Search state={state} name="lot" label="입고 LOT" />
          <Search state={state} name="material" label="자재 검색" />
          <Search state={state} name="supplier" label="공급사 검색" />
        </div>
        <Filters
          state={state}
          domain="procurement"
          showSyntheticToggle={false}
        />
        {(state.params.get("record_id") || state.params.get("receipt_id")) && (
          <div className="material-scope">
            <span>연결된 이력만 조회 중</span>
            {state.params.get("record_id") && (
              <button
                className="secondary"
                onClick={() => state.set("record_id", "")}
              >
                발주 범위 해제
              </button>
            )}
            {state.params.get("receipt_id") && (
              <button
                className="secondary"
                onClick={() => state.set("receipt_id", "")}
              >
                입고 범위 해제
              </button>
            )}
          </div>
        )}
      </section>
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRetry((n) => n + 1)}>
          자재 이력 다시 불러오기
        </button>
      )}
      {data && (
        <section className="material-results">
          <div className="material-results-heading">
            <h2>LOT 입고·사용 이력</h2>
            <span>
              조회 {data.total}건 · 현재 페이지 {data.items.length}건
            </span>
          </div>
          <p className="production-muted">
            가용량은 입고량에서 취소되지 않은 공정 투입량을 뺀 값입니다. 서로
            다른 단위의 수량은 합산하지 않습니다.
          </p>
          {!data.items.length ? (
            <div className="purchase-empty">
              <Boxes size={32} />
              <h3>조건에 해당하는 입고 LOT가 없습니다.</h3>
              <p>
                LOT 이름이나 입고 기간을 확인하세요. 발주가 등록되어 있어도 입고
                전이면 표시되지 않습니다.
              </p>
              <button className="secondary" onClick={state.reset}>
                조회 조건 초기화
              </button>
            </div>
          ) : (
            <div className="order-split-view material-split-view">
              <div className="order-master" aria-label="입고 LOT 선택 목록">
                <div className="order-master-caption">
                  <span>자재·입고 LOT</span>
                  <span>가용량·입고일</span>
                </div>
                {data.items.map((row) => (
                  <button
                    key={row.id}
                    className="order-master-row"
                    aria-label={`${row.lot} 전체 이력 보기`}
                    aria-pressed={detail?.id === row.id}
                    onClick={() => {
                      setSelected({ id: row.id, context });
                      if (window.matchMedia?.("(max-width: 1000px)").matches)
                        detailRef.current?.scrollIntoView({
                          behavior: "smooth",
                          block: "start",
                        });
                    }}
                  >
                    <div>
                      <strong>{row.material || "자재 미수집"}</strong>
                      <span>
                        {row.lot} · {row.receipt_reference}
                      </span>
                      <small>
                        {projectName(row)} · {row.supplier || "공급사 미수집"}
                      </small>
                    </div>
                    <div>
                      <strong>
                        {row.remaining ?? "—"} {row.unit}
                      </strong>
                      <span
                        className={`purchase-status ${Number(row.remaining) < 0 ? "warning" : ""}`}
                      >
                        {row.remaining == null
                          ? "가용량 미수집"
                          : Number(row.remaining) < 0
                            ? "수량 확인 필요"
                            : Number(row.remaining) === 0
                              ? "가용량 없음"
                              : "가용 재고 있음"}
                      </span>
                      <small>{row.received_on || "입고일 미수집"}</small>
                    </div>
                  </button>
                ))}
              </div>
              <aside
                ref={detailRef}
                className="order-detail-pane"
                aria-label="선택한 LOT 상세"
              >
                {detail && (
                  <>
                    <header>
                      <div>
                        <span className="purchase-eyebrow">LOT HISTORY</span>
                        <h3>{detail.lot} · 자재 이력</h3>
                      </div>
                    </header>
                    <MaterialDetail
                      row={detail}
                      synthetic={state.query.include_synthetic}
                    />
                  </>
                )}
              </aside>
            </div>
          )}
          <Pager page={data} state={state} />
        </section>
      )}
    </div>
  );
}
