import { ApiRequestError } from "../../api";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { History } from "lucide-react";
import { filterParams, workspaceRequest } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import {
  Filters,
  Pager,
  Search,
  stamp,
  useFatFilters,
  useMutation,
} from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import { Answer, areas, Select, type QRecord } from "./shared";

export function AgentHistory({ admin }: { admin: boolean }) {
  const state = useFatFilters(),
    { params, query } = state;
  const [refresh, setRefresh] = useState(0);
  const detailRef = useRef<HTMLElement>(null);
  const selectedId = params.get("record_id");
  useEffect(() => {
    if (selectedId) detailRef.current?.scrollIntoView?.({ block: "start" });
  }, [selectedId]);
  const [, setParams] = useSearchParams();
  function selectRecord(id: string | null) {
    const next = new URLSearchParams(params);
    if (id) next.set("record_id", id);
    else next.delete("record_id");
    next.delete("source_page");
    next.delete("source_question");
    setParams(next);
  }
  const fields = {
    ...query,
    area: params.get("area"),
    mode: params.get("mode"),
    search: params.get("search"),
    user_id: admin ? params.get("user_id") : null,
  };
  const list = useProcessData<Page<QRecord>>(
    "/agents/questions",
    fields,
    refresh,
  );
  return (
    <div className="purchase-workbench history-workbench">
      <h1>사용자 질문이력</h1>
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">QUESTION HISTORY</span>
          <h2>지난 질문의 근거를 찾고, 최신 기록으로 다시 확인하세요.</h2>
          <p>질문 찾기 → 저장된 결과 확인 → 같은 조건 재조회 또는 새 질문</p>
          <small>
            {admin
              ? "접근 가능한 사용자 이력을 조회합니다."
              : "내 질문 이력을 조회합니다."}{" "}
            저장된 답변은 당시 조회 시점의 결과입니다.
          </small>
        </div>
        <History size={46} aria-hidden="true" />
      </header>
      <div className="alarm-summary">
        <article>
          <span>조건에 맞는 질문</span>
          <strong>
            {list?.data?.total ?? "—"}
            <small> 건</small>
          </strong>
          <small>조회 범위 전체 기준</small>
        </article>
        <article>
          <span>현재 페이지의 업무 조회</span>
          <strong>
            {list?.data
              ? list.data.items.filter((r) => r.mode === "structured").length
              : "—"}
            <small> 건</small>
          </strong>
          <small>업무 기록을 집계한 질문</small>
        </article>
        <article>
          <span>현재 페이지의 자유 질문 기록</span>
          <strong>
            {list?.data
              ? list.data.items.filter((r) => r.mode === "unconnected").length
              : "—"}
            <small> 건</small>
          </strong>
          <small>생성 답변 없이 질문만 저장</small>
        </article>
      </div>
      <section className="panel">
        <h2>이전 질문 찾기</h2>
        <p className="muted">
          조회 기간은 질문 작성일 기준입니다. 질문에 사용된 분석 기간은 각
          카드와 상세 결과에서 확인하세요.
        </p>
        <Filters state={state} showSyntheticToggle={false}>
          <Search state={state} name="search" label="질문 검색" />
          <Select
            label="질문 업무"
            value={fields.area ?? ""}
            onChange={(v) => state.set("area", v)}
            values={areas}
            empty="전체"
          />
          <Select
            label="응답 상태"
            value={fields.mode ?? ""}
            onChange={(v) => state.set("mode", v)}
            values={{
              structured: "업무 데이터 조회",
              unconnected: "자유 질문 기록 (생성 답변 없음)",
            }}
            empty="전체"
          />
          {admin && (
            <label className="field">
              사용자 ID
              <input
                type="number"
                min={1}
                value={fields.user_id ?? ""}
                onChange={(e) => state.set("user_id", e.target.value)}
              />
            </label>
          )}
        </Filters>
      </section>
      <div className="training-section-heading">
        <div>
          <h2>질문 목록</h2>
          <p className="muted">최근 작성한 질문부터 표시합니다.</p>
        </div>
        <div className="actions">
          <button
            className="secondary"
            onClick={() => setRefresh((n) => n + 1)}
          >
            이력 새로고침
          </button>
          <Link to="/agents/query">새 질문 시작 →</Link>
        </div>
      </div>
      <p>
        질문 작성일 기준 · {admin ? "접근 가능한 사용자 이력" : "내 질문 이력"}
      </p>
      <p className="muted">
        {query.include_synthetic
          ? "샘플·가상 이력 포함"
          : "실제 자료 이력 기준"}{" "}
        ·{" "}
        <Link
          to={
            query.include_synthetic
              ? "/agents/history?include_synthetic=false"
              : "/agents/history?include_synthetic=true"
          }
        >
          {query.include_synthetic ? "실제 이력만 보기" : "샘플 포함 이력 보기"}
        </Link>
      </p>
      {params.get("record_id") && (
        <section className="history-detail" ref={detailRef}>
          <div className="training-section-heading">
            <h2>선택한 질문 상세</h2>
            <button className="secondary" onClick={() => selectRecord(null)}>
              상세 닫기
            </button>
          </div>
          <Detail
            key={params.get("record_id") + String(query.include_synthetic)}
            id={params.get("record_id")!}
            synthetic={query.include_synthetic}
            onRefresh={() => setRefresh((n) => n + 1)}
          />
        </section>
      )}
      <LoadState response={list} />
      {list?.data && (
        <>
          {!list.data.items.length && (
            <div className="unified-answer-placeholder">
              <h3>해당하는 질문 이력이 없습니다</h3>
              <p>
                검색어·업무·작성 기간을 조정하거나 통합 AI 질의에서 첫 질문을
                시작하세요.
              </p>
              <div className="actions">
                <button className="secondary" onClick={state.reset}>
                  조회 조건 초기화
                </button>
                <Link to="/agents/query">질문하러 가기</Link>
              </div>
            </div>
          )}
          <div className="history-card-list">
            {list.data.items.map((r) => (
              <article
                key={r.id}
                className={`panel history-card ${params.get("record_id") === String(r.id) ? "selected" : ""}`}
              >
                <header>
                  <span>
                    {areas[r.area] ?? "업무 조회"} ·{" "}
                    {r.mode === "structured"
                      ? "업무 데이터 조회"
                      : "자유 질문 기록"}
                  </span>
                  <small>{stamp(r.created_at)}</small>
                </header>
                <h3>
                  <button
                    aria-expanded={params.get("record_id") === String(r.id)}
                    onClick={() => selectRecord(String(r.id))}
                  >
                    {r.question}
                  </button>
                </h3>
                <p className="muted">
                  프로젝트 #{r.project_id}
                  {r.is_synthetic && " · 가상"} · {r.recorded_by}
                </p>
                <div className="unified-query-scope">
                  <span>
                    분석 기간 {r.start ?? "시작 제한 없음"} ~{" "}
                    {r.end ?? "종료 제한 없음"}
                  </span>
                  <span>원자료 근거 {r.evidence_total ?? 0}건</span>
                </div>
                <p>
                  {r.legacy_incomplete
                    ? "이전 근거가 불완전합니다. 상세에서 현재 자료로 재조회하세요."
                    : r.mode === "unconnected"
                      ? "생성 답변이 제공되지 않은 질문입니다. 지원 질문을 선택해 업무 기록을 조회할 수 있습니다."
                      : r.answer ||
                        "저장된 결과와 원자료 근거를 상세에서 확인하세요."}
                </p>
                <button
                  className="secondary"
                  onClick={() => selectRecord(String(r.id))}
                >
                  답변·근거 확인
                </button>
              </article>
            ))}
          </div>
          <Pager page={list.data} state={state} />
        </>
      )}
    </div>
  );
}

