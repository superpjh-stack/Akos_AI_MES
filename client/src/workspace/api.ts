import { createContext, useContext } from "react";
import { useSearchParams } from "react-router-dom";
import { request } from "../api";
import type { Filters } from "./types";

export const defaultFilters: Filters = {
  project_id: null,
  start: null,
  end: null,
  include_synthetic: false,
  page: 1,
  page_size: 25,
};

function positiveInteger(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export const WorkspacePageSize = createContext(defaultFilters.page_size);

export function readFilters(
  params: URLSearchParams,
  configuredSize = defaultFilters.page_size,
): Filters {
  const pageSize = positiveInteger(params.get("page_size"));
  return {
    project_id: positiveInteger(params.get("project_id")),
    start: params.get("start") || null,
    end: params.get("end") || null,
    include_synthetic: params.get("include_synthetic") === "true",
    page: positiveInteger(params.get("page")) ?? defaultFilters.page,
    page_size: pageSize && pageSize <= 100 ? pageSize : configuredSize,
  };
}

type QueryFilters =
  | Partial<Filters>
  | Record<string, string | number | boolean | null | undefined>;

export function filterParams(filters: QueryFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  }
  return params;
}

export function workspaceRequest<T>(
  path: string,
  filters: QueryFilters = {},
  method = "GET",
  body?: unknown,
): Promise<T> {
  const query = filterParams(filters).toString();
  return request<T>(
    `/workspace${path}${query ? `?${query}` : ""}`,
    method,
    body,
  );
}

export function useWorkspaceFilters() {
  const [params, setParams] = useSearchParams();
  const value = readFilters(params, useContext(WorkspacePageSize));

  function update(next?: Filters) {
    const query = new URLSearchParams(params);
    for (const key of Object.keys(defaultFilters)) query.delete(key);
    if (next) {
      filterParams(next).forEach((item, key) => {
        if (
          key !== "page_size" ||
          params.has(key) ||
          next.page_size !== value.page_size
        )
          query.set(key, item);
      });
    }
    setParams(query);
  }

  return { value, onChange: update, onReset: () => update() };
}
