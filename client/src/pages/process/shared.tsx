import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ApiRequestError } from "../../api";
import { ErrorBox } from "../../components/common";
import {
  WorkspaceFilters,
  WorkspacePagination,
} from "../../components/workspace";
import {
  filterParams,
  useWorkspaceFilters,
  workspaceRequest,
} from "../../workspace/api";
import type { Filters, Page } from "../../workspace/types";

const assignments = {
  process_code: "공정 코드",
  operator: "작업자",
  equipment_code: "설비 코드",
  part_code: "부품 코드",
  lot: "LOT",
};
type AssignmentKey = keyof typeof assignments;
export type ProcessFilters = Filters & Partial<Record<AssignmentKey, string>>;
type Query = Record<string, boolean | string | number | null | undefined>;

export function useProcessFilters() {
  const controls = useWorkspaceFilters();
  const [params, setParams] = useSearchParams();
  const assignmentFilters = Object.fromEntries(
    Object.keys(assignments).map((key) => [key, params.get(key) || undefined]),
  );
  const filters: ProcessFilters = {
    ...controls.value,
    ...assignmentFilters,
    ...(params.get("plan_id")
      ? { plan_id: Number(params.get("plan_id")) }
      : {}),
  };
  return { controls, filters, params, setParams };
}

export function ProcessFilterBar({
  state,
  hideLot = false,
  showSyntheticToggle = true,
}: {
  state: ReturnType<typeof useProcessFilters>;
  hideLot?: boolean;
  showSyntheticToggle?: boolean;
}) {
  const { controls, params, setParams } = state;
  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    setParams(next);
  }
  return (
    <>
      <WorkspaceFilters
        {...controls}
        showSyntheticToggle={showSyntheticToggle}
        onReset={() => {
          const tab = params.get("tab");
          setParams(tab ? { tab } : {});
        }}
      />
      <div className="workspace-filters">
        {Object.entries(assignments)
          .filter(([key]) => !hideLot || key !== "lot")
          .map(([key, label]) => (
            <label className="field" key={key}>
              <span>{label}</span>
              <input
                type="search"
                value={params.get(key) ?? ""}
                onChange={(event) => update(key, event.target.value)}
              />
            </label>
          ))}
      </div>
    </>
  );
}

export function useProcessData<T>(
  path: string | null,
  filters: Query | ProcessFilters = {},
  refresh = 0,
  retainDuringRefresh = false,
) {
  const query = filterParams(filters).toString();
  const key = JSON.stringify([
    path,
    query,
    retainDuringRefresh ? null : refresh,
  ]);
  const [response, setResponse] = useState<{
    key: string;
    data?: T;
    error?: string;
  }>();
  useEffect(() => {
    if (!path) return;
    let active = true;
    workspaceRequest<T>(path, Object.fromEntries(new URLSearchParams(query)))
      .then((data) => {
        if (active) setResponse({ key, data });
      })
      .catch((error: Error) => {
        if (!active) return;
        const transient =
          !(error instanceof ApiRequestError) ||
          error.status >= 500 ||
          error.status === 408 ||
          error.status === 429;
        setResponse((previous) => ({
          key,
          data:
            retainDuringRefresh && transient && previous?.key === key
              ? previous.data
              : undefined,
          error: error.message,
        }));
      });
    return () => {
      active = false;
    };
  }, [path, query, key, refresh, retainDuringRefresh]);
  return response?.key === key ? response : undefined;
}

export function LoadState({ response }: { response?: { error?: string } }) {
  return response ? (
    <ErrorBox message={response.error || ""} />
  ) : (
    <p role="status">조회 중…</p>
  );
}

export function ListPagination({
  page,
  state,
}: {
  page: Page<unknown>;
  state: ReturnType<typeof useProcessFilters>;
}) {
  return (
    <WorkspacePagination
      {...page}
      onChange={(value) =>
        state.controls.onChange({ ...state.controls.value, page: value })
      }
    />
  );
}

export const localDateTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  dateStyle: "medium",
  timeStyle: "short",
});

export function toLocalInput(value: string) {
  if (!value) return "";
  const instant = new Date(value);
  instant.setTime(instant.getTime() + 9 * 60 * 60 * 1000);
  const fraction = value.match(/\.([0-9]+)/)?.[1];
  return instant.toISOString().slice(0, 19) + (fraction ? `.${fraction}` : "");
}
