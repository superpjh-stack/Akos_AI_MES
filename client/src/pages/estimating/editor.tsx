import { Plus, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import type { Row } from "../../api";
import { itemIssues } from "./automation-guide";
import { Panel } from "../../components/common";

type EditorProps = {
  draft: Row;
  change: (update: (value: Row) => void) => void;
  edit: boolean;
  working: boolean;
};

const categories = {
  material: "재료",
  labor: "인건비",
  transport: "포장 · 운송",
  equipment: "장비 사용",
};
export function QuoteConditions({
  draft: d,
  change,
  edit,
  working,
}: EditorProps) {
  return (
    <Panel title="견적 조건">
      <div className="form-grid padded">
        {[
          ["quote_no", "견적번호", "text"],
          ["delivery_days", "납품 소요일", "number"],
          ["validity_days", "유효일수", "number"],
          ["profit_rate", "기업이윤율 (0~1)", "number"],
          ["overhead_rate", "공과잡비율 (0~1)", "number"],
          ["nego_amount", "NEGO 금액 (원)", "number"],
        ].map(([key, label, type]) => (
          <label className="field" key={key}>
            <span>{label}</span>
            <input
              type={type}
              step="any"
              disabled={!edit || working}
              value={d[key] ?? ""}
              onChange={(e) =>
                change(
                  (v) =>
                    (v[key] =
                      type === "number"
                        ? e.target.value === ""
                          ? null
                          : Number(e.target.value)
                        : e.target.value),
                )
              }
            />
          </label>
        ))}
        <label className="check">
          <input
            type="checkbox"
            disabled={!edit || working}
            checked={d.safety_applied}
            onChange={(e) =>
              change((v) => (v.safety_applied = e.target.checked))
            }
          />
          안전관리비 적용
        </label>
        <label className="field form-wide">
          <span>비고</span>
          <textarea
            disabled={!edit || working}
            value={d.remarks || ""}
            onChange={(e) => change((v) => (v.remarks = e.target.value))}
          />
        </label>
      </div>
    </Panel>
  );
}

export function QuoteItems({
  draft: d,
  change,
  edit,
  working,
  codes,
  suggest,
}: EditorProps & {
  codes: Row | null;
  suggest?: (item: Row, index: number) => void;
}) {
  return (
    <>
      {d.items.map((item: Row, index: number) => (
        <Panel
          key={index}
          title={`품목 ${index + 1} · ${item.name || "제품명 미입력"}`}
          action={
            edit && (
              <button
                className="subtle"
                disabled={working}
                onClick={() => change((v) => v.items.splice(index, 1))}
              >
                품목 삭제
              </button>
            )
          }
        >
          {suggest && (
            <p className="padded production-muted">
              {itemIssues(item).length
                ? itemIssues(item).join(" · ")
                : "필수 입력 준비 완료 · 규격과 단가를 검토하세요."}
            </p>
          )}
          <div className="form-grid padded">
            {[
              ["name", "품목명"],
              ["quantity", "대수"],
              ["width_mm", "폭 (mm)"],
              ["length_mm", "길이 (mm)"],
              ["payload_ton", "하중 (ton)"],
            ].map(([key, label]) => (
              <label className="field" key={key}>
                <span>{label}</span>
                <input
                  disabled={!edit || working}
                  type={key === "name" ? "text" : "number"}
                  step="any"
                  value={item[key] ?? ""}
                  onChange={(e) =>
                    change(
                      (v) =>
                        (v.items[index][key] =
                          key === "name"
                            ? e.target.value
                            : e.target.value === ""
                              ? null
                              : Number(e.target.value)),
                    )
                  }
                />
              </label>
            ))}
            <label className="field">
              <span>장비 유형</span>
              <select
                disabled={!edit || working}
                value={item.equipment_type}
                onChange={(e) =>
                  change(
                    (v) => (v.items[index].equipment_type = e.target.value),
                  )
                }
              >
                {(codes?.equipment_type || [item.equipment_type]).map(
                  (x: string) => (
                    <option key={x}>{x}</option>
                  ),
                )}
              </select>
            </label>
          </div>
          <div className="table-wrap">
            <table className="edit-table">
              <thead>
                <tr>
                  <th>구분</th>
                  <th>품명 · 규격</th>
                  <th>수량</th>
                  <th>단가 (원)</th>
                  <th>견적 제외</th>
                  {edit && <th>삭제</th>}
                </tr>
              </thead>
              <tbody>
                {item.lines.map((line: Row, li: number) => (
                  <tr key={li}>
                    <td>
                      <select
                        aria-label={`품목 ${index + 1} 내역 ${li + 1} 구분`}
                        disabled={!edit || working}
                        value={line.category}
                        onChange={(e) =>
                          change(
                            (v) =>
                              (v.items[index].lines[li].category =
                                e.target.value),
                          )
                        }
                      >
                        {Object.entries(categories).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        aria-label={`품목 ${index + 1} 내역 ${li + 1} 품명`}
                        disabled={!edit || working}
                        value={line.name}
                        onChange={(e) =>
                          change(
                            (v) =>
                              (v.items[index].lines[li].name = e.target.value),
                          )
                        }
                      />
                      <input
                        aria-label={`품목 ${index + 1} 내역 ${li + 1} 규격`}
                        placeholder="규격"
                        disabled={!edit || working}
                        value={line.spec || ""}
                        onChange={(e) =>
                          change(
                            (v) =>
                              (v.items[index].lines[li].spec = e.target.value),
                          )
                        }
                      />
                      {line.category === "labor" && (
                        <select
                          aria-label={`품목 ${index + 1} 내역 ${li + 1} 공수 유형`}
                          disabled={!edit || working}
                          value={line.labor_kind || ""}
                          onChange={(e) =>
                            change(
                              (v) =>
                                (v.items[index].lines[li].labor_kind =
                                  e.target.value || null),
                            )
                          }
                        >
                          <option value="">공수 유형 미지정</option>
                          <option value="design">설계</option>
                          <option value="fabrication">제작</option>
                          <option value="assembly">조립</option>
                        </select>
                      )}
                    </td>
                    {["quantity", "unit_price"].map((key) => (
                      <td key={key}>
                        <input
                          aria-label={`품목 ${index + 1} 내역 ${li + 1} ${key === "quantity" ? "수량" : "단가"}`}
                          type="number"
                          min="0"
                          step={key === "quantity" ? "any" : "1"}
                          disabled={!edit || working}
                          value={line[key] ?? 0}
                          onChange={(e) =>
                            change(
                              (v) =>
                                (v.items[index].lines[li][key] = Number(
                                  e.target.value,
                                )),
                            )
                          }
                        />
                      </td>
                    ))}
                    <td>
                      <input
                        aria-label={`품목 ${index + 1} 내역 ${li + 1} 견적 제외`}
                        type="checkbox"
                        disabled={!edit || working}
                        checked={line.excluded || false}
                        onChange={(e) =>
                          change(
                            (v) =>
                              (v.items[index].lines[li].excluded =
                                e.target.checked),
                          )
                        }
                      />
                    </td>
                    {edit && (
                      <td>
                        <button
                          className="icon-button"
                          aria-label={`품목 ${index + 1} 내역 ${li + 1} 삭제`}
                          disabled={working}
                          onClick={() =>
                            change((v) => v.items[index].lines.splice(li, 1))
                          }
                        >
                          <Trash2 size={16} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {edit && (
            <div className="padded">
              <button
                className="secondary"
                disabled={working}
                onClick={() =>
                  change((v) =>
                    v.items[index].lines.push({
                      category: "material",
                      name: "",
                      quantity: 1,
                      unit_price: 0,
                      excluded: false,
                    }),
                  )
                }
              >
                <Plus size={16} />
                내역 추가
              </button>
              {suggest && (
                <button
                  type="button"
                  className="secondary"
                  disabled={working}
                  onClick={() => suggest(item, index)}
                >
                  유사 품목 내역 제안
                </button>
              )}
              {item.suggestion && (
                <p className="muted">
                  <Link to={`/projects/${item.suggestion.project_id}`}>
                    {item.suggestion.project_code} · {item.suggestion.item_name}
                  </Link>
                  {item.suggestion.is_synthetic ? " (가상 데이터)" : ""} ·
                  재료비 × {item.suggestion.material_factor} · 공수 ×{" "}
                  {item.suggestion.md_factor}
                </p>
              )}
            </div>
          )}
        </Panel>
      ))}
      {edit && (
        <button
          className="secondary full"
          disabled={working}
          onClick={() =>
            change((v) =>
              v.items.push({
                name: "새 품목",
                equipment_type: "기타",
                quantity: 1,
                lines: [],
              }),
            )
          }
        >
          <Plus size={18} />
          품목 추가
        </button>
      )}
    </>
  );
}
