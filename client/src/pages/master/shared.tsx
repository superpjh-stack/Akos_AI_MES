import {
  useContext,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router-dom";
import { Badge, ErrorBox, Loading, Head } from "../../components/common";
import {
  defaultFilters,
  WorkspacePageSize,
  workspaceRequest,
} from "../../workspace/api";
import type { Page } from "../../workspace/types";

export type MasterRow = {
  id: number;
  version: number;
  code: string;
  active: boolean;
  is_active_on?: boolean;
  is_current: boolean;
  is_synthetic: boolean;
};

export type Revision = MasterRow & {
  revision: number;
  approved_by: string | null;
};

type Filter = {
  key: string;
  label: string;
  type?: "date" | "number" | "active";
  options?: [string, string][];
};

export const activeFilter: Filter = {
  key: "active",
  label: "활성 여부",
  type: "active",
};
export const appliedFilter: Filter = {
  key: "applied_on",
  label: "적용 기준일",
  type: "date",
};

export function useMaster<T extends MasterRow>(
  kind: "codes" | "quality" | "standards",
) {
  const [params, setParams] = useSearchParams();
  const configuredSize = useContext(WorkspacePageSize);
  const [data, setData] = useState<Page<T>>();
  const [editing, edit] = useState<T | null | undefined>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [refresh, reload] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadError("");
    const query = new URLSearchParams(params);
    if (!query.has("page_size") && configuredSize !== defaultFilters.page_size)
      query.set("page_size", String(configuredSize));
    workspaceRequest<Page<T>>(`/master/${kind}`, Object.fromEntries(query))
      .then((result) => {
        if (live) setData(result);
      })
      .catch((reason: Error) => {
        if (live) setLoadError(reason.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [configuredSize, kind, params, refresh]);

  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (key !== "page") next.delete("page");
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  }

  function open(row: T | null | undefined) {
    setError("");
    setMessage("");
    edit(row);
  }

  async function mutate(
    path: string,
    method: string,
    body: unknown,
    success: string,
  ) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await workspaceRequest(`/master/${kind}${path}`, {}, method, body);
      edit(undefined);
      reload((count) => count + 1);
      setMessage(success);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function save(body: object, success: string) {
    return editing
      ? mutate(
          `/${editing.id}`,
          "PUT",
          { ...body, version: editing.version },
          success,
        )
      : mutate("", "POST", body, success);
  }

  function act(row: T, action: "approve" | "deactivate", success: string) {
    return mutate(
      `/${row.id}/${action}`,
      "POST",
      { version: row.version },
      success,
    );
  }

  return {
    params,
    filter,
    data,
    editing,
    open,
    busy,
    loading,
    loadError,
    error,
    message,
    save,
    act,
  };
}

export function MasterFrame<T extends MasterRow>({
  master,
  title,
  description,
  admin,
  filters,
  children,
  form,
  overview,
  syntheticSelect = false,
}: {
  master: ReturnType<typeof useMaster<T>>;
  title: string;
  description: string;
  admin: boolean;
  filters: Filter[];
  children: ReactNode;
  form: ReactNode;
  overview?: ReactNode;
  syntheticSelect?: boolean;
}) {
  const {
    data,
    params,
    filter,
    editing,
    open,
    busy,
    loading,
    loadError,
    error,
    message,
  } = master;
  return (
    <>
      <Head title={title} sub={description}>
        {admin && (
          <button disabled={busy} onClick={() => open(null)}>
            등록
          </button>
        )}
      </Head>
      {overview}
      <section className="workspace-filters" aria-label="조회 조건">
        {filters.map(({ key, label, type, options }) => (
          <label className="field" key={key}>
            {label}
            {type === "active" || options ? (
              <select
                value={params.get(key) ?? ""}
                onChange={(event) => filter(key, event.target.value)}
              >
                <option value="">전체</option>
                {(
                  options ?? [
                    ["true", "활성"],
                    ["false", "비활성"],
                  ]
                ).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type={type ?? "text"}
                min={type === "number" ? 1 : undefined}
                value={params.get(key) ?? ""}
                onChange={(event) => filter(key, event.target.value)}
              />
            )}
          </label>
        ))}
        {syntheticSelect ? (
          <label className="field">
            자료 범위
            <select
              value={
                params.get("include_synthetic") === "true" ? "all" : "real"
              }
              onChange={(e) =>
                filter(
                  "include_synthetic",
                  e.target.value === "all" ? "true" : "",
                )
              }
            >
              <option value="real">실제 기준</option>
              <option value="all">전체 · 테스트 기준 포함</option>
            </select>
          </label>
        ) : (
          <label className="workspace-synthetic">
            <input
              type="checkbox"
              checked={params.get("include_synthetic") === "true"}
              onChange={(event) =>
                filter("include_synthetic", event.target.checked ? "true" : "")
              }
            />
            가상 데이터 포함
          </label>
        )}
      </section>
      <ErrorBox message={error} />
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {admin && editing !== undefined && form}
      <ErrorBox message={loadError} />
      {loading ? (
        <Loading />
      ) : (
        !loadError &&
        (data?.items.length ? (
          children
        ) : (
          <p className="empty">조회 조건에 맞는 기록이 없습니다.</p>
        ))
      )}
      {!loading && !loadError && data && data.total > data.page_size && (
        <nav className="actions master-pages" aria-label="페이지">
          <button
            className="secondary"
            disabled={data.page <= 1}
            onClick={() => filter("page", String(data.page - 1))}
          >
            이전
          </button>
          <span>
            {data.page} / {Math.ceil(data.total / data.page_size)}
          </span>
          <button
            className="secondary"
            disabled={data.page * data.page_size >= data.total}
            onClick={() => filter("page", String(data.page + 1))}
          >
            다음
          </button>
        </nav>
      )}
    </>
  );
}

export function MasterForm({
  title,
  submit,
  submitLabel,
  close,
  busy,
  children,
}: {
  title: string;
  submit: (data: FormData) => void;
  submitLabel: string;
  close: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit(new FormData(event.currentTarget));
  }
  return (
    <form
      className="panel master-form"
      onSubmit={handleSubmit}
      aria-label={title}
    >
      <h2>{title}</h2>
      <fieldset disabled={busy}>
        {children}
        <div className="actions">
          <button type="submit">{submitLabel}</button>
          <button type="button" className="secondary" onClick={close}>
            취소
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export function Field({
  label,
  name,
  value,
  type = "text",
  required,
  readOnly,
  maxLength = 80,
}: {
  label: string;
  name: string;
  value?: number | string | null;
  type?: string;
  required?: boolean;
  readOnly?: boolean;
  maxLength?: number;
}) {
  return (
    <label className="field">
      {label}
      <input
        name={name}
        type={type}
        defaultValue={value ?? ""}
        step={type === "number" ? "any" : undefined}
        required={required}
        readOnly={readOnly}
        maxLength={maxLength}
      />
    </label>
  );
}

export function Status({ row }: { row: MasterRow }) {
  return (
    <>
      <Badge value={(row.is_active_on ?? row.active) ? "활성" : "비활성"} />
      {row.is_synthetic && <Badge value="가상 데이터" />}
    </>
  );
}

export const formText = (data: FormData, key: string) =>
  String(data.get(key) ?? "").trim();
export const optionalText = (data: FormData, key: string) =>
  formText(data, key) || null;
export const dateFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  dateStyle: "medium",
});
