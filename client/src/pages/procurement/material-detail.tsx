import { Link } from "react-router-dom";
import { stamp } from "../fat/shared";
import { base, evidence, projectName, type ProjectRow } from "./shared";

export type Usage = {
  id: number;
  result_id: number;
  process_code: string;
  result_lot: string | null;
  quantity: string;
  started_at: string;
  cancelled_at: string | null;
};
export type Stock = ProjectRow & {
  id: number;
  order_id: number;
  order_reference: string;
  ordered_on: string;
  order_status: string;
  receipt_reference: string;
  received_on: string;
  recorded_by: string;
  lot: string;
  supplier: string;
  material: string;
  quantity: string;
  used: string;
  remaining: string;
  unit: string;
  usages: Usage[] | null;
};
export function usageLink(row: Stock, usage: Usage, synthetic: boolean) {
  return evidence(
    "/process/results",
    row,
    { tab: "results", record_id: String(usage.result_id) },
    synthetic,
  );
}
export function StockBalance({ row }: { row: Stock }) {
  const quantity = Number(row.quantity),
    used = Number(row.used);
  const percent =
    row.quantity != null &&
    row.used != null &&
    quantity > 0 &&
    Number.isFinite(used)
      ? Math.min(100, Math.max(0, (used / quantity) * 100))
      : null;
  return (
    <div className="material-balance">
      <dl>
        {[
          ["입고량", row.quantity],
          ["사용량", row.used],
          ["가용량", row.remaining],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value ?? "—"}
              <small> {row.unit}</small>
            </dd>
          </div>
        ))}
      </dl>
      {percent != null && (
        <div className="material-use-rate">
          <progress
            aria-label={`${row.lot} 사용률`}
            value={percent}
            max={100}
          />
          <span>사용 {Math.round(percent)}%</span>
        </div>
      )}
      <span className="material-quantity-description">
        입고 / 사용 / 가용: {row.quantity} / {row.used} / {row.remaining}{" "}
        {row.unit}
      </span>
    </div>
  );
}
export function MaterialDetail({
  row,
  synthetic,
}: {
  row: Stock;
  synthetic: boolean;
}) {
  const events = [
    {
      key: "order",
      date: row.ordered_on,
      title: "발주",
      detail: row.order_reference,
      href: evidence(
        base + "/orders",
        row,
        { record_id: String(row.order_id) },
        synthetic,
      ),
      timestamp: false,
      cancelled: false,
    },
    {
      key: "receipt",
      date: row.received_on,
      title: "LOT 입고",
      detail: `${row.receipt_reference} · ${row.quantity} ${row.unit} · ${row.recorded_by || "담당자 미수집"}`,
      timestamp: false,
      cancelled: false,
    },
    ...(row.usages || []).flatMap((u) => [
      {
        key: `use-${u.id}`,
        date: u.started_at,
        title: "공정 투입",
        detail: `${u.process_code} · 실적 #${u.result_id} · ${u.quantity} ${row.unit}${u.result_lot ? ` → 생산 LOT ${u.result_lot}` : " · 생산 LOT 미수집"}`,
        href: usageLink(row, u, synthetic),
        timestamp: true,
        cancelled: false,
      },
      ...(u.cancelled_at
        ? [
            {
              key: `cancel-${u.id}`,
              date: u.cancelled_at,
              title: "투입 취소",
              detail: `${u.process_code} · 실적 #${u.result_id} · ${u.quantity} ${row.unit} · 현재 사용량에서 제외`,
              href: usageLink(row, u, synthetic),
              timestamp: true,
              cancelled: true,
            },
          ]
        : []),
    ]),
  ].sort(
    (a, b) =>
      (a.date
        ? new Date(a.timestamp ? a.date : `${a.date}T00:00:00+09:00`).getTime()
        : Infinity) -
      (b.date
        ? new Date(b.timestamp ? b.date : `${b.date}T00:00:00+09:00`).getTime()
        : Infinity),
  );
  return (
    <div className="material-detail-content">
      <div className="material-detail-intro">
        <span>{projectName(row)}</span>
        <h3>{row.material}</h3>
        <p>
          {row.supplier} · 입고번호 {row.receipt_reference}
        </p>
      </div>
      <StockBalance row={row} />
      {row.order_status === "cancelled" && (
        <p className="production-notice">
          발주 잔량이 취소된 건입니다. 이미 입고된 LOT의 사용·가용 수량은 별도로
          관리됩니다.
        </p>
      )}
      <h3>발주부터 공정 사용까지</h3>
      <p className="production-muted">
        기록된 날짜순으로 표시합니다. 발주일·입고일에는 시각 정보가 없습니다.
        취소된 투입은 현재 사용량에서 제외됩니다.
      </p>
      <ol className="material-timeline">
        {events.map((event) => (
          <li key={event.key} className={event.cancelled ? "cancelled" : ""}>
            <div>
              <strong>{event.title}</strong>
              <time>
                {event.date
                  ? event.timestamp
                    ? stamp(event.date)
                    : event.date
                  : "일자 미수집"}
              </time>
            </div>
            {event.href ? (
              <Link to={event.href}>{event.detail}</Link>
            ) : (
              <p>{event.detail}</p>
            )}
          </li>
        ))}
      </ol>
      {!row.usages?.length && (
        <p className="material-no-usage">
          연결된 투입 없음 · 아직 이 LOT에 연결된 공정 사용 기록이 없습니다.
        </p>
      )}
      <div className="actions">
        <Link
          to={evidence("/process/history", row, { lot: row.lot }, synthetic)}
        >
          LOT 공정 이력 열기
        </Link>
        <Link
          to={evidence(
            base + "/orders",
            row,
            { record_id: String(row.order_id) },
            synthetic,
          )}
        >
          원본 발주 열기
        </Link>
      </div>
    </div>
  );
}
