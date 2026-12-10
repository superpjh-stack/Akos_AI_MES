import { ContentClassifier } from "./documents/content-classifier";
import { UploadDialog } from "./documents/upload-dialog";
import { useEffect, useState } from "react";
import {
  Upload,
  RefreshCw,
  FileText,
  Download,
  Search,
  CheckCheck,
  History,
} from "lucide-react";
import { request, documentBlob, day, type Row } from "../api";
import {
  Panel,
  Table,
  Badge,
  ErrorBox,
  Loading,
  Modal,
  Field,
  RecordForm,
  useData,
} from "../components/common";
import {
  LibraryOrganizer,
  matchesLibraryFilter,
  type LibraryFilter,
} from "./documents/library-organizer";
import { IngestionPanel } from "./ingestion";

const processing: Row = {
  queued: "추출 대기",
  running: "추출 중",
  ready: "추출 완료",
  failed: "확인 필요",
};
const reviewLabels: Row = {
  draft: "검수 대기",
  approved: "승인",
  rejected: "반려",
  withdrawn: "철회",
};
export const sourceLabel = (loc: Row) =>
  loc.page
    ? `${loc.page}페이지`
    : loc.sheet
      ? `${loc.sheet} · ${loc.row}행`
      : loc.block
        ? `본문 ${loc.block}${loc.row ? ` · ${loc.row}행` : ""}`
        : `${loc.row}행`;
const writable = (user: Row) =>
  ["admin", "manager", "estimator", "buyer", "quality"].includes(user.role);
