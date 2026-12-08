import type { Row } from "../../api";

export type LibraryFilter = { category: string; status: string; query: string };
export function matchesLibraryFilter(row: Row, filter: LibraryFilter) {
  const query = filter.query.trim().toLocaleLowerCase();
  return (
    (!filter.category || row.category === filter.category) &&
    (!query ||
      `${row.title ?? ""} ${row.filename ?? ""}`
        .toLocaleLowerCase()
        .includes(query)) &&
    (filter.status === "all" ||
      (filter.status === "current" &&
        row.is_current &&
        row.run?.status === "ready") ||
      (filter.status === "review" &&
        row.review_status === "draft" &&
        row.run?.status === "ready") ||
      (filter.status === "failed" && row.run?.status === "failed"))
  );
}
export function LibraryOrganizer({
  rows,
  categories,
  filter,
  change,
}: {
  rows: Row[];
  categories: string[];
  filter: LibraryFilter;
  change: (next: LibraryFilter) => void;
}) {
  const recommended = ["고객 요구사항", "견적·계약", "설계·BOM", "정산·회고"];
  const unregistered = recommended.filter(
    (category) => !rows.some((row) => row.category === category),
  );
  return (
    <section className="library-organizer" aria-label="프로젝트 자료 정리">
      <div className="panel-title">
        <h3>견적에 활용할 자료 준비</h3>
        <small>선택 프로젝트 · 전체 등록기간</small>
      </div>
      <p className="muted">
        요구사항 → 과거 견적 → 설계·BOM → 실제 정산 자료를 함께 준비하면 견적의
        근거를 확인하기 쉽습니다.
      </p>
      {unregistered.length > 0 && (
        <p className="notice">
          등록 권장: {unregistered.join(" · ")}
          <br />
          <small>
            이 종류의 등록 자료가 없습니다. 프로젝트별 필수 자료 기준에 따른
            누락 판정은 아닙니다.
          </small>
        </p>
      )}
      <div className="library-category-grid" aria-label="자료 종류별 현황">
        {categories.map((category) => {
          const items = rows.filter((row) => row.category === category);
          return (
            <button
              key={category}
              className="secondary"
              aria-pressed={filter.category === category}
              onClick={() =>
                change({
                  ...filter,
                  category: filter.category === category ? "" : category,
                })
              }
            >
              <strong>{category}</strong>
              <span>
                문서 {new Set(items.map((row) => row.document_id)).size} · 개정{" "}
                {items.length}
              </span>
              <small>
                검색 가능{" "}
                {
                  items.filter(
                    (row) => row.is_current && row.run?.status === "ready",
                  ).length
                }
                건
              </small>
            </button>
          );
        })}
      </div>
      <div className="workspace-filters">
        <label className="field">
          문서명·파일명
          <input
            value={filter.query}
            placeholder="예: 최종견적, 사양서, BOM"
            onChange={(event) =>
              change({ ...filter, query: event.target.value })
            }
          />
        </label>
        <label className="field">
          자료 준비 상태
          <select
            value={filter.status}
            onChange={(event) =>
              change({ ...filter, status: event.target.value })
            }
          >
            <option value="all">전체 개정</option>
            <option value="current">검색 가능한 현행 승인본</option>
            <option value="review">추출 완료 · 검수 대기</option>
            <option value="failed">추출 실패 · 보완 필요</option>
          </select>
        </label>
        <button
          className="secondary"
          onClick={() => change({ category: "", status: "all", query: "" })}
        >
          자료 조건 초기화
        </button>
      </div>
      <p role="status">
        {filter.category || "전체 종류"} · 조건에 맞는 개정{" "}
        {rows.filter((row) => matchesLibraryFilter(row, filter)).length}건 /
        전체 {rows.length}건
      </p>
      <small className="muted">
        보관된 파일과 검색 가능한 자료는 다릅니다. 추출 결과를 확인하고 승인한
        현행 자료만 검색에 사용합니다.
      </small>
    </section>
  );
}
