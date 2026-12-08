import { money, type Row } from "../../api";
import { Panel, Table } from "../../components/common";

export function Calculation({
  totals,
  draft,
  settings,
}: {
  totals: Row | null;
  draft: Row;
  settings: Row | null;
}) {
  const rate = (key: string) =>
    draft[key] == null && settings?.[key] == null
      ? "기준정보"
      : `${((draft[key] ?? settings?.[key]) * 100).toFixed(1)}%`;
  return (
    <Panel title="품목별 견적 산출">
      {totals && (
        <>
          <div className="padded">
            <p>
              양식 원가 {money(totals.formula_cost)} · 품목 합계{" "}
              {money(totals.items_total)} · NEGO {money(totals.nego_amount)}
            </p>
            <strong>견적 합계 {money(totals.total_amount)}</strong>
            <p>
              기업이윤율 {rate("profit_rate")} · 공과잡비율{" "}
              {rate("overhead_rate")} · 안전관리비{" "}
              {(draft.safety_applied ?? settings?.safety_applied)
                ? rate("safety_rate")
                : "미적용"}
            </p>
          </div>
          <Table
            rows={totals.items}
            columns={[
              ["name", "품목"],
              ["quantity", "대수"],
              ["material", "재료", (r) => money(r.subtotals?.material)],
              ["labor", "인건비", (r) => money(r.subtotals?.labor)],
              ["transport", "포장·운송", (r) => money(r.subtotals?.transport)],
              [
                "equipment",
                "장비 사용료",
                (r) => money(r.subtotals?.equipment),
              ],
              ["profit", "기업이윤", (r) => money(r.profit)],
              ["overhead", "공과잡비", (r) => money(r.overhead)],
              ["safety", "안전관리비", (r) => money(r.safety)],
              ["unit_price", "단가", (r) => money(r.unit_price)],
              ["amount", "금액", (r) => money(r.amount)],
            ]}
          />
        </>
      )}
    </Panel>
  );
}
