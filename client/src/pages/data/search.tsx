import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search, Files } from "lucide-react";
import type { Page } from "../../workspace/types";
import { Filters, Pager } from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import { ProductionDialog } from "../dashboard/production-detail";
import { kindLabels, Select, useDataFilters } from "./shared";
import { categories } from "./document-queue";

function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const needles = [
    ...new Set(terms.filter(Boolean).map((term) => term.toLocaleLowerCase())),
  ].sort((a, b) => b.length - a.length);
  const lowered = text.toLocaleLowerCase();
  const parts: ReactNode[] = [];
  let offset = 0;
  while (offset < text.length && needles.length) {
    let start = text.length,
      found = "";
    for (const term of needles) {
      const at = lowered.indexOf(term, offset);
      if (at >= 0 && at < start) {
        start = at;
        found = term;
      }
    }
    if (!found) break;
    if (start > offset) parts.push(text.slice(offset, start));
    parts.push(
      <mark key={start}>{text.slice(start, start + found.length)}</mark>,
    );
    offset = start + found.length;
  }
  parts.push(text.slice(offset));
  return <>{parts}</>;
}
type Hit = {
  id: number;
  kind: string;
  project_code: string;
  is_synthetic: boolean;
  day: string;
  label: string;
  description: string;
  href: string;
};
export function SearchView({
  state,
}: {
  state: ReturnType<typeof useDataFilters>;
}) {
  const [, setParams] = useSearchParams();
  const appliedQ = state.params.get("q") ?? "",
    appliedLot = state.params.get("lot") ?? "";
  const [query, setQuery] = useState(appliedQ),
    [lot, setLot] = useState(appliedLot);
  const [retry, setRetry] = useState(0);
  const [layout, setLayout] = useState("cards");
  const [selected, setSelected] = useState<{
    key: string;
    context: string;
  } | null>(null);
  const kind = state.params.get("kind") ?? "",
    context = state.params.toString();
  useEffect(() => {
    setQuery(appliedQ);
    setLot(appliedLot);
  }, [appliedQ, appliedLot]);
  const response = useProcessData<Page<Hit>>(
    "/data/search",
    {
      ...state.query,
      kind,
      category: state.params.get("category"),
      lot: appliedLot,
      q: appliedQ,
    },
    retry,
  );
  const data = response?.data;
  const detail =
    selected?.context === context
      ? data?.items.find(
          (row) => `${row.kind}:${row.id}:${row.href}` === selected.key,
        )
      : undefined;
  function submit(event: FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams(state.params);
    for (const [key, value] of [
      ["q", query.trim()],
      ["lot", lot.trim()],
    ]) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete("page");
    setParams(next);
    setRetry((n) => n + 1);
  }
  function changeKind(value: string) {
    const next = new URLSearchParams(state.params);
    if (value) next.set("kind", value);
    else next.delete("kind");
    if (value !== "document") next.delete("category");
    next.delete("page");
    setParams(next);
  }
  function category(value: string) {
    const next = new URLSearchParams(state.params);
    if (value) {
      next.set("category", value);
      next.set("kind", "document");
    } else next.delete("category");
    next.delete("page");
    setParams(next);
  }
  function remove(keys: string[]) {
    const next = new URLSearchParams(state.params);
    keys.forEach((key) => next.delete(key));
    next.delete("page");
    setParams(next);
  }
  const conditions = [
    ["q", "키워드", appliedQ],
    ["lot", "LOT", appliedLot],
    [
      "project_id",
      "프로젝트",
      state.params.get("project_id")
        ? `#${state.params.get("project_id")}`
        : "",
    ],
    ["start", "시작일", state.params.get("start")],
    ["end", "종료일", state.params.get("end")],
    ["kind", "유형", kindLabels[kind] ?? ""],
    ["category", "분류", state.params.get("category")],
  ].filter(([, , value]) => value);
  const terms = [appliedQ, appliedLot];
  const explanation = (row: Hit) =>
    row.kind === "document"
      ? "현행 승인 문서의 검수된 본문에서 찾은 내용입니다. 원본의 해당 위치와 대조하세요."
      : row.kind === "fat"
        ? "LOT 조건에서는 동일 프로젝트의 제품·부품 코드 연결을 조회합니다. 특정 LOT의 직접 시험 결과인지 원본에서 확인하세요."
        : "등록된 업무 기록과 입고·생산 LOT 연결을 바탕으로 조회합니다.";
  return (
    <div className="purchase-workbench data-search-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">DATA EXPLORER</span>
          <h2>찾는 자료에서, 확인할 근거까지.</h2>
          <p>
            입고·자재 투입·공정·FAT 기록과 현행 승인 문서를 함께 찾아보세요.
          </p>
        </div>
        <Files size={46} aria-hidden="true" />
      </header>
      <section className="history-search">
        <h2>키워드 또는 LOT로 찾기</h2>
        <form onSubmit={submit}>
          <label className="field">
            키워드
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="자재명, 공정명, 시험 항목, 문서 내용"
              maxLength={100}
            />
          </label>
          <label className="field">
            LOT
            <input
              type="search"
              value={lot}
              onChange={(e) => setLot(e.target.value)}
              placeholder="입고 또는 생산 LOT"
              maxLength={100}
            />
          </label>
          <button className="primary">
            <Search size={18} />
            자료 조회
          </button>
        </form>
        <p>
          입력 후 자료 조회를 누르세요. 키워드와 LOT를 함께 입력하면 두 조건을
          모두 적용합니다.
        </p>
        {(query !== appliedQ || lot !== appliedLot) && (
          <p role="status">입력한 검색어가 아직 결과에 적용되지 않았습니다.</p>
        )}
      </section>
      <nav className="tabs" aria-label="조회 자료 유형">
        {Object.entries({ "": "전체 자료", ...kindLabels }).map(
          ([key, label]) => (
            <button
              key={key}
              aria-pressed={kind === key}
              onClick={() => changeKind(key)}
            >
              {label}
            </button>
          ),
        )}
      </nav>
      <section className="panel">
        <h2>조회 범위 좁히기</h2>
        <p className="muted">
          기간은 원자료 유형별 기준일에 적용됩니다. 문서 분류를 선택하면 현행
          승인 문서만 조회합니다.
        </p>
        <Filters state={state} showSyntheticToggle={false}>
          <Select
            label="원자료 유형"
            options={{ "": "전체", ...kindLabels }}
            value={kind}
            onChange={changeKind}
          />
          <Select
            label="문서 분류"
            value={state.params.get("category") ?? ""}
            onChange={category}
            options={Object.fromEntries([
              ["", "전체"],
              ...categories.map((c) => [c, c]),
            ])}
          />
        </Filters>
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>업무 기록 및 현행 승인 문서</h2>
          <strong>
            {data
              ? `검색 결과 ${data.total.toLocaleString("ko-KR")}건`
              : "조회 중"}
          </strong>
        </div>
        <p className="muted">
          적용 검색어 · {appliedQ || "전체 키워드"} / LOT ·{" "}
          {appliedLot || "전체"}
          {state.query.include_synthetic ? " · 샘플·가상 자료 포함" : ""}
        </p>
        <div className="search-condition-chips" aria-label="적용 검색 조건">
          {conditions.map(([key, label, value]) => (
            <button
              key={key}
              aria-label={`${label} ${value} 조건 해제`}
              onClick={() =>
                remove(key === "kind" ? ["kind", "category"] : [key!])
              }
            >
              {label} · {value} <span aria-hidden="true">×</span>
            </button>
          ))}
          {conditions.length > 0 && (
            <button
              onClick={() =>
                remove([
                  "q",
                  "lot",
                  "project_id",
                  "start",
                  "end",
                  "kind",
                  "category",
                ])
              }
            >
              검색 조건 전체 해제
            </button>
          )}
        </div>
        <nav className="tabs" aria-label="검색 결과 보기">
          <button
            aria-pressed={layout === "cards"}
            onClick={() => setLayout("cards")}
          >
            카드 보기
          </button>
          <button
            aria-pressed={layout === "list"}
            onClick={() => setLayout("list")}
          >
            간결한 목록
          </button>
        </nav>
        <LoadState response={response} />
        {response?.error && (
          <button onClick={() => setRetry((n) => n + 1)}>자료 다시 조회</button>
        )}
        {data && (
          <>
            <div
              className={`data-search-results ${layout === "list" ? "compact" : ""}`}
            >
              {data.items.map((row) => (
                <article
                  key={`${row.kind}:${row.id}:${row.href}`}
                  className="data-search-card"
                >
                  <div>
                    <span className="precheck-status">
                      {kindLabels[row.kind] ?? row.kind}
                    </span>
                    <small>
                      <b>{row.project_code}</b> · 기준일 {row.day}
                      {row.is_synthetic ? " · 가상" : ""}
                    </small>
                  </div>
                  <h3>
                    <Link to={row.href}>
                      <Highlight text={row.label} terms={terms} />
                    </Link>
                  </h3>
                  <p className="data-search-description">
                    <Highlight
                      text={
                        row.description ||
                        "표시할 설명이 없습니다. 원본 기록을 확인하세요."
                      }
                      terms={terms}
                    />
                  </p>
                  <footer>
                    <small>
                      {row.kind === "document"
                        ? "현행 승인 문서 본문"
                        : "등록된 업무 기록"}
                    </small>
                    <Link
                      className="primary search-source-link"
                      to={row.href}
                      aria-label={`${row.label} 원본 열기`}
                    >
                      원본 열기
                    </Link>
                    <button
                      onClick={() =>
                        setSelected({
                          key: `${row.kind}:${row.id}:${row.href}`,
                          context,
                        })
                      }
                    >
                      내용·연결 근거 확인
                    </button>
                  </footer>
                </article>
              ))}
            </div>
            {!data.items.length && (
              <div className="precheck-empty">
                <Search size={30} />
                <h3>조건에 해당하는 기록이 없습니다.</h3>
                <p>
                  검색어를 줄이거나 프로젝트·기간·자료 종류를 변경하세요. 미승인
                  문서는 데이터 통합관리의 검수·처리함에서 확인할 수 있습니다.
                </p>
                <div className="actions">
                  {(state.query.start || state.query.end) && (
                    <button onClick={() => remove(["start", "end"])}>
                      기간 제한 없이 찾기
                    </button>
                  )}
                  {(kind || state.params.get("category")) && (
                    <button onClick={() => remove(["kind", "category"])}>
                      모든 자료 유형에서 찾기
                    </button>
                  )}
                  {appliedQ && appliedLot && (
                    <button onClick={() => remove(["q"])}>
                      LOT만으로 찾기
                    </button>
                  )}
                  {data.total > 0 && (
                    <button onClick={() => remove(["page"])}>
                      첫 페이지로 이동
                    </button>
                  )}
                </div>
                <Link to="/data/integration?view=kinds">검수·처리함 열기</Link>
              </div>
            )}
            <Pager page={data} state={state} />
          </>
        )}
      </section>
      {detail && (
        <ProductionDialog
          title={`${kindLabels[detail.kind]} · 조회 상세`}
          close={() => setSelected(null)}
        >
          <h3>{detail.label}</h3>
          <p>
            {detail.project_code} · 기준일 {detail.day}
            {detail.is_synthetic ? " · 가상" : ""}
          </p>
          <section className="panel">
            <h3>조회된 내용</h3>
            <p className="data-search-description">
              <Highlight
                text={detail.description || "표시할 설명이 없습니다."}
                terms={terms}
              />
            </p>
          </section>
          <p>{explanation(detail)}</p>
          <p className="muted">
            이 화면은 원자료의 요약입니다. 문서 본문은 일부만 표시될 수 있으므로
            전체 내용은 원본에서 확인하세요.
          </p>
          <Link className="primary" to={detail.href}>
            원본 기록 열기
          </Link>
        </ProductionDialog>
      )}
    </div>
  );
}
