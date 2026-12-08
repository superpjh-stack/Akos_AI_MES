import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Search, Route } from "lucide-react";
import type { Page } from "../../workspace/types";
import {
  ListPagination,
  LoadState,
  ProcessFilterBar,
  useProcessData,
  useProcessFilters,
} from "./shared";
import {
  actionLabels,
  eventTime,
  formatField,
  HistoryDetail,
  HistoryChangePreview,
  HistorySources,
  LotConnection,
  type HistoryEvent,
} from "./history-detail";

export function ProcessHistory() {
  const state = useProcessFilters();
  const [lot, setLot] = useState(state.params.get("lot") || "");
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<{
    id: string;
    context: string;
  } | null>(null);
  const context = state.params.toString();
  useEffect(() => {
    setLot(state.params.get("lot") || "");
  }, [context]);
  const response = useProcessData<
    Page<HistoryEvent> & {
      summary?: { total: number; changed: number; cancelled: number };
    }
  >(
    "/process/history",
    {
      ...state.filters,
      history_kind: state.params.get("history_kind"),
      history_change: state.params.get("history_change"),
      history_order: state.params.get("history_order"),
    },
    retry,
  );
  const sample = useProcessData<Page<{ id: number; label: string }>>(
    "/fat/references/projects",
    { search: "SAMPLE-PROCESS-100", include_synthetic: true, page_size: 5 },
  );
  const sampleProject = sample?.data?.items.find((row) =>
    row.label.includes("SAMPLE-PROCESS-100"),
  );
  function filter(key: string, value: string) {
    const next = new URLSearchParams(state.params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    state.setParams(next);
  }
  const oldest = state.params.get("history_order") === "oldest";
  const page = response?.data;
  const detail =
    selected?.context === context
      ? page?.items.find((event) => event.id === selected.id)
      : undefined;
  function search(value: string) {
    const next = new URLSearchParams(state.params);
    if (value.trim()) next.set("lot", value.trim());
    else next.delete("lot");
    next.delete("page");
    setSelected(null);
    state.setParams(next);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    search(lot);
  }
  return (
    <div className="history-workbench purchase-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">LOT & PROCESS TRACE</span>
          <h2>하나의 LOT, 연결된 작업의 흐름.</h2>
          <p>입고부터 자재 투입, 공정 실적과 변경 기록까지 확인하세요.</p>
        </div>
        <Route size={44} aria-hidden="true" />
      </header>
      <div className="alarm-summary">
        <button
          onClick={() => {
            const next = new URLSearchParams(state.params);
            next.delete("history_kind");
            next.delete("history_change");
            next.delete("page");
            state.setParams(next);
          }}
        >
          <span>조회 범위 전체 이력</span>
          <strong>
            {page?.summary?.total ?? page?.total ?? "—"}
            <small> 건</small>
          </strong>
          <small>업무·변경 유형 필터 적용 전</small>
        </button>
        <button
          aria-pressed={state.params.get("history_change") === "changed"}
          onClick={() =>
            filter(
              "history_change",
              state.params.get("history_change") === "changed" ? "" : "changed",
            )
          }
        >
          <span>수정·개정 이력</span>
          <strong>
            {page?.summary?.changed ?? "—"}
            <small> 건</small>
          </strong>
          <small>값이 변경된 기록을 확인하세요</small>
        </button>
        <button
          aria-pressed={state.params.get("history_change") === "cancelled"}
          onClick={() =>
            filter(
              "history_change",
              state.params.get("history_change") === "cancelled"
                ? ""
                : "cancelled",
            )
          }
        >
          <span>취소 이력</span>
          <strong>
            {page?.summary?.cancelled ?? "—"}
            <small> 건</small>
          </strong>
          <small>취소된 기록도 이력으로 보존됩니다</small>
        </button>
      </div>
      <div className="risk-sample-access">
        <div>
          <strong>
            {state.filters.include_synthetic
              ? "샘플·가상 기록이 포함된 조회입니다"
              : "LOT 연결 흐름을 샘플로 확인하세요"}
          </strong>
          <span>샘플 공정실적과 자재 투입·취소 기록을 추적합니다.</span>
        </div>
        {sampleProject ? (
          <Link
            to={`/process/history?project_id=${sampleProject.id}&include_synthetic=true`}
          >
            샘플 이력 보기
          </Link>
        ) : (
          <span>
            {!sample
              ? "샘플 확인 중…"
              : sample.error
                ? "샘플 조회 실패 · 아래 검색을 이용하세요."
                : "접근 가능한 샘플이 없습니다."}
          </span>
        )}
      </div>
      <section className="history-search">
        <h2>추적할 LOT를 입력하세요</h2>
        <form onSubmit={submit}>
          <label className="field">
            <span>LOT</span>
            <input
              type="search"
              value={lot}
              onChange={(event) => setLot(event.target.value)}
              placeholder="입고 LOT 또는 생산 LOT 전체 번호"
            />
          </label>
          <button className="primary">
            <Search size={17} />
            LOT 추적
          </button>
        </form>
        <p>
          LOT 전체 번호가 일치하는 기록을 조회합니다. 이력의 LOT를 누르면 해당
          번호로 다시 추적합니다.
        </p>
        {state.params.get("lot") && (
          <div className="material-scope">
            <strong>추적 중: {state.params.get("lot")}</strong>
            <button className="secondary" onClick={() => search("")}>
              LOT 조건 해제
            </button>
          </div>
        )}
      </section>
      <section className="material-search">
        <div className="purchase-section-heading">
          <h2>조회 범위 좁히기</h2>
          <p>
            기간은 변경 기록 시각과 입고일 기준입니다. 공정·작업자·설비·부품
            조건을 지정하면 입고 기록은 제외됩니다.
          </p>
        </div>
        <ProcessFilterBar state={state} hideLot showSyntheticToggle={false} />
      </section>
      <section className="panel">
        <h2>확인할 이력 선택</h2>
        <nav className="tabs" aria-label="이력 업무 유형">
          {[
            ["", "전체 업무"],
            ["results", "작업 실적"],
            ["material-usages", "자재 투입"],
            ["conditions", "작업 조건"],
            ["plans", "공정 계획"],
            ["receipt", "입고"],
          ].map(([key, label]) => (
            <button
              key={key}
              aria-pressed={(state.params.get("history_kind") ?? "") === key}
              onClick={() => filter("history_kind", key)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="workspace-filters">
          <label className="field">
            변경 유형
            <select
              value={state.params.get("history_change") ?? ""}
              onChange={(e) => filter("history_change", e.target.value)}
            >
              <option value="">전체 기록</option>
              <option value="changed">수정·개정</option>
              <option value="cancelled">취소</option>
            </select>
          </label>
          <label className="field">
            이력 정렬
            <select
              value={oldest ? "oldest" : "newest"}
              onChange={(e) => filter("history_order", e.target.value)}
            >
              <option value="newest">최신 기록순</option>
              <option value="oldest">과거 기록순</option>
            </select>
          </label>
        </div>
        <p className="muted">
          요약은 업무·변경 유형 선택 전 전체 조회 범위입니다. 업무와 변경 유형은
          함께 적용됩니다.
        </p>
      </section>
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRetry((n) => n + 1)}>
          이력 다시 불러오기
        </button>
      )}
      {page && (
        <section className="history-results">
          <div className="material-results-heading">
            <h2>공정 및 LOT 이동 이력</h2>
            <span>
              전체 {page.total}건 · 현재 페이지 {page.items.length}건 ·{" "}
              {oldest ? "과거 기록순" : "최신 기록순"}
            </span>
          </div>
          <p className="production-muted">
            작업 시각은 카드 내부에 별도로 표시합니다. 입고 기록은 입고일만
            제공되며 시각은 미수집입니다.
          </p>
          {!page.items.length ? (
            <div className="purchase-empty">
              <Route size={30} />
              <h3>조회된 공정 이력이 없습니다.</h3>
              <p>
                LOT 전체 번호와 프로젝트·기간을 확인하세요. 연결 기록이 등록되지
                않았거나 조회 조건에서 제외됐을 수 있습니다.
              </p>
              <button className="secondary" onClick={() => state.setParams({})}>
                전체 조건 초기화
              </button>
            </div>
          ) : (
            <ol className="history-timeline">
              {page.items.map((event) => {
                const cancelled = event.action.endsWith("cancelled");
                return (
                  <li key={event.id} className={cancelled ? "cancelled" : ""}>
                    <div className="history-time">
                      <time dateTime={event.occurred_at}>
                        {eventTime(event)}
                      </time>
                      <small>
                        {event.action === "receipt.created"
                          ? "입고일 · 시각 미수집"
                          : "기록 시각 · 서울"}
                      </small>
                    </div>
                    <article className="history-event">
                      <header>
                        <strong>
                          {actionLabels[event.action] || event.action}
                        </strong>
                        <span>
                          프로젝트 #{event.project_id} · #{event.entity_id}
                          {event.is_synthetic && " · 가상"}
                        </span>
                      </header>
                      <LotConnection event={event} onLot={search} />
                      <div className="history-event-facts">
                        {[
                          ["공정", event.after.process_code],
                          [
                            "수량",
                            event.after.quantity != null
                              ? `${event.after.quantity} ${event.after.unit || ""}`
                              : null,
                          ],
                          ["작업자", event.after.operator],
                          ["설비", event.after.equipment_code],
                        ]
                          .filter(([, value]) => value != null)
                          .map(([label, value]) => (
                            <span key={String(label)}>
                              <small>{label}</small>
                              {value}
                            </span>
                          ))}
                      </div>
                      {event.after.started_at && (
                        <p className="history-work-time">
                          실제 작업{" "}
                          {formatField("started_at", event.after.started_at)} →{" "}
                          {formatField("ended_at", event.after.ended_at)}
                        </p>
                      )}
                      <HistoryChangePreview event={event} />
                      {cancelled && (
                        <p className="history-cancel-notice">
                          취소 기록입니다. 이전 이력은 추적을 위해 보존됩니다.
                        </p>
                      )}
                      <footer>
                        <span>등록자 {event.actor || "미수집"}</span>
                        <button
                          className="secondary"
                          aria-label={`${event.id} 변경 상세`}
                          onClick={() => setSelected({ id: event.id, context })}
                        >
                          {event.before ? "변경 전후 비교" : "등록 상세"}
                        </button>
                      </footer>
                      <HistorySources
                        event={event}
                        synthetic={state.filters.include_synthetic}
                      />
                    </article>
                  </li>
                );
              })}
            </ol>
          )}
          <ListPagination page={page} state={state} />
        </section>
      )}
      {detail && (
        <HistoryDetail
          event={detail}
          synthetic={state.filters.include_synthetic}
          close={() => setSelected(null)}
        />
      )}
    </div>
  );
}
