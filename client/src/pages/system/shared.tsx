import { useSearchParams } from "react-router-dom";
import { WorkspacePagination } from "../../components/workspace";
import { useWorkspaceFilters } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import { ReferenceInput } from "../process/reference";

export const roles = {
  admin: "관리자",
  manager: "프로젝트 관리자",
  estimator: "견적 담당",
  buyer: "구매 담당",
  quality: "품질 담당",
  viewer: "조회자",
};

export const stamp = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(value))
    : "기록 없음";

export function ProjectChoice({
  label,
  value,
  synthetic,
  onChange,
  emptyLabel,
}: {
  label: string;
  value: number | null;
  synthetic: boolean;
  onChange: (value: number | null, label?: string) => void;
  emptyLabel?: string;
}) {
  return (
    <ReferenceInput
      path="/system/references/projects"
      label={label}
      value={value == null ? "" : String(value)}
      disabled={false}
      optional
      emptyLabel={emptyLabel}
      query={{ include_synthetic: synthetic }}
      onChange={(choice) =>
        onChange(choice ? Number(choice.id) : null, choice?.label)
      }
    />
  );
}

export function useSystemFilters() {
  const controls = useWorkspaceFilters();
  const [params, setParams] = useSearchParams();
  function update(change: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(change)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete("page");
    setParams(next);
  }
  return { controls, params, update, reset: () => setParams({}) };
}

export function SystemPager({
  data,
  controls,
}: {
  data: Page<unknown>;
  controls: ReturnType<typeof useWorkspaceFilters>;
}) {
  return (
    <WorkspacePagination
      {...data}
      onChange={(page) => controls.onChange({ ...controls.value, page })}
    />
  );
}
