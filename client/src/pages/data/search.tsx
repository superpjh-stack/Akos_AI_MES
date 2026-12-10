import { LibraryDemo } from "./library-demo";
import { sourceLabel } from "../documents";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import type { Page } from "../../workspace/types";
import { Filters, Pager } from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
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
  score?: number | null;
  source_location?: Record<string, any> | null;
  source_filename?: string | null;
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
  const appliedMode =
    state.params.get("mode") === "semantic" ? "semantic" : "keyword";
  const [mode, setMode] = useState(appliedMode);
  useEffect(() => setMode(appliedMode), [appliedMode]);
  const [query, setQuery] = useState(appliedQ),
    [lot, setLot] = useState(appliedLot);
  const [retry, setRetry] = useState(0);
  const [exportMessage, setExportMessage] = useState("");
  const [layout, setLayout] = useState("list");
  const previewRef = useRef<HTMLElement>(null);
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
      mode: appliedMode,
      sample_only: state.params.get("sample_only") === "true",
      category: state.params.get("category"),
      lot: appliedLot,
      q: appliedQ,
    },
    retry,
    true,
  );
  const data = response?.data;
  const detail =
    selected?.context === context
      ? data?.items.find(
          (row) => `${row.kind}:${row.id}:${row.href}` === selected.key,
        )
      : data?.items[0];
  useEffect(() => setExportMessage(""), [detail?.href, detail?.id, context]);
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
    next.set("mode", mode);
    if (mode === "semantic") next.set("kind", "document");
    next.delete("page");
    setParams(next);
    setRetry((n) => n + 1);
  }
  function changeKind(value: string) {
    const next = new URLSearchParams(state.params);
    if (value) next.set("kind", value);
    else next.delete("kind");
    if (value !== "document") {
      next.delete("category");
      next.delete("mode");
      setMode("keyword");
    }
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
  function sampleSearch(question: string) {
    setParams(
      new URLSearchParams({
        mode: "semantic",
        kind: "document",
        sample_only: "true",
        include_synthetic: "true",
        q: question,
      }),
    );
  }
  const conditions = [
    ["q", appliedMode === "semantic" ? "질문" : "키워드", appliedQ],
    [
      "sample_only",
      "자료 범위",
      state.params.get("sample_only") === "true" ? "샘플 프로젝트만" : "",
    ],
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
      <header className="order-compact-header">
        <div>
          <span className="purchase-eyebrow">PROJECT DATA SEARCH</span>
          <h2>견적의 근거가 되는 자료 찾기</h2>
          <p>프로젝트 문서와 업무 기록을 검색하고 원본까지 확인하세요.</p>
        </div>
        <Link
          className="secondary search-source-link"
          to={`/data/integration?${new URLSearchParams({ ...(state.query.project_id ? { project_id: String(state.query.project_id) } : {}), ...(state.query.include_synthetic ? { include_synthetic: "true" } : {}) })}`}
        >
          자료 등록·검수
        </Link>
      </header>
      <LibraryDemo search={sampleSearch} />
      <section className="history-search">
        <h2>어떤 자료가 필요하신가요?</h2>
        <div className="search-shortcuts" aria-label="견적 자료 빠른 조회">
          {["고객 요구사항", "견적·계약", "설계·BOM", "정산·회고"].map(
            (value) => (
              <button
                key={value}
                className="secondary"
                aria-pressed={state.params.get("category") === value}
                onClick={() => category(value)}
              >
                {value} 찾기
              </button>
            ),
          )}
        </div>
        <form onSubmit={submit}>
          <label className="field">
            검색 방식
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="keyword">키워드 · 업무 기록과 문서</option>
              <option value="semantic">AI 의미 검색 · 승인 문서</option>
            </select>
          </label>
          <label className="field">
            키워드
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                mode === "semantic"
                  ? "예: 2톤 금형을 들어 올리는 설비의 견적과 납기"
                  : "자재명, 공정명, 시험 항목, 문서 내용"
              }
              required={mode === "semantic"}
              minLength={mode === "semantic" ? 2 : undefined}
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
          {mode === "semantic"
            ? "찾고 싶은 내용을 문장으로 입력하세요. 권한이 있는 프로젝트의 현행 승인 문서를 검색 적합도순으로 찾습니다."
            : "입력 후 자료 조회를 누르세요. 키워드와 LOT를 함께 입력하면 두 조건을 모두 적용합니다."}
        </p>
        {(query !== appliedQ || lot !== appliedLot || mode !== appliedMode) && (
          <p role="status">입력한 검색어가 아직 결과에 적용되지 않았습니다.</p>
        )}
      </section>
      <div className="search-ai-entry">
        <div>
          <strong>저장된 원본과 개정 이력까지 확인하려면</strong>
          <p>
            프로젝트 자료실에서 원본·개정·검수 상태를 확인하세요. 이 화면의
            키워드·기간·LOT 조건은 전달되지 않습니다.
          </p>
        </div>
        <Link
          className="secondary search-source-link"
          to={
            state.query.project_id
              ? `/projects/${state.query.project_id}?tab=documents${state.query.include_synthetic ? "&include_synthetic=true" : ""}`
              : "/data/integration"
          }
        >
          {state.query.project_id
            ? "프로젝트 자료실에서 AI 검색"
            : "AI 검색할 프로젝트 선택"}
        </Link>
      </div>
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
        {appliedMode === "semantic" && (
          <p className="notice">
            AI 의미 검색 · 유사도순 후보 최대 30건입니다. 점수는 정확도 확률이
            아닙니다. 생성 답변이 아닌 의미·키워드·하중 단위 일치를 함께 반영한 원문 발췌를 보여주며 금액·단위는 원본에서
            확인하세요.
          </p>
        )}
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
                  "sample_only",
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
        {data && response?.error && (
          <p role="status">
            마지막 조회 결과입니다. 다시 조회해 최신 상태를 확인하세요.
          </p>
        )}
        {data && (
          <>
            <p className="muted">
              현재 페이지 {data.items.length}건 · 목록에서 내용을 확인한 뒤
              원본을 열 수 있습니다.
            </p>
            <div className="search-results-workspace">
              <div
                className={`data-search-results ${layout === "list" ? "compact" : ""}`}
              >
                {data.items.map((row) => (
                  <article
                    key={`${row.kind}:${row.id}:${row.href}`}
                    className={`data-search-card ${detail && `${detail.kind}:${detail.id}:${detail.href}` === `${row.kind}:${row.id}:${row.href}` ? "is-selected" : ""}`}
                  >
                    <div>
                      <span className="precheck-status">
                        {kindLabels[row.kind] ?? row.kind}
                      </span>
                      <small>
                        {row.score != null && (
                          <span>검색 적합도 {row.score.toFixed(3)} · </span>
                        )}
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
                        aria-pressed={
                          detail?.id === row.id &&
                          detail?.kind === row.kind &&
                          detail?.href === row.href
                        }
                        onClick={() => {
                          setSelected({
                            key: `${row.kind}:${row.id}:${row.href}`,
                            context,
                          });
                          if (
                            window.matchMedia?.("(max-width: 1000px)").matches
                          )
                            previewRef.current?.scrollIntoView({
                              behavior: "smooth",
                              block: "start",
                            });
                        }}
                      >
                        내용·연결 근거 확인
                      </button>
                    </footer>
                  </article>
                ))}
              </div>
              {data.items.length > 0 && (
                <aside
                  ref={previewRef}
                  className="order-detail-pane search-preview"
                  aria-label="검색 결과 내용·근거"
                >
                  <header>
                    <div>
                      <span className="purchase-eyebrow">SOURCE PREVIEW</span>
                      <h3>내용·연결 근거</h3>
                    </div>
                    {detail && (
                      <button
                        className="secondary"
                        onClick={() => setSelected({ key: "", context })}
                      >
                        미리보기 닫기
                      </button>
                    )}
                  </header>
                  {detail ? (
                    <>
                      <span className="precheck-status">
                        {kindLabels[detail.kind] ?? detail.kind}
                      </span>
                      <h3>{detail.label}</h3>
                      {detail.source_filename && (
                        <p>
                          <b>원본 파일</b> {detail.source_filename}
                        </p>
                      )}
                      {detail.source_location && (
                        <p>
                          <b>근거 위치</b> {sourceLabel(detail.source_location)}
                        </p>
                      )}
                      {detail.score != null && (
                        <p>
                          검색 적합도 {detail.score.toFixed(3)} · 확률이 아닌
                          비교 점수
                        </p>
                      )}
                      <p>
                        {detail.project_code} · 기준일 {detail.day}
                        {detail.is_synthetic ? " · 가상" : ""}
                      </p>
                      <section className="search-preview-content">
                        <h4>조회된 내용</h4>
                        <p className="data-search-description">
                          <Highlight
                            text={
                              detail.description || "표시할 설명이 없습니다."
                            }
                            terms={terms}
                          />
                        </p>
                      </section>
                      <p>{explanation(detail)}</p>
                      <p className="muted">
                        본문은 일부만 표시될 수 있습니다. 원본 기록에서 전체
                        내용과 정확한 위치를 확인하세요.
                      </p>
                      <Link
                        className="primary search-source-link"
                        to={detail.href}
                      >
                        원본 기록 열기
                      </Link>
                      <button className="secondary" onClick={() => {
                        const text = ["AKOS 검색 근거 발췌 · 전체 원문이 아닙니다", `프로젝트: ${detail.project_code}`, `자료: ${detail.label}`, `원본 파일: ${detail.source_filename || "업무 기록"}`, `위치: ${detail.source_location ? sourceLabel(detail.source_location) : "원본 확인"}`, `샘플 여부: ${detail.is_synthetic ? "가상 샘플 · 실무 사용 금지" : "실제 자료"}`, "", detail.description, "", `원본: ${window.location.origin}${detail.href}`].join("\n");
                        const url = URL.createObjectURL(new Blob([text], {type: "text/plain;charset=utf-8"}));
                        const link = document.createElement("a"); link.href = url; link.download = "AKOS_검색근거.txt"; link.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                        setExportMessage("출처와 원문 발췌의 다운로드를 요청했습니다. 전체 자료는 원본 기록에서 확인하세요.");
                      }}>근거 발췌 저장 (.txt)</button>
                      {exportMessage && <p role="status">{exportMessage}</p>}
                    </>
                  ) : (
                    <p className="muted">
                      왼쪽 목록에서 ‘내용·연결 근거 확인’을 선택하세요.
                    </p>
                  )}
                </aside>
              )}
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
                <Link
                  to={`/data/integration?view=kinds${state.query.project_id ? `&project_id=${state.query.project_id}` : ""}${state.query.include_synthetic ? "&include_synthetic=true" : ""}`}
                >
                  검수·처리함 열기
                </Link>
              </div>
            )}
            <Pager page={data} state={state} />
          </>
        )}
      </section>
    </div>
  );
}