export function DocumentLibrary({
  projectId,
  user,
  initialVersion = null,
  initialCategory,
  approvedOnly = false,
  initialOffset = 0,
  onSourcesChanged,
}: {
  projectId: string;
  user: Row;
  initialVersion?: number | null;
  initialCategory?: string;
  approvedOnly?: boolean;
  initialOffset?: number;
  onSourcesChanged?: () => void;
}) {
  const [searchMode, setSearchMode] = useState("keyword");
  const [searchOffset, setSearchOffset] = useState<number | null>(null);
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>({
    category: initialCategory || "",
    status: approvedOnly ? "current" : "all",
    query: "",
  });
  const { data, error, busy, reload } = useData(
    `/library/projects/${projectId}/documents`,
  );
  const [upload, setUpload] = useState<Row | null>(null),
    [selected, setSelected] = useState<number | null>(initialVersion),
    [message, setMessage] = useState(""),
    [q, setQ] = useState(""),
    [hits, setHits] = useState<Row[] | null>(null),
    [searchError, setSearchError] = useState(""),
    [searching, setSearching] = useState(false);
  const pending = data?.versions.some((v: Row) =>
    ["queued", "running"].includes(v.run?.status),
  );
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      reload();
      onSourcesChanged?.();
    }, 2500);
    return () => clearInterval(timer);
  }, [pending, onSourcesChanged]);
  const refresh = () => {
    onSourcesChanged?.();
    reload();
    setHits(null);
  };
  return (
    <>
      <div className="library-intro">
        <div>
          <h2>프로젝트 자료실</h2>
          <p>
            원본과 개정을 보관하고, 추출 내용을 검수해 검색 가능한 자료로
            준비합니다.
          </p>
        </div>
        <div className="actions">
          <button className="secondary" onClick={refresh}>
            <RefreshCw size={16} />
            새로고침
          </button>
          {writable(user) && (
            <button
              className="primary"
              onClick={() =>
                setUpload({ category: libraryFilter.category || "기타" })
              }
            >
              <Upload size={16} />
              자료 업로드
            </button>
          )}
        </div>
      </div>
      <ErrorBox message={error} />
      {message && (
        <div className="notice success" role="status">
          {message}
        </div>
      )}
      {data && (
        <div className="project-summary">
          <div>
            <span>문서</span>
            <strong>{data.summary.documents}</strong>
          </div>
          <div>
            <span>전체 개정</span>
            <strong>{data.summary.versions}</strong>
          </div>
          <div>
            <span>검수 대기</span>
            <strong>{data.summary.pending_review}</strong>
          </div>
          <div>
            <span>승인된 현행 자료</span>
            <strong>{data.summary.approved_current}</strong>
          </div>
        </div>
      )}
      <div className="notice">
        PDF·Excel·Word·TXT/CSV는 내용 추출을 지원합니다. 스캔 PDF·이미지는 로컬
        OCR로 읽고, CAD는 원본을 보관합니다. OCR 결과는 원본과 대조해
        검수하세요. 원가 학습·업무 데이터에는 자동 반영하지 않습니다.
      </div>
      {data && (
        <LibraryOrganizer
          rows={data.versions || []}
          categories={data.categories || []}
          filter={libraryFilter}
          change={setLibraryFilter}
        />
      )}
      <Panel title="자료 및 개정 이력">
        {busy && !data ? (
          <Loading />
        ) : (
          <Table
            rows={(data?.versions || []).filter((row: Row) =>
              matchesLibraryFilter(row, libraryFilter),
            )}
            empty="조건에 맞는 자료가 없습니다. 자료 조건을 초기화하거나 파일을 업로드하세요."
            columns={[
              [
                "title",
                "문서",
                (v) => (
                  <button
                    className="document-link"
                    onClick={() => setSelected(v.id)}
                  >
                    <FileText size={16} />
                    {v.title}
                  </button>
                ),
              ],
              ["category", "분류"],
              [
                "revision",
                "개정",
                (v) => `Rev.${String(v.revision).padStart(2, "0")}`,
              ],
              [
                "run",
                "추출",
                (v) => <Badge value={processing[v.run?.status] || "미처리"} />,
              ],
              [
                "review_status",
                "검수",
                (v) => <Badge value={reviewLabels[v.review_status]} />,
              ],
              [
                "checked_elements",
                "항목 확인",
                (v) => `${v.checked_elements} / ${v.total_elements}`,
              ],
              [
                "is_current",
                "활용",
                (v) =>
                  v.is_current
                    ? "현행 · 검색 가능"
                    : v.review_status === "approved"
                      ? "과거 / 적용 대기"
                      : "미게시",
              ],
              ["filename", "원본 파일명"],
              [
                "created_at",
                "등록일",
                (v) =>
                  v.created_at
                    ? new Date(v.created_at).toLocaleDateString("ko-KR", {
                        timeZone: "Asia/Seoul",
                      })
                    : "—",
              ],
              ["effective_on", "승인 적용일", (v) => v.effective_on || "—"],
              ["uploaded_by", "등록자"],
              [
                "new_version",
                "개정",
                (v) =>
                  writable(user) && (
                    <button className="subtle" onClick={() => setUpload(v)}>
                      새 개정
                    </button>
                  ),
              ],
            ]}
          />
        )}
      </Panel>
      <p className="muted">
        등록일은 시스템에 올린 날짜이며 원본 작성일과 다를 수 있습니다. 승인
        적용일은 해당 개정을 적용하는 기준일입니다.
      </p>
      <details className="library-ingestion" open>
        <summary>일괄 수집 작업 · 처리 이력</summary>
        <IngestionPanel
          projectId={projectId}
          user={user}
          categories={data?.categories || ["기타"]}
          onVersion={setSelected}
          onChanged={refresh}
          onPoll={onSourcesChanged}
        />
      </details>
      <Panel title="승인 자료 검색">
        <form
          className="filter-bar"
          onSubmit={async (e) => {
            e.preventDefault();
            setSearching(true);
            setSearchError("");
            setHits(null);
            try {
              const r = await request(
                `/library/projects/${projectId}/search?q=${encodeURIComponent(q)}${searchMode === "semantic" ? "&mode=semantic" : ""}`,
              );
              setHits(r.hits);
            } catch (e) {
              setSearchError((e as Error).message);
            } finally {
              setSearching(false);
            }
          }}
        >
          <label className="field">
            검색 방식
            <select
              value={searchMode}
              disabled={searching}
              onChange={(e) => {
                setSearchMode(e.target.value);
                setHits(null);
              }}
            >
              <option value="keyword">키워드 검색</option>
              <option value="semantic">AI 의미 검색</option>
            </select>
          </label>
          <label className="field">
            <span>검색어</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="부품번호, 요구사항, 시험 기준"
              minLength={2}
              maxLength={100}
              required
            />
          </label>
          <button className="primary" disabled={searching}>
            <Search size={16} />
            {searching ? "검색 중…" : "검색"}
          </button>
        </form>
        <p className="muted padded">
          선택 프로젝트의 승인된 현행 자료만 검색합니다. 의미 검색은 표현이 다른
          의미·키워드·중량 조건을 반영하여 최대 30건을 보여줍니다. 검색 적합도는 정확도 확률이
          아닙니다.
        </p>
        <ErrorBox message={searchError} />
        {hits !== null && (
          <div className="search-results">
            {hits.length ? (
              hits.map((h) => (
                <button
                  className="search-hit"
                  key={h.element_id}
                  onClick={() => {
                    setSearchOffset(Math.floor((h.ordinal - 1) / 20) * 20);
                    setSelected(h.version_id);
                  }}
                >
                  <strong>
                    {h.title} · Rev.{h.revision}
                  </strong>
                  <span>
                    {sourceLabel(h.location)}
                    {h.score != null ? ` · 검색 적합도 ${h.score}` : ""}
                  </span>
                  <p>{h.text}</p>
                </button>
              ))
            ) : (
              <div className="empty">일치하는 승인 자료가 없습니다.</div>
            )}
          </div>
        )}
      </Panel>
      {upload && (
        <UploadDialog
          projectId={projectId}
          existing={upload}
          categories={data?.categories || []}
          onClose={() => setUpload(null)}
          onDone={(text) => {
            setMessage(text);
            setUpload(null);
            refresh();
          }}
        />
      )}
      {selected !== null &&
        data?.versions.some((version: Row) => version.id === selected) && (
          <DocumentViewer
            versionId={selected}
            approvedOnly={
              searchOffset !== null ||
              (approvedOnly && selected === initialVersion)
            }
            initialOffset={
              searchOffset ?? (selected === initialVersion ? initialOffset : 0)
            }
            onSourcesChanged={onSourcesChanged}
            user={user}
            onClose={() => {
              setSelected(null);
              setSearchOffset(null);
              refresh();
            }}
          />
        )}
    </>
  );
}
function DocumentViewer({
  versionId,
  onSourcesChanged,
  approvedOnly,
  initialOffset,
  user,
  onClose,
}: {
  versionId: number;
  onSourcesChanged?: () => void;
  approvedOnly: boolean;
  initialOffset: number;
  user: Row;
  onClose: () => void;
}) {
  const [offset, setOffset] = useState(initialOffset);
  const {
    data: d,
    error,
    busy,
    reload,
  } = useData(
    `/library/versions/${versionId}?offset=${offset}&limit=20&approved_only=${approvedOnly}`,
  );
  const [failure, setFailure] = useState(""),
    [message, setMessage] = useState(""),
    [working, setWorking] = useState(false),
    [preview, setPreview] = useState(""),
    [review, setReview] = useState(false);
  const pending = d && ["queued", "running"].includes(d.run?.status);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      reload();
      onSourcesChanged?.();
    }, 2500);
    return () => clearInterval(timer);
  }, [pending, onSourcesChanged]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  const act = async (fn: () => Promise<unknown>, message: string) => {
    setWorking(true);
    setFailure("");
    try {
      await fn();
      setMessage(message);
      reload();
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setWorking(false);
    }
  };
  return (
    <Modal
      title={d ? `${d.title} · Rev.${d.revision}` : "문서 검수"}
      onClose={onClose}
    >
      <div className="document-viewer">
        <ErrorBox message={error || failure} />
        {message && <div className="notice success">{message}</div>}
        {busy && !d ? (
          <Loading />
        ) : (
          d && (
            <>
              <div className="actions">
                <Badge value={processing[d.run?.status]} />
                <Badge value={reviewLabels[d.review_status]} />
                {d.is_synthetic && <Badge value="가상 자료" />}
                <span className="muted">
                  확인 {d.checked_elements} / {d.total_elements}항목
                </span>
              </div>
              {writable(user) && (
                <ContentClassifier
                  key={versionId}
                  version={d}
                  changed={() => {
                    reload();
                    onSourcesChanged?.();
                  }}
                />
              )}
              <div className="document-review-grid">
                <section className="source-pane">
                  <h3>원본 자료</h3>
                  <p>{d.filename}</p>
                  <dl>
                    <dt>등록자</dt>
                    <dd>{d.uploaded_by}</dd>
                    <dt>파일 크기</dt>
                    <dd>{(d.byte_size / 1024).toFixed(1)} KB</dd>
                    <dt>적용일</dt>
                    <dd>{d.effective_on || "미승인"}</dd>
                  </dl>
                  <div className="actions">
                    {d.review_status === "approved" && (
                      <button
                        className="secondary"
                        disabled={working}
                        onClick={() =>
                          act(async () => {
                            const pack = await request(
                              `/library/versions/${versionId}/package?approved_only=${approvedOnly}`,
                            );
                            const url = URL.createObjectURL(
                              new Blob([JSON.stringify(pack, null, 2)], {
                                type: "application/json",
                              }),
                            );
                            const a = document.createElement("a");
                            a.href = url;
                            a.download = `akos-document-${versionId}.json`;
                            a.click();
                            setTimeout(() => URL.revokeObjectURL(url), 1000);
                          }, "승인된 AI Ready JSON을 내보냈습니다.")
                        }
                      >
                        <Download size={16} />
                        AI Ready JSON
                      </button>
                    )}
                    <button
                      className="secondary"
                      disabled={working}
                      onClick={() =>
                        act(async () => {
                          const blob = await documentBlob(
                            versionId,
                            approvedOnly,
                          );
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = d.filename;
                          a.click();
                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                        }, "원본 다운로드를 시작했습니다.")
                      }
                    >
                      <Download size={16} />
                      원본 다운로드
                    </button>
                    {d.extension === ".pdf" && (
                      <button
                        className="secondary"
                        disabled={working}
                        onClick={() =>
                          act(async () => {
                            const blob = await documentBlob(
                              versionId,
                              approvedOnly,
                            );
                            setPreview(
                              URL.createObjectURL(
                                new Blob([blob], { type: "application/pdf" }),
                              ),
                            );
                          }, "PDF 원본을 열었습니다.")
                        }
                      >
                        PDF 원본 보기
                      </button>
                    )}
                  </div>
                  {preview && (
                    <iframe
                      title="PDF 원본 미리보기"
                      src={preview}
                      sandbox=""
                    />
                  )}
                  <details>
                    <summary>원본 식별값 (SHA-256)</summary>
                    <code className="hash">{d.sha256}</code>
                  </details>
                  <p className="muted">
                    검수 시 원본의 페이지·시트·셀과 대조하세요. 추출 텍스트의
                    수정은 원본 파일을 변경하지 않습니다.
                  </p>
                  {d.run?.warnings.map((w: string) => (
                    <div className="notice" key={w}>
                      {w}
                    </div>
                  ))}
                </section>
                <section className="extraction-pane">
                  <h3>추출 결과 검수</h3>
                  {d.run?.error && (
                    <div className="notice error">{d.run.error}</div>
                  )}
                  {pending && <Loading />}
                  {d.elements.map((e: Row) => (
                    <ElementEditor
                      key={`${e.id}-${e.edit_version}`}
                      element={e}
                      editable={
                        writable(user) &&
                        ["draft", "rejected"].includes(d.review_status) &&
                        d.run?.status === "ready"
                      }
                      save={(data) =>
                        request(
                          `/library/versions/${versionId}/elements/${e.id}`,
                          "PUT",
                          data,
                        )
                      }
                      onDone={reload}
                    />
                  ))}
                  {d.total_elements > 20 && (
                    <div className="pagination">
                      <button
                        className="subtle"
                        disabled={offset === 0}
                        onClick={() => setOffset((x) => Math.max(0, x - 20))}
                      >
                        이전
                      </button>
                      <span>
                        {offset + 1}–{Math.min(offset + 20, d.total_elements)} /{" "}
                        {d.total_elements}
                      </span>
                      <button
                        className="subtle"
                        disabled={offset + 20 >= d.total_elements}
                        onClick={() => setOffset((x) => x + 20)}
                      >
                        다음
                      </button>
                    </div>
                  )}
                </section>
              </div>
              <div className="actions review-actions">
                {writable(user) &&
                  d.run?.status === "failed" &&
                  ["draft", "rejected"].includes(d.review_status) && (
                    <button
                      className="secondary"
                      disabled={working}
                      onClick={() =>
                        act(
                          () =>
                            request(
                              `/library/versions/${versionId}/retry`,
                              "POST",
                            ).then(() => onSourcesChanged?.()),
                          "재처리를 요청했습니다.",
                        )
                      }
                    >
                      <RefreshCw size={16} />
                      재처리
                    </button>
                  )}
                {["admin", "manager"].includes(user.role) &&
                  d.review_status !== "withdrawn" && (
                    <button
                      className="primary"
                      disabled={working || pending}
                      onClick={() => setReview(!review)}
                    >
                      <CheckCheck size={16} />
                      {d.review_status === "approved"
                        ? "승인 철회"
                        : "검수 판정"}
                    </button>
                  )}
                <button className="secondary" onClick={reload}>
                  <RefreshCw size={16} />
                  상태 갱신
                </button>
              </div>
              {review && (
                <div className="review-form">
                  <RecordForm
                    submit="판정 저장"
                    onDone={() => {
                      setReview(false);
                      onSourcesChanged?.();
                      reload();
                    }}
                    onSave={(f) =>
                      request(`/library/versions/${versionId}/review`, "POST", {
                        ...f,
                        run_id: d.run.id,
                        effective_on: f.effective_on || null,
                      })
                    }
                  >
                    <Field
                      name="action"
                      label="판정"
                      options={
                        d.review_status === "approved"
                          ? [{ value: "withdraw", label: "승인 철회" }]
                          : [
                              { value: "approve", label: "승인" },
                              { value: "reject", label: "반려" },
                            ]
                      }
                    />
                    <Field
                      name="effective_on"
                      label="적용일 (승인 시)"
                      type="date"
                      value={day()}
                      required={false}
                    />
                    <Field name="comment" label="검수 의견" type="textarea" />
                    <div className="notice form-wide">
                      승인은 모든 추출 항목의 검수 완료 후 가능합니다. 승인된
                      개정은 수정할 수 없습니다. 새로운 개정 승인 시 이전 개정은
                      검색에서 제외되며, 철회해도 과거 개정이 자동 복원되지
                      않습니다.
                    </div>
                  </RecordForm>
                </div>
              )}
              <details className="document-history">
                <summary>
                  <History size={16} /> 검수·처리 이력
                </summary>
                <Table
                  rows={d.reviews}
                  columns={[
                    ["at", "시각"],
                    ["actor", "검수자"],
                    ["action", "판정"],
                    ["comment", "의견"],
                  ]}
                />
                <Table
                  rows={d.runs}
                  columns={[
                    ["id", "처리 번호"],
                    ["at", "요청 시각"],
                    ["status", "상태", (r) => processing[r.status]],
                    ["parser_version", "처리 버전"],
                    ["error", "오류"],
                  ]}
                />
              </details>
            </>
          )
        )}
      </div>
    </Modal>
  );
}
function ElementEditor({
  element: e,
  editable,
  save,
  onDone,
}: {
  element: Row;
  editable: boolean;
  save: (data: Row) => Promise<unknown>;
  onDone: () => void;
}) {
  const [text, setText] = useState(e.text),
    [checked, setChecked] = useState(e.checked),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <article className={`document-element ${e.checked ? "checked" : ""}`}>
      <header>
        <strong>{sourceLabel(e.location)}</strong>
        <Badge value={e.checked ? "검수 완료" : "미검수"} />
      </header>
      <details>
        <summary>처음 추출한 내용</summary>
        <pre>{e.original_text}</pre>
      </details>
      <label className="field">
        <span>검수 내용 · {e.ordinal}번</span>
        <textarea
          rows={6}
          value={text}
          disabled={!editable || busy}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {editable && (
        <div className="actions">
          <label className="check">
            <input
              type="checkbox"
              checked={checked}
              disabled={busy}
              onChange={(event) => setChecked(event.target.checked)}
            />
            원본과 대조 완료
          </label>
          <button
            className="secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await save({ text, checked, edit_version: e.edit_version });
                onDone();
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "저장 중…" : "검수 저장"}
          </button>
        </div>
      )}
      <ErrorBox message={error} />
    </article>
  );
}
