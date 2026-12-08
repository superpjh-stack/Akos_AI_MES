import { useContext, useState } from "react";
import { WorkspacePagination } from "../../components/workspace";
import type { Page } from "../../workspace/types";
import { useProcessData } from "./shared";

import { WorkspacePageSize } from "../../workspace/api";

export type Reference = {
  id: number | string;
  label: string;
  unit?: string;
  process_code?: string;
};
export const referenceKinds = {
  plan_id: "plans",
  result_id: "results",
  receipt_id: "receipts",
  standard_id: "standards",
} as const;
export type ReferenceKind =
  (typeof referenceKinds)[keyof typeof referenceKinds];

export function ReferenceInput({
  kind,
  path,
  label,
  value,
  optional,
  emptyLabel = "선택",
  disabled,
  query,
  onChange,
}: {
  kind?: ReferenceKind;
  path?: string;
  label: string;
  value: string;
  optional?: boolean;
  emptyLabel?: string;
  disabled: boolean;
  query: Record<string, string | boolean>;
  onChange: (choice?: Reference) => void;
}) {
  const pageSize = useContext(WorkspacePageSize);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Reference>();
  const response = useProcessData<Page<Reference>>(
    disabled ? null : (path ?? `/process/references/${kind}`),
    { ...query, page, page_size: pageSize, search: search.trim() },
  );
  const data = response?.data;
  const options = data?.items ?? [];
  const outsidePage =
    !!value && !options.some((option) => String(option.id) === value);
  const stored = String(selected?.id) === value ? selected : undefined;
  const lookup = useProcessData<Page<Reference>>(
    path && !disabled && outsidePage && !stored ? path : null,
    { ...query, choice_id: value, page_size: 1 },
  );
  const labelOutsidePage =
    stored?.label ??
    lookup?.data?.items.find((option) => String(option.id) === value)?.label ??
    (kind ? `#${value} · 기존 연결` : undefined);
  return (
    <div className="process-reference">
      <label className="field">
        <span>{label}</span>
        <select
          value={value}
          required={!optional}
          disabled={disabled}
          onChange={(event) => {
            const choice = options.find(
              (option) => String(option.id) === event.target.value,
            );
            setSelected(choice);
            onChange(choice);
          }}
        >
          <option value="">{emptyLabel}</option>
          {outsidePage && labelOutsidePage && (
            <option value={value}>{labelOutsidePage}</option>
          )}
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {!disabled && (
        <>
          <label className="field">
            <span>{label} 검색</span>
            <input
              type="search"
              value={search}
              maxLength={150}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </label>
          {!response && <small role="status">선택 항목 조회 중…</small>}
          {response?.error && <small role="alert">{response.error}</small>}
          {data && data.total === 0 && (
            <small>선택 가능한 항목이 없습니다.</small>
          )}
          {data && data.total > data.page_size && (
            <div role="group" aria-label={`${label} 선택 항목`}>
              <WorkspacePagination {...data} onChange={setPage} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
