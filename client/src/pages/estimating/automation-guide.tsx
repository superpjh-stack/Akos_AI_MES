import { Link } from "react-router-dom";
import { money, type Row } from "../../api";
import { Table } from "../../components/common";
import { ProductionDialog } from "../dashboard/production-detail";
export function itemIssues(item: Row): string[] {
  const issues = [];
  if (!item.name?.trim()) issues.push("품목명 입력");
  if (!item.equipment_type) issues.push("설비 유형 선택");
  if (!(item.quantity > 0)) issues.push("대수는 0보다 크게 입력");
  if (!item.lines?.length) issues.push("내역 추가 또는 AI 제안 확인");
  for (const [index, line] of (item.lines || []).entries()) {
    if (!line.name?.trim()) issues.push(`내역 ${index + 1} 품명 입력`);
    if (line.quantity == null || line.quantity < 0)
      issues.push(`내역 ${index + 1} 수량 확인`);
    if (line.unit_price == null || line.unit_price < 0)
      issues.push(`내역 ${index + 1} 단가 확인`);
  }
  return issues;
}
export function SuggestionPreview({
  proposal,
  item,
  apply,
  close,
}: {
  proposal: Row;
  item: Row;
  apply: () => void;
  close: () => void;
}) {
  const basis = proposal.basis;
  return (
    <ProductionDialog
      title={`${item.name || "선택 품목"} · AI 제안 검토`}
      close={close}
    >
      <p>
        아래 내역을 검토한 후 적용하세요. 기존 내역 {item.lines?.length || 0}
        건이 제안 내역 {proposal.lines.length}건으로 교체됩니다.
      </p>
      {basis && (
        <section className="production-notice">
          <p>
            참고 프로젝트:{" "}
            <Link to={`/projects/${basis.project_id}`}>
              {basis.project_code} · {basis.item_name}
            </Link>
            {basis.is_synthetic ? " · 가상 자료" : ""}
          </p>
          <p>
            재료비 보정 × {basis.material_factor ?? "미확인"} · 공수 보정 ×{" "}
            {basis.md_factor ?? "미확인"}
          </p>
        </section>
      )}
      <Table
        paginate={false}
        rows={proposal.lines}
        columns={[
          ["name", "품명"],
          ["spec", "규격"],
          ["quantity", "수량"],
          ["unit_price", "단가", (r) => money(r.unit_price)],
          [
            "category",
            "구분",
            (r) =>
              ({
                material: "재료",
                labor: "인건비",
                transport: "운송",
                equipment: "장비",
              })[r.category as "material"] || r.category,
          ],
        ]}
      />
      <p className="production-muted">
        제안은 참고용 초기값입니다. 실제 규격·수량·단가를 확인하고 필요하면 적용
        후 수정하세요.
      </p>
      <div className="actions">
        <button className="primary" onClick={apply}>
          검토한 제안 적용
        </button>
        <button className="secondary" onClick={close}>
          기존 입력 유지
        </button>
      </div>
    </ProductionDialog>
  );
}
