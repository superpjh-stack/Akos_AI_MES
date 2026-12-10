import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Badge,
  ErrorBox,
  Loading,
  Panel,
  Table,
  useData,
} from "../../components/common";
import { WorkspacePagination } from "../../components/workspace";
import type { Row } from "../../api";

export type Page = {
  items: Row[];
  total: number;
  page: number;
  page_size?: number;
};

export function useEstimatingQuery() {
  const [params, setParams] = useSearchParams();
  const update = (
    changes: Record<string, string | number | boolean | null>,
    replace = false,
  ) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value == null || value === "" || value === false) next.delete(key);
      else next.set(key, String(value));
    }
    setParams(next, { replace });
  };
  return { params, update };
}

export function positive(value: string | null) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function SyntheticToggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      가상 데이터 포함
    </label>
  );
}

export function QuotePicker({
  title,
  status,
  onSelect,
  disabled,
  showSyntheticToggle = true,
  layout = "table",
}: {
  title: string;
  status?: string;
  onSelect?: (id: number) => void;
  disabled?: boolean;
  showSyntheticToggle?: boolean;
  layout?: "table" | "cards";
}) {
  const { params, update } = useEstimatingQuery();
  const q = params.get("quote_q") || "";
  const page = positive(params.get("quote_page")) || 1;
  const selected = positive(params.get("quote_id"));
  const synthetic = params.get("include_synthetic") === "true";
  const query = new URLSearchParams({ page: String(page), page_size: "5" });
  if (q) query.set("q", q);
  if (status) query.set("status", status);
  if (synthetic) query.set("include_synthetic", "true");
  const projectId = positive(params.get("project_id"));
  if (projectId) query.set("project_id", String(projectId));
  const quotes = useData<Page>(`/quotes?${query}`);
  return (
    <Panel title={title}>
      <div className="filter-bar">
        <label className="field">
          <span>견적 검색</span>
          <input
            type="search"
            autoFocus={layout === "cards"}
            value={q}
            placeholder="프로젝트 번호, 이름, 고객사"
            onChange={(e) =>
              update({ quote_q: e.target.value, quote_page: null }, true)
            }
          />
        </label>
        {showSyntheticToggle && (
          <SyntheticToggle
            checked={synthetic}
            onChange={(checked) =>
              update({
                include_synthetic: checked,
                quote_page: null,
                quote_id: checked ? selected : null,
              })
            }
          />
        )}
      </div>
      <ErrorBox message={quotes.error} />
      {quotes.error && (
        <button className="secondary" onClick={quotes.reload}>
          견적 목록 다시 불러오기
        </button>
      )}
      {quotes.busy ? (
        <Loading />
      ) : layout === "cards" ? (
        <div className="similar-quote-options">
          {(quotes.data?.items || []).map((r) => (
            <button
              key={r.id}
              type="button"
              disabled={disabled || r.id === selected}
              className={`similar-quote-option ${r.id === selected ? "selected" : ""}`}
              aria-label={r.id === selected ? "선택됨" : `견적 #${r.id} 선택`}
              onClick={() =>
                onSelect ? onSelect(r.id) : update({ quote_id: r.id })
              }
            >
              <span className="similar-quote-code">
                {r.project_code} · v{r.version}
              </span>
              <strong>{r.name}</strong>
              <span>{r.customer || "고객사 미등록"}</span>
              <span className="similar-quote-meta">
                <Badge value={r.status} />
                <Badge value={r.is_synthetic ? "샘플" : "실제"} />
                <span>
                  {r.id === selected ? "선택됨" : "이 견적으로 비교 →"}
                </span>
              </span>
            </button>
          ))}
          {!quotes.data?.items.length && !quotes.error && (
            <p className="empty">
              조회된 견적이 없습니다. 검색어 또는 상단의 샘플·프로젝트 선택을
              확인하세요.
            </p>
          )}
        </div>
      ) : (
        <Table
          paginate={false}
          rows={quotes.data?.items || []}
          columns={[
            ["project_code", "프로젝트"],
            ["name", "프로젝트명"],
            ["version", "개정", (r) => `v${r.version}`],
            ["status", "상태", (r) => <Badge value={r.status} />],
            [
              "data",
              "데이터",
              (r) => (r.is_synthetic ? <Badge value="가상" /> : "실제"),
            ],
            [
              "pick",
              "선택",
              (r) => (
                <button
                  type="button"
                  className="secondary"
                  disabled={disabled || r.id === selected}
                  onClick={() =>
                    onSelect ? onSelect(r.id) : update({ quote_id: r.id })
                  }
                >
                  {r.id === selected ? "선택됨" : `견적 #${r.id} 선택`}
                </button>
              ),
            ],
          ]}
        />
      )}
      {quotes.data && (
        <WorkspacePagination
          total={quotes.data.total}
          page={page}
          page_size={5}
          onChange={(next) => update({ quote_page: next })}
        />
      )}
    </Panel>
  );
}

export function ProjectPicker() {
  const { params, update } = useEstimatingQuery();
  const selected = positive(params.get("project_id"));
  const [open, setOpen] = useState(false);
  return (
    <div className="padded">
      <div className="actions">
        <button
          type="button"
          className="secondary"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          프로젝트 검색
        </button>
        {selected && (
          <>
            <Link to={`/projects/${selected}`}>프로젝트 #{selected}</Link>
            <button
              type="button"
              className="subtle"
              onClick={() =>
                update({ project_id: null, page: null, analysis_page: null })
              }
            >
              전체 프로젝트
            </button>
          </>
        )}
      </div>
      {open && (
        <ProjectChoices
          onSelect={(id) => {
            update({ project_id: id, page: null, analysis_page: null });
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

function ProjectChoices({ onSelect }: { onSelect: (id: number) => void }) {
  const { params, update } = useEstimatingQuery();
  const q = params.get("project_q") || "";
  const page = positive(params.get("project_page")) || 1;
  const synthetic = params.get("include_synthetic") === "true";
  const query = new URLSearchParams({
    page: String(page),
    size: "5",
    synthetic: synthetic ? "all" : "real",
    summary: "true",
  });
  if (q) query.set("q", q);
  const data = useData<Page>(`/projects?${query}`);
  return (
    <>
      <label className="field">
        <span>프로젝트 번호, 이름, 고객사</span>
        <input
          type="search"
          value={q}
          onChange={(e) =>
            update({ project_q: e.target.value, project_page: null }, true)
          }
        />
      </label>
      <ErrorBox message={data.error} />
      {data.busy ? (
        <Loading />
      ) : (
        <Table
          paginate={false}
          rows={data.data?.items || []}
          columns={[
            ["project_code", "프로젝트"],
            ["name", "프로젝트명"],
            [
              "data",
              "데이터",
              (r) => (r.is_synthetic ? <Badge value="가상" /> : "실제"),
            ],
            [
              "pick",
              "선택",
              (r) => (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => onSelect(r.id)}
                >
                  {r.project_code} 선택
                </button>
              ),
            ],
          ]}
        />
      )}
      {data.data && (
        <WorkspacePagination
          total={data.data.total}
          page={page}
          page_size={5}
          onChange={(next) => update({ project_page: next })}
        />
      )}
    </>
  );
}
