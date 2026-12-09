import { Link } from "react-router-dom";
import { useProcessData } from "../process/shared";
const questions = [
  "500kg 정도의 자동차 부품을 운반하는 설비 사양을 찾아줘",
  "2톤 금형을 들어 올리는 설비의 견적과 납기는?",
  "배터리 조립라인에서 검사 조건 변경으로 추가 비용이 발생한 사례",
];
type DemoProject = {
  id: number;
  project_code: string;
  name: string;
  documents: number;
  versions: number;
  searchable: number;
  review: number;
};
export function LibraryDemo({
  search,
}: {
  search?: (question: string) => void;
}) {
  const response = useProcessData<{ items: DemoProject[] }>(
    "/data/demo-projects",
  );
  const rows =
    response?.data?.items.filter((p) =>
      p.project_code?.startsWith("SAMPLE-LIBRARY-"),
    ) || [];
  return (
    <details className="library-demo" open>
      <summary>샘플로 체험하기 · 자료 보관부터 AI 검색까지</summary>
      <p>
        가상 프로젝트 자료입니다.{" "}
        <b>프로젝트 → 문서 종류 → 개정 → 원본·추출 내용</b> 순서로 보관됩니다.
        검색에는 검수·승인된 현행 자료만 사용합니다.
      </p>
      {response?.error ? (
        <p role="alert">
          샘플 현황을 불러오지 못했습니다. 새로고침 후 확인하세요.
        </p>
      ) : !response ? (
        <p>샘플 프로젝트 확인 중…</p>
      ) : !rows.length ? (
        <p>
          조회 가능한 샘플 프로젝트가 없습니다. 프로젝트 접근 권한 또는 샘플
          등록 상태를 확인하세요.
        </p>
      ) : (
        <>
          <div className="demo-project-grid">
            {rows.map((p) => (
              <article key={p.id}>
                <span className="precheck-status">가상 샘플</span>
                <h3>{p.name}</h3>
                <p>
                  문서 {p.documents}개 · 개정 {p.versions}개
                </p>
                <p>
                  검색 가능 {p.searchable}개 · 검수 대기 {p.review}개
                </p>
                <Link
                  to={`/data/integration?project_id=${p.id}&include_synthetic=true`}
                >
                  저장된 자료 확인 →
                </Link>
              </article>
            ))}
          </div>
          <h3>질문을 눌러 샘플 프로젝트 전체에서 검색하세요</h3>
          <div className="demo-questions">
            {questions.map((q) =>
              search ? (
                <button
                  type="button"
                  className="secondary"
                  key={q}
                  onClick={() => search(q)}
                >
                  {q}
                </button>
              ) : (
                <Link
                  key={q}
                  to={`/data/search?mode=semantic&kind=document&sample_only=true&include_synthetic=true&q=${encodeURIComponent(q)}`}
                >
                  {q}
                </Link>
              ),
            )}
          </div>
          <small>
            스캔 메모는 검수 체험용으로 미승인 상태입니다. 구 개정과 미승인
            자료가 검색되지 않는지도 확인해보세요.
          </small>
        </>
      )}
    </details>
  );
}
