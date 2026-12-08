import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { ErrorBox } from "../../components/common";
import {
  WorkspaceFilters,
  WorkspacePagination,
} from "../../components/workspace";
import { useWorkspaceFilters } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import { ReferenceInput } from "../process/reference";
import { localDateTime } from "../process/shared";

export type WriteProps = { writable: boolean };
export function useFatFilters() {
  const controls = useWorkspaceFilters();
  const [params, setParams] = useSearchParams();
  function set(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    setParams(next);
  }
  return {
    controls,
    params,
    set,
    reset: () => setParams({}),
    query: controls.value,
  };
}
export type FilterState = ReturnType<typeof useFatFilters>;

export function Filters({
  state,
  domain = "fat",
  showSyntheticToggle = true,
  children,
}: {
  state: FilterState;
  domain?: "equipment" | "fat" | "procurement";
  showSyntheticToggle?: boolean;
  children?: ReactNode;
}) {
  const { query } = state;
  return (
    <>
      <WorkspaceFilters
        {...state.controls}
        showSyntheticToggle={showSyntheticToggle}
        onChange={(next) =>
          state.controls.onChange(
            query.include_synthetic && !next.include_synthetic
              ? { ...next, project_id: null }
              : next,
          )
        }
        onReset={state.reset}
        projectControl={
          <ReferenceInput
            key={String(query.include_synthetic)}
            path={`/${domain}/references/projects`}
            label="프로젝트"
            disabled={false}
            optional
            query={{ include_synthetic: query.include_synthetic }}
            value={String(query.project_id ?? "")}
            onChange={(choice) =>
              state.set("project_id", String(choice?.id ?? ""))
            }
          />
        }
      />
      {children && <div className="workspace-filters">{children}</div>}
    </>
  );
}

export function Field({
  label,
  ...props
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field">
      <span>{label}</span>
      <input {...props} />
    </label>
  );
}
export function Search({
  state,
  name,
  label,
}: {
  state: FilterState;
  name: string;
  label: string;
}) {
  return (
    <Field
      label={label}
      type="search"
      value={state.params.get(name) ?? ""}
      onChange={(e) => state.set(name, e.target.value)}
    />
  );
}
export function Pager({
  page,
  state,
}: {
  page: Page<unknown>;
  state: FilterState;
}) {
  return (
    <WorkspacePagination
      {...page}
      onChange={(p) => state.controls.onChange({ ...state.query, page: p })}
    />
  );
}
export function Grid<T>({
  rows,
  columns,
  empty,
}: {
  rows: T[];
  columns: [string, (row: T) => ReactNode][];
  empty: string;
}) {
  if (!rows.length) return <p className="empty">{empty}</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map(([title]) => (
              <th scope="col" key={title}>
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {columns.map(([title, render]) => (
                <td key={title}>{render(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export const stamp = (iso: string | null) =>
  iso ? localDateTime.format(new Date(iso)) : "—";
export const projectLabel = (r: {
  project_id: number;
  is_synthetic: boolean;
}) => `#${r.project_id}${r.is_synthetic ? " · 가상" : ""}`;
export function useMutation() {
  const [refresh, bump] = useState(0),
    [pending, setPending] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  async function save(work: () => Promise<void>, message = "저장했습니다.") {
    setPending(true);
    setError("");
    setNotice("");
    try {
      await work();
      bump((n) => n + 1);
      setNotice(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return {
    refresh,
    pending,
    save,
    feedback: (
      <>
        <ErrorBox message={error} />
        {notice && (
          <p role="status" aria-label="저장 결과">
            {notice}
          </p>
        )}
      </>
    ),
  };
}
export type Mutation = ReturnType<typeof useMutation>;
export function sourceLink(id: number, projectId: number, synthetic: boolean) {
  return `/fat/results?project_id=${projectId}&record_id=${id}${synthetic ? "&include_synthetic=true" : ""}`;
}
