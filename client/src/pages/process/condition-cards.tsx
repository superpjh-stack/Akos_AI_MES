import { Link } from "react-router-dom";
import { filterParams } from "../../workspace/api";
import type { WorkRow } from "./editor";

export function ConditionEvidence({ row }: { row: WorkRow }) {
  const query = filterParams({
    code: String(row.standard_code),
    revision: Number(row.standard_revision),
    include_synthetic: row.is_synthetic,
  });
  return (
    <Link to={`/master/standards?${query}`}>
      {row.standard_code} · 개정 {row.standard_revision}
    </Link>
  );
}
export function conditionJudgment(row: WorkRow) {
  if (row.lower == null && row.upper == null) return "허용 범위 미입력";
  if (
    (row.lower != null && Number(row.value) < Number(row.lower)) ||
    (row.upper != null && Number(row.value) > Number(row.upper))
  )
    return "범위 이탈";
  return "범위 내";
}
export function ConditionCards({
  rows,
  writable,
  busy,
  edit,
  cancel,
  previous,
}: {
  rows: WorkRow[];
  writable: boolean;
  busy: boolean;
  edit: (row: WorkRow) => void;
  cancel: (row: WorkRow) => void;
  previous: (id: string) => void;
}) {
  return (
    <div className="precheck-list">
      {rows.map((row) => {
        const judgment = conditionJudgment(row);
        const active = !row.cancelled_at && !row.superseded_at;
        return (
          <article
            className={`precheck-card condition-card ${judgment === "범위 이탈" ? "outside" : ""}`}
            key={row.id}
          >
            <div className="panel-title">
              <div>
                <small>
                  프로젝트 #{row.project_id} · 조건 #{row.id}
                  {row.is_synthetic ? " · 가상" : ""}
                </small>
                <h3>
                  {row.parameter} · {row.process_code}
                </h3>
              </div>
              <span className="precheck-status">
                {row.cancelled_at
                  ? "취소"
                  : row.superseded_at
                    ? "이전 개정"
                    : "현재 개정"}{" "}
                · {row.revision}차
              </span>
            </div>
            <div className="precheck-evidence">
              <section>
                <h4>설정값과 허용 범위</h4>
                <strong className="condition-value">
                  {row.value} <small>{row.unit}</small>
                </strong>
                <p>
                  하한 {row.lower ?? "미입력"} ~ 상한 {row.upper ?? "미입력"}{" "}
                  {row.unit}
                </p>
                <b>{judgment}</b>
              </section>
              <section>
                <h4>작업 대상과 근거</h4>
                <p>
                  설비 · {row.equipment_code ?? "미기록"} / 부품 ·{" "}
                  {row.part_code ?? "미기록"}
                </p>
                <p>
                  작업자 · {row.operator ?? "미기록"} / 적용일 ·{" "}
                  {row.applied_on}
                </p>
                <ConditionEvidence row={row} />
              </section>
            </div>
            <footer>
              <small>
                판정은 입력된 허용 범위 기준입니다. 승인 표준의 조건과 함께
                확인하세요.
              </small>
              <div className="actions">
                {row.previous_id && (
                  <button onClick={() => previous(String(row.previous_id))}>
                    이전 개정 확인
                  </button>
                )}
                {writable && active && (
                  <>
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() => edit(row)}
                    >
                      개정
                    </button>
                    <button disabled={busy} onClick={() => cancel(row)}>
                      취소
                    </button>
                  </>
                )}
              </div>
            </footer>
          </article>
        );
      })}
      {!rows.length && (
        <div className="precheck-empty">
          <h3>조회된 작업 조건이 없습니다</h3>
          <p>
            필터를 조정하거나 적용일에 유효한 승인 작업표준을 선택해 조건을
            등록하세요.
          </p>
        </div>
      )}
    </div>
  );
}
