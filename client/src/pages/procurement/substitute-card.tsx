import { ArrowRight, FileCheck2 } from "lucide-react";
import { Link } from "react-router-dom";
import { stamp } from "../fat/shared";
import { projectName } from "./shared";
import type { Candidate } from "./substitutes";
export const substituteStatuses = {
  proposed: "검토 대기",
  approved: "승인",
  rejected: "반려",
};

export function SubstituteComparison({ row }: { row: Candidate }) {
  return (
    <>
      <div className="substitute-comparison">
        <section>
          <span>원품</span>
          <h3>{row.original_code}</h3>
          <p>{row.original_spec || "규격 미수집"}</p>
        </section>
        <ArrowRight size={22} aria-label="대체 후보 비교" />
        <section>
          <span>대체 후보</span>
          <h3>{row.candidate_code}</h3>
          <p>{row.candidate_spec || "규격 미수집"}</p>
          <small>공급사 · {row.supplier || "미수집"}</small>
        </section>
      </div>
      <section className="substitute-reason">
        <h4>규격 차이와 호환 근거</h4>
        <p>{row.spec_comparison || "비교 근거 미기록"}</p>
      </section>
      <div className="substitute-document">
        <FileCheck2 size={18} />
        <div>
          <Link
            to={`/projects/${row.project_id}?tab=documents&version_id=${row.evidence_document_version_id}`}
          >
            {row.document_label ||
              `근거 문서 #${row.evidence_document_version_id}`}
          </Link>
          <span>
            {row.document_status === "approved"
              ? "현재 승인된 근거 문서"
              : row.document_status
                ? "현재 승인 해제 · 새 승인 근거가 필요합니다"
                : "문서 승인 상태 미확인"}
          </span>
        </div>
      </div>
      {(!row.original_spec || !row.candidate_spec) && (
        <p className="substitute-warning">
          규격이 미수집된 품목이 있습니다. 근거 문서와 품목 기준정보를
          확인하세요.
        </p>
      )}
      {row.document_status && row.document_status !== "approved" && (
        <p className="substitute-warning">
          근거 문서가 현재 승인 상태가 아닙니다. 후보가 이미 승인됐더라도 사용
          전 근거를 다시 확인하세요.
        </p>
      )}
    </>
  );
}
export function SubstituteCard({
  row,
  writable,
  reviewer,
  edit,
  review,
}: {
  row: Candidate;
  writable: boolean;
  reviewer: boolean;
  edit: () => void;
  review: () => void;
}) {
  return (
    <article className="substitute-card" aria-label={`대체 후보 #${row.id}`}>
      <header>
        <span className={`substitute-status ${row.status}`}>
          {substituteStatuses[row.status]}
        </span>
        <span>
          {projectName(row)} · 제안 #{row.id} · v{row.version}
        </span>
      </header>
      <SubstituteComparison row={row} />
      {row.reviewer && (
        <section className="substitute-review">
          <strong>검토 의견</strong>
          <p>{row.review_note || "검토 의견 미기록"}</p>
          <small>
            {row.reviewer} · {stamp(row.reviewed_at)}
          </small>
        </section>
      )}
      <footer>
        <span>제안자 {row.recorded_by || "미기록"}</span>
        <div>
          {writable && (
            <button className="secondary" onClick={edit}>
              제안 수정
            </button>
          )}
          {reviewer && row.status === "proposed" && (
            <button className="primary" onClick={review}>
              검토
            </button>
          )}
          {!reviewer && row.status === "proposed" && (
            <small>검토 권한이 있는 담당자의 판단을 기다립니다.</small>
          )}
        </div>
      </footer>
    </article>
  );
}
