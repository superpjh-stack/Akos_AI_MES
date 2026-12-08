import { Pager } from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import { useDataFilters } from "./shared";
import type { Page } from "../../workspace/types";
export const categories = [
  "고객 요구사항",
  "견적·계약",
  "설계·BOM",
  "구매·조달",
  "제작·조립",
  "FAT·품질",
  "설치·인수",
  "정산·회고",
  "기타",
];
type DocumentItem = {
  id: number;
  project_id: number;
  project_code: string;
  title: string;
  category: string;
  revision: number;
  is_current: boolean;
  is_synthetic: boolean;
  review_status: string;
  run_status: string | null;
};
export function DocumentQueue({
  state,
  revision,
  open,
}: {
  state: ReturnType<typeof useDataFilters>;
  revision: number;
  open: (row: DocumentItem) => void;
}) {
  const response = useProcessData<Page<DocumentItem>>(
    "/data/document-queue",
    {
      ...state.query,
      category: state.params.get("category"),
      processing: state.params.get("processing") ?? "review",
    },
    revision,
  );
  return (
    <section className="panel">
      <h2>종류별 검수·처리함</h2>
      <p>
        프로젝트를 넘나들며 같은 종류의 자료를 확인합니다. ‘원본 검수 열기’는
        기존 자료의 검수창으로 연결됩니다.
      </p>
      <div className="workspace-filters">
        <label className="field">
          자료 종류
          <select
            value={state.params.get("category") ?? ""}
            onChange={(e) => state.set("category", e.target.value)}
          >
            <option value="">전체 종류</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="field">
          처리 상태
          <select
            value={state.params.get("processing") ?? "review"}
            onChange={(e) => state.set("processing", e.target.value)}
          >
            <option value="review">추출 완료 · 검수 대기</option>
            <option value="failed">추출 실패</option>
            <option value="current">현행 승인본</option>
            <option value="all">전체 개정</option>
          </select>
        </label>
      </div>
      <LoadState response={response} />
      {response?.data && (
        <>
          <div className="integration-projects">
            {response.data.items.map((row) => (
              <article className="integration-project" key={row.id}>
                <small>
                  {row.project_code}
                  {row.is_synthetic ? " · 가상" : ""} · {row.category}
                </small>
                <h3>
                  {row.title} · Rev.{row.revision}
                </h3>
                <p>
                  {row.is_current
                    ? "현행 승인본"
                    : row.run_status === "failed"
                      ? "추출 실패"
                      : row.review_status === "draft"
                        ? "미승인 개정"
                        : "과거 승인·반려·철회 이력"}
                </p>
                <button className="primary" onClick={() => open(row)}>
                  원본 검수 열기
                </button>
              </article>
            ))}
          </div>
          {!response.data.items.length && (
            <p className="empty">
              조건에 해당하는 자료가 없습니다. 종류와 처리 상태를 변경해 보세요.
            </p>
          )}
          <Pager page={response.data} state={state} />
        </>
      )}
    </section>
  );
}
