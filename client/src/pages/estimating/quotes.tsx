import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, RefreshCw } from "lucide-react";
import { downloadQuote, money, request, type Row } from "../../api";
import { Badge, ErrorBox, Loading, useData } from "../../components/common";
import { WorkspacePagination } from "../../components/workspace";
import { useWorkspaceFilters } from "../../workspace/api";
import { ProductionDialog } from "../dashboard/production-detail";
import {
  positive,
  ProjectPicker,
  useEstimatingQuery,
  type Page,
} from "./selection";
import { measured, seoulTime } from "./format";
type QuotePage = Page & {
  summary: { total: number; draft: number; confirmed: number };
};
export function Quotes({ writable = false }: { writable?: boolean }) {
  const { params, update } = useEstimatingQuery();
  const {
    value: { page_size: pageSize },
  } = useWorkspaceFilters();
  const status = params.get("status") || "",
    q = params.get("q") || "",
    version = params.get("version") || "",
    page = positive(params.get("page")) || 1;
  const synthetic = params.get("include_synthetic") === "true",
    project = positive(params.get("project_id"));
  const query = new URLSearchParams({
    page: String(page),
    page_size: String(pageSize),
    overview: "true",
  });
  if (q) query.set("q", q);
  if (status) query.set("status", status);
  if (positive(version)) query.set("version", version);
  if (project) query.set("project_id", String(project));
  if (synthetic) query.set("include_synthetic", "true");
  const list = useData<QuotePage>(`/quotes?${query}`);
  const [selection, setSelection] = useState<{
    id: number;
    context: string;
  } | null>(null);
  const selected =
    selection?.context === params.toString() ? selection.id : null;
  const [busy, setBusy] = useState<number | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  async function exportQuote(id: number) {
    if (busy) return;
    setBusy(id);
    setError("");
    setNotice("");
    try {
      await downloadQuote(String(id));
      setNotice("확정된 견적서를 내려받았습니다.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="production-workbench quotes-workbench">
      <header className="production-heading">
        <div>
          <p className="production-eyebrow">ESTIMATING · QUOTE WORKSPACE</p>
          <h1>견적데이터관리</h1>
          <p>
            작성 중인 견적을 이어서 작업하고, 확정 견적과 개정본을 관리하세요.
          </p>
        </div>
        <div className="actions">
          <button className="secondary" onClick={list.reload}>
            <RefreshCw size={16} /> 새로고침
          </button>
          {writable && (
            <Link className="primary" to="/estimating/automation">
              <Plus size={16} /> 새 견적 작성
            </Link>
          )}
        </div>
      </header>
      <ErrorBox message={error || list.error} />
      {notice && (
        <p role="status" className="production-notice">
          {notice}
        </p>
      )}
      {list.error && (
        <button className="secondary" onClick={list.reload}>
          견적 목록 다시 불러오기
        </button>
      )}
      {list.data?.summary && (
        <>
          <div className="quotes-summary" aria-label="견적 상태 요약">
            {(
              [
                ["total", "전체 견적", ""],
                ["draft", "작성 중", "draft"],
                ["confirmed", "확정 견적", "confirmed"],
              ] as const
            ).map(([key, label, value]) => (
              <button
                key={key}
                className="production-summary-card"
                aria-pressed={status === value}
                onClick={() => update({ status: value, page: null })}
              >
                <span>{label}</span>
                <strong>{list.data!.summary[key]}건</strong>
                <small>
                  {key === "draft"
                    ? "내용 검토 후 상세 화면에서 확정"
                    : key === "confirmed"
                      ? "출력하거나 새 개정본 작성"
                      : "검색·프로젝트·개정 조건 기준"}
                </small>
              </button>
            ))}
          </div>
          <p className="production-muted">
            요약은 상태 필터를 제외한 검색 범위 전체 건수입니다.
          </p>
        </>
      )}
      <section className="production-filter-panel">
        <div className="filter-bar">
          <label className="field">
            <span>견적 검색</span>
            <input
              type="search"
              value={q}
              placeholder="프로젝트 번호, 이름, 고객사"
              onChange={(e) => update({ q: e.target.value, page: null }, true)}
            />
          </label>
          <label className="field">
            <span>상태</span>
            <select
              value={status}
              onChange={(e) => update({ status: e.target.value, page: null })}
            >
              <option value="">전체</option>
              <option value="draft">초안</option>
              <option value="confirmed">확정</option>
            </select>
          </label>
          <button
            className="secondary"
            onClick={() =>
              update({
                q: null,
                status: null,
                version: null,
                project_id: null,
                project_q: null,
                project_page: null,
                page: null,
              })
            }
          >
            검색 초기화
          </button>
        </div>
        <details className="quotes-extra" open={!!project || !!version}>
          <summary>프로젝트·개정 번호 상세 조건</summary>
          <label className="field">
            <span>개정 번호</span>
            <input
              type="number"
              min="1"
              value={version}
              onChange={(e) => update({ version: e.target.value, page: null })}
            />
          </label>
          <ProjectPicker />
        </details>
      </section>
      {list.busy ? (
        <Loading />
      ) : (
        list.data && (
          <section className="panel">
            <div className="panel-title">
              <h2>견적 목록</h2>
              <span>{list.data.total}건 · 최근 등록순</span>
            </div>
            {list.data.items.length ? (
              <div className="quotes-list">
                {list.data.items.map((row) => (
                  <article className="quote-work-row" key={row.id}>
                    <div>
                      <div className="quote-work-title">
                        <button
                          onClick={() =>
                            setSelection({
                              id: row.id,
                              context: params.toString(),
                            })
                          }
                        >
                          {row.name}
                        </button>
                        <Badge value={row.status} />
                        {row.is_synthetic && <Badge value="가상" />}
                      </div>
                      <p>
                        {row.project_code} · v{row.version} ·{" "}
                        {row.customer || "고객 미입력"}
                      </p>
                      <small>작성일 {row.quote_date || "미입력"}</small>
                    </div>
                    <div className="quote-work-amount">
                      <strong>{money(row.total_amount)}</strong>
                      <small>견적금액</small>
                    </div>
                    <div>
                      <strong>
                        {row.prediction_stale
                          ? "재예측 필요"
                          : row.cost_pred == null
                            ? "예측 없음"
                            : money(row.cost_pred)}
                      </strong>
                      <small>
                        {row.prediction_stale
                          ? "현재 견적과 예측 입력 대조 필요"
                          : "AI 예상 원가"}
                      </small>
                    </div>
                    <div className="quote-work-actions">
                      <button
                        className="secondary"
                        onClick={() =>
                          setSelection({
                            id: row.id,
                            context: params.toString(),
                          })
                        }
                      >
                        빠른 검토
                      </button>
                      {row.status === "draft" && writable ? (
                        <Link
                          className="primary"
                          to={`/estimating/automation?quote_id=${row.id}${row.is_synthetic ? "&include_synthetic=true" : ""}`}
                        >
                          이어서 작성
                        </Link>
                      ) : (
                        <Link className="secondary" to={`/quotes/${row.id}`}>
                          상세 보기
                        </Link>
                      )}
                      {row.status === "confirmed" && (
                        <button
                          className="secondary"
                          disabled={busy !== null}
                          onClick={() => exportQuote(row.id)}
                        >
                          {busy === row.id ? "내려받는 중…" : "Excel 출력"}
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="production-empty">
                <h3>
                  {q || status || project || version
                    ? "검색 조건에 맞는 견적이 없습니다"
                    : "등록된 견적이 없습니다"}
                </h3>
                <p>
                  {q || status || project || version
                    ? "검색어나 상세 조건을 바꿔 확인하세요."
                    : "첫 견적을 작성하면 이곳에서 검토·확정·출력할 수 있습니다."}
                </p>
                {writable && (
                  <Link to="/estimating/automation">첫 견적 작성</Link>
                )}
              </div>
            )}
            <WorkspacePagination
              total={list.data.total}
              page={page}
              page_size={pageSize}
              onChange={(next) => update({ page: next })}
            />
          </section>
        )
      )}
      {selected && (
        <QuoteReview
          key={selected}
          id={selected}
          writable={writable}
          close={() => setSelection(null)}
        />
      )}
    </div>
  );
}
function QuoteReview({
  id,
  writable,
  close,
}: {
  id: number;
  writable: boolean;
  close: () => void;
}) {
  const quote = useData<Row>(`/quotes/${id}`),
    navigate = useNavigate();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const row = quote.data;
  async function revise() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const created = await request<Row>(`/quotes/${id}/revise`, "POST");
      navigate(`/quotes/${created.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <ProductionDialog title="견적 빠른 검토" close={close} editing={busy}>
      <ErrorBox message={error || quote.error} />
      {quote.error && (
        <button className="secondary" onClick={quote.reload}>
          다시 불러오기
        </button>
      )}
      {quote.busy ? (
        <Loading />
      ) : (
        row && (
          <>
            <h3>
              {row.project.name} · v{row.version}
            </h3>
            <p>
              {row.project.project_code} · {row.project.customer} ·{" "}
              {row.status === "confirmed" ? "확정 견적" : "작성 중"}
              {row.is_synthetic ? " · 가상 데이터" : ""}
            </p>
            <dl className="production-facts">
              <div>
                <dt>견적금액</dt>
                <dd>{money(row.totals?.total_amount)}</dd>
              </div>
              <div>
                <dt>양식 원가</dt>
                <dd>{money(row.totals?.formula_cost)}</dd>
              </div>
              <div>
                <dt>견적 납기</dt>
                <dd>{measured(row.delivery_days, "일")}</dd>
              </div>
              <div>
                <dt>요청 소요일</dt>
                <dd>{measured(row.project.requested_days, "일")}</dd>
              </div>
            </dl>
            <h3>장비 구성</h3>
            <ul>
              {(row.items || []).map((item: Row, index: number) => (
                <li key={item.id || index}>
                  {item.name || item.equipment_type} ·{" "}
                  {measured(item.quantity, "대")} · 내역{" "}
                  {item.lines?.length || 0}건
                </li>
              ))}
            </ul>
            <h3>AI 예측 검토</h3>
            {row.prediction ? (
              <>
                <p>
                  실행 {seoulTime(row.prediction.created_at)} · 예상 원가{" "}
                  {money(row.prediction.cost?.pred)} · 소요일{" "}
                  {measured(row.prediction.days?.pred, "일")}
                </p>
                {row.prediction_stale && (
                  <p className="production-notice">
                    현재 저장된 견적과 이전 예측 입력이 다르거나 대조가
                    필요합니다. 다시 예측한 후 판단하세요.
                  </p>
                )}
              </>
            ) : (
              <p>
                예측 기록이 없습니다. 원가·납기 예측에서 검토할 수 있습니다.
              </p>
            )}
            <div className="project-links">
              <Link className="primary" to={`/quotes/${id}`}>
                {row.status === "draft" ? "상세 검토·확정" : "확정 견적 상세"}
              </Link>
              <Link
                to={`/estimating/predictions?quote_id=${id}${row.is_synthetic ? "&include_synthetic=true" : ""}`}
              >
                {row.prediction_stale ? "다시 예측하기" : "원가·납기 예측"}
              </Link>
              {row.status === "confirmed" && writable && (
                <button className="secondary" disabled={busy} onClick={revise}>
                  {busy ? "개정본 생성 중…" : "새 버전 작성"}
                </button>
              )}
            </div>
            {row.status === "draft" && (
              <p className="production-muted">
                견적 확정은 상세 화면에서 품목과 금액을 확인한 뒤 진행합니다.
              </p>
            )}
            <details className="quotes-extra">
              <summary>개정 이력</summary>
              <ul>
                {(row.revisions || []).map((revision: Row) => (
                  <li key={revision.id}>
                    <Link to={`/quotes/${revision.id}`}>
                      v{revision.version} ·{" "}
                      {revision.status === "confirmed" ? "확정" : "초안"}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          </>
        )
      )}
    </ProductionDialog>
  );
}