function Detail({
  id,
  synthetic,
  onRefresh,
}: {
  id: string;
  synthetic: boolean;
  onRefresh: () => void;
}) {
  const [reload, setReload] = useState(0);
  const path = "/agents/questions/" + id,
    filters = { include_synthetic: synthetic };
  const response = useProcessData<QRecord>(path, filters, reload);
  const action = useMutation(),
    [fresh, setFresh] = useState<QRecord>();
  return (
    <section>
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setReload((n) => n + 1)}>
          상세 다시 불러오기
        </button>
      )}
      {response?.data && (
        <>
          <p className="notice">
            {fresh
              ? `재조회 결과 #${fresh.id} · 새 이력으로 저장했습니다. 원래 질문 #${response.data.id}도 보존됩니다.`
              : `저장된 질문 #${response.data.id} · 당시 조회 시점의 결과입니다.`}
          </p>
          <Answer row={fresh ?? response.data} />
          <p className="muted">
            재질의는 원래 프로젝트·분석 기간·질문 유형을 유지하고 현재 접근
            가능한 근거로 다시 조회합니다. 기간을 오늘까지 늘리는 동작은
            아닙니다.
            {response.data.mode === "unconnected" &&
              " 자유 질문은 재조회해도 생성 답변이 제공되지 않습니다."}
          </p>
          <div className="actions">
            <Link
              to={
                "/agents/query?" +
                filterParams({
                  project_id: response.data.project_id,
                  area: response.data.area,
                  query_type: response.data.query_type,
                  start: response.data.start,
                  end: response.data.end,
                  include_synthetic: response.data.include_synthetic,
                })
              }
            >
              조건을 바꿔 질문하기 →
            </Link>
            <button
              className="primary"
              disabled={action.pending}
              onClick={() =>
                action.save(async () => {
                  try {
                    setFresh(
                      await workspaceRequest<QRecord>(
                        path + "/requery",
                        filters,
                        "POST",
                      ),
                    );
                  } catch (error) {
                    if (
                      error instanceof ApiRequestError &&
                      [401, 403, 404].includes(error.status)
                    ) {
                      setFresh(undefined);
                      setReload((n) => n + 1);
                      onRefresh();
                    }
                    throw error;
                  }
                  onRefresh();
                }, "현재 근거로 다시 조회했습니다.")
              }
            >
              {action.pending ? "현재 근거 조회 중…" : "현재 근거로 재질의"}
            </button>
          </div>
          {action.feedback}
        </>
      )}
    </section>
  );
}
