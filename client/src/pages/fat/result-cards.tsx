import { Link } from "react-router-dom";
import { Badge } from "../../components/common";
import { sourceLink } from "./shared";
import type { Result } from "./results";

export function FatResultCards({
  rows,
  writable,
  busy,
  synthetic,
  retest,
  reset,
}: {
  rows: Result[];
  writable: boolean;
  busy: boolean;
  synthetic: boolean;
  retest: (row: Result) => void;
  reset: () => void;
}) {
  if (!rows.length)
    return (
      <div className="purchase-empty">
        <h3>조회된 FAT 시험이 없습니다.</h3>
        <p>
          프로젝트·시험일·항목을 확인하세요. 시험 전이라면 프로젝트를 선택하고
          첫 시험을 등록하세요.
        </p>
        <button className="secondary" onClick={reset}>
          조회 조건 초기화
        </button>
      </div>
    );
  return (
    <div className="fat-result-list">
      {rows.map((row) => (
        <article
          key={row.id}
          className={`fat-result-card ${row.result === "FAIL" && row.is_latest ? "unresolved" : ""}`}
          aria-label={`시험 #${row.id}`}
        >
          <header>
            <div>
              <Badge value={row.result} />
              <strong>{row.is_latest ? "최신 결과" : "과거 이력"}</strong>
              {!row.is_latest && (
                <span>현재 판정은 최신 시험에서 확인하세요</span>
              )}
            </div>
            <span>
              {row.project_code} · 시험 #{row.id}
              {row.is_synthetic ? " · 가상" : ""}
            </span>
          </header>
          <div className="fat-result-body">
            <div>
              <span className="purchase-eyebrow">TEST ITEM</span>
              <h3>{row.item_code}</h3>
              <p className="fat-standard">
                <small>시험 기준</small>
                {row.standard}
              </p>
              <dl>
                <dt>제품 코드</dt>
                <dd>{row.product_code || "미기록"}</dd>
                <dt>시험일</dt>
                <dd>{row.tested_on}</dd>
                <dt>담당자</dt>
                <dd>{row.recorded_by || "미기록"}</dd>
              </dl>
            </div>
            <div className="fat-findings">
              <section>
                <h4>{row.result === "FAIL" ? "불합격 내용" : "시험 메모"}</h4>
                <p>
                  {row.issue ||
                    (row.result === "FAIL"
                      ? "실패 내용 미기록"
                      : "추가 메모 없음")}
                </p>
              </section>
              <section>
                <h4>조치 내용</h4>
                <p>{row.action || "등록된 조치 없음"}</p>
              </section>
            </div>
          </div>
          <footer>
            <div>
              <span>재시험 {row.retest_count}회</span>
              {row.previous_id && (
                <Link
                  to={sourceLink(
                    row.previous_id,
                    row.project_id,
                    synthetic || row.is_synthetic,
                  )}
                >
                  이전 시험 #{row.previous_id}
                </Link>
              )}
            </div>
            {row.is_latest && row.result === "FAIL" ? (
              writable ? (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => retest(row)}
                >
                  재시험 기록
                </button>
              ) : (
                <span>
                  재시험 필요 · 등록 권한이 있는 담당자에게 요청하세요
                </span>
              )
            ) : (
              <span>
                {row.is_latest ? "최신 시험 합격" : "보존된 과거 기록"}
              </span>
            )}
          </footer>
        </article>
      ))}
    </div>
  );
}
