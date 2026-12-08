import { useSearchParams } from "react-router-dom";
import { useFatFilters } from "../fat/shared";
import type { Page } from "../../workspace/types";

export type Area = "purchases" | "fat" | "process";
export const areas = {
  purchases: "발주",
  fat: "FAT 시험",
  process: "공정 실적",
};
export const labels: Record<string, string> = {
  id: "기록 ID",
  source_href: "원자료 경로",
  project_id: "프로젝트 ID",
  reference: "발주 번호",
  material: "자재",
  supplier: "공급사",
  quantity: "수량",
  unit: "단위",
  ordered_on: "발주일",
  needed_on: "필요일",
  promised_on: "약속일",
  status: "상태",
  is_synthetic: "가상 여부",
  item_code: "시험 항목",
  product_code: "제품 코드",
  standard: "시험 기준",
  tested_on: "시험일",
  result: "판정",
  previous_id: "이전 시험 ID",
  process_code: "공정 코드",
  part_code: "부품 코드",
  lot: "산출 LOT",
  hours: "작업시간",
  started_at: "시작 시각 (서울)",
  ended_at: "종료 시각 (서울)",
  is_rework: "재작업",
};
export type SourceRow = {
  source_href: string;
  id: number;
  project_id: number;
  is_synthetic: boolean;
  reference?: string;
  material?: string;
  supplier?: string;
  quantity?: string;
  unit?: string;
  ordered_on?: string;
  needed_on?: string;
  promised_on?: string | null;
  status?: string;
  item_code?: string;
  product_code?: string | null;
  standard?: string;
  tested_on?: string;
  result?: string;
  previous_id?: number | null;
  process_code?: string;
  part_code?: string | null;
  lot?: string | null;
  hours?: string;
  started_at?: string;
  ended_at?: string;
  is_rework?: boolean;
};
export type Preview = Page<SourceRow> & {
  fields: (keyof SourceRow)[];
  as_of: string;
  snapshot: string;
};
export function useDataFilters() {
  const state = useFatFilters();
  const [, setParams] = useSearchParams();
  const raw = state.params.get("area");
  const area: Area = raw === "fat" || raw === "process" ? raw : "purchases";
  function changeArea(value: string) {
    const next = new URLSearchParams(state.params);
    next.set("area", value);
    for (const key of ["metric", "fields", "page"]) next.delete(key);
    setParams(next);
  }
  return { ...state, area, changeArea };
}
export function Select({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Record<string, string>;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="field">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  );
}
export function AreaSelect({
  state,
}: {
  state: ReturnType<typeof useDataFilters>;
}) {
  return (
    <Select
      label="데이터 영역"
      options={areas}
      value={state.area}
      onChange={state.changeArea}
    />
  );
}
export const kindLabels: Record<string, string> = {
  receipt: "입고 LOT",
  usage: "자재 투입",
  process: "공정 실적",
  fat: "FAT 시험",
  document: "승인 문서",
};
