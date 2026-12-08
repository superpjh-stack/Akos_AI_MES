import { useEffect, useRef, useState, type ReactNode } from "react";
import { RefreshCw, Search, X, Inbox } from "lucide-react";
import { request, type Row } from "../api";
export function useData<T = any>(path: string) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [revision, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError("");
    setData(null);
    request<T>(path)
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [path, revision]);
  return { data, error, busy, reload: () => refresh((x) => x + 1) };
}
export function Head({
  title,
  sub,
  children,
}: {
  title: string;
  sub: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      <div className="actions">{children}</div>
    </header>
  );
}
export function ErrorBox({ message }: { message: string }) {
  return message ? (
    <div className="notice error" role="alert">
      {message}
    </div>
  ) : null;
}
export function Loading() {
  return (
    <div className="loading" role="status">
      <RefreshCw size={18} /> 데이터를 불러오고 있습니다.
    </div>
  );
}
export function Badge({ value }: { value: unknown }) {
  const s = String(value ?? "미확인");
  return (
    <span
      className={`badge ${/FAIL|초과|지연|high/.test(s) ? "red" : /PASS|완료|confirmed|active|일정 내/.test(s) ? "green" : "neutral"}`}
    >
      {(
        {
          active: "진행 중",
          quote: "견적 중",
          done: "완료",
          draft: "작성 중",
          confirmed: "확정",
        } as Row
      )[s] || s}
    </span>
  );
}
export function Table({
  rows,
  columns,
  empty = "등록된 기록이 없습니다.",
  paginate = true,
}: {
  rows: Row[];
  columns: [string, string, ((r: Row) => ReactNode)?][];
  empty?: string;
  paginate?: boolean;
}) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [rows]);
  const size = 12,
    pages = Math.max(1, Math.ceil(rows.length / size));
  const visible = paginate ? rows.slice((page - 1) * size, page * size) : rows;
  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map(([key, title]) => (
                <th key={key}>{title}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => (
              <tr key={row.id ?? i}>
                {columns.map(([key, , render]) => (
                  <td key={key}>
                    {render ? render(row) : String(row[key] ?? "—")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <div className="empty">
            <Inbox size={28} />
            <strong>{empty}</strong>
            <span>등록된 실제 업무 데이터가 여기에 표시됩니다.</span>
          </div>
        )}
      </div>
      {paginate && rows.length > 0 && (
        <div className="pagination">
          <span>총 {rows.length.toLocaleString()}건</span>
          <div>
            <button
              className="subtle"
              disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              이전
            </button>{" "}
            {page} / {pages}{" "}
            <button
              className="subtle"
              disabled={page === pages}
              onClick={() => setPage((p) => p + 1)}
            >
              다음
            </button>
          </div>
        </div>
      )}
    </>
  );
}
export function Panel({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="panel">
      <div className="panel-title">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function Field({
  name,
  label,
  type = "text",
  value,
  options,
  required = true,
}: {
  name: string;
  label: string;
  type?: string;
  value?: any;
  options?: string[] | { value: string; label: string }[];
  required?: boolean;
}) {
  return (
    <label className="field">
      <span>
        {label}
        {required && <small> *</small>}
      </span>
      {options ? (
        <select name={name} defaultValue={value ?? ""} required={required}>
          <option value="">선택하세요</option>
          {options.map((o) =>
            typeof o === "string" ? (
              <option key={o}>{o}</option>
            ) : (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ),
          )}
        </select>
      ) : type === "textarea" ? (
        <textarea
          name={name}
          defaultValue={value}
          required={required}
          rows={3}
        />
      ) : (
        <input
          name={name}
          type={type}
          step={type === "number" ? "any" : undefined}
          defaultValue={value}
          required={required}
        />
      )}
    </label>
  );
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button className="icon-button" aria-label="닫기" onClick={onClose}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function RecordForm({
  children,
  onSave,
  onDone,
  submit = "저장",
}: {
  children: ReactNode;
  onSave: (data: Row) => Promise<unknown>;
  onDone: () => void;
  submit?: string;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const data = Object.fromEntries(new FormData(e.currentTarget));
        setBusy(true);
        setError("");
        try {
          await onSave(data);
          onDone();
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="form-grid">{children}</div>
      <ErrorBox message={error} />
      <div className="form-footer">
        <button className="primary" disabled={busy}>
          {busy ? "처리 중…" : submit}
        </button>
      </div>
    </form>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder = "프로젝트, 고객 검색",
}: {
  value: string;
  onChange: (s: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="search">
      <Search size={18} />
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
