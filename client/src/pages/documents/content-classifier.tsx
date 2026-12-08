import { useState } from "react";
import { request, type Row } from "../../api";
import { ErrorBox } from "../../components/common";
export function ContentClassifier({
  version,
  changed,
}: {
  version: Row;
  changed: () => void;
}) {
  const [result, setResult] = useState<Row | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <section className="library-organizer" aria-label="문서 본문 AI 분류">
      <h3>본문 AI 분류</h3>
      <p>
        추출 본문의 의미를 비교해 자료 종류를 제안합니다. 자동으로 분류를 바꾸지
        않습니다.
      </p>
      <button
        className="secondary"
        disabled={busy || version.run?.status !== "ready"}
        onClick={async () => {
          setBusy(true);
          setError("");
          setResult(null);
          try {
            setResult(
              await request(`/library/versions/${version.id}/classify`, "POST"),
            );
          } catch (reason) {
            setError((reason as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "처리 중…" : "본문으로 분류 추천"}
      </button>
      <ErrorBox message={error} />
      {result && (
        <>
          <p>{result.notice}</p>
          <small>
            본문 구간 {result.total_chunks}개 중 {result.sampled_chunks}개를
            비교했습니다.
          </small>
          {result.candidates.map((candidate: Row) => (
            <article key={candidate.category} className="upload-review-row">
              <strong>{candidate.category}</strong>
              <span> · 의미 유사도 {candidate.score}</span>
              <p>{candidate.evidence}</p>
              {version.revision === 1 &&
                ["draft", "rejected"].includes(version.review_status) && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setError("");
                      try {
                        await request(
                          `/library/versions/${version.id}/category`,
                          "PUT",
                          {
                            category: candidate.category,
                            previous_category: result.category,
                            run_id: result.run_id,
                            content_hash: result.content_hash,
                          },
                        );
                        setResult(null);
                        changed();
                      } catch (reason) {
                        setError((reason as Error).message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {candidate.category} 적용
                  </button>
                )}
            </article>
          ))}
          <p className="muted">
            분류 적용은 승인 이력이 없는 신규 문서에만 가능합니다. 기존 승인
            자료와 개정 이력은 유지합니다.
          </p>
        </>
      )}
    </section>
  );
}
