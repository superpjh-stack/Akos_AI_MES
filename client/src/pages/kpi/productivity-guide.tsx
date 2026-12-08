import { useState } from "react";
import type { Report } from "./types";

export function ProductivityGuide({
  data,
  quality = false,
}: {
  data: Report;
  quality?: boolean;
}) {
  const [view, setView] = useState("attention");
  const all = [...data.comparisons].sort(
    (a, b) =>
      ({ unmet: 0, unavailable: 1, provisional: 2, met: 3 })[a.status] -
      { unmet: 0, unavailable: 1, provisional: 2, met: 3 }[b.status],
  );
  const rows = view === "all" ? all : all.filter((r) => r.status !== "met");
  return (
    <section className="panel productivity-review">
      <div className="training-section-heading">
        <div>
          <h2>목표 대비 먼저 확인할 지표</h2>
          <p className="muted">
            {quality
              ? "조회 기간의 품질 지표와 적용 목표를 비교합니다. 잠정·비교 불가 사유를 먼저 확인하세요."
              : "기간 전체 비교 결과입니다. 생산량·공수의 일 합계 목표는 아래 일별 목표 비교에서 확인하세요."}
          </p>
        </div>
        <div className="training-tabs" role="group" aria-label="목표 비교 표시">
          <button
            className="secondary"
            aria-pressed={view === "attention"}
            onClick={() => setView("attention")}
          >
            확인 필요
          </button>
          <button
            className="secondary"
            aria-pressed={view === "all"}
            onClick={() => setView("all")}
          >
            전체 지표
          </button>
        </div>
      </div>
      <div className="productivity-review-grid">
        {rows.map((r) => (
          <article
            key={`${r.definition_id}-${r.unit}`}
            className={`productivity-review-card ${r.status}`}
          >
            <header>
              <strong>{r.name}</strong>
              <span>
                {
                  {
                    met: "달성",
                    unmet: "미달",
                    provisional: "잠정",
                    unavailable: "비교 불가",
                  }[r.status]
                }
              </span>
            </header>
            <p>
              실적 <b>{r.actual == null ? "미수집" : r.actual}</b> {r.unit} /
              목표{" "}
              {r.target == null ? "미설정·적용 불가" : `${r.target} ${r.unit}`}
            </p>
            <p>
              {r.direction === "higher"
                ? "높을수록 좋은 지표"
                : "낮을수록 좋은 지표"}{" "}
              · 달성률{" "}
              {r.achievement == null
                ? "산출 불가"
                : `${r.achievement.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}%`}
            </p>
            <small>
              {r.reason ||
                (r.status === "unmet"
                  ? "산식과 적용 목표를 확인한 뒤 아래 원자료에서 실적 누락·작업 조건을 검토하세요."
                  : "선택한 조회 범위의 목표 조건을 충족했습니다.")}
            </small>
            {r.target_is_synthetic && <small>가상 목표 적용</small>}
          </article>
        ))}
      </div>
      {!rows.length && (
        <p>
          {all.length
            ? "현재 기간 비교에서 확인이 필요한 지표가 없습니다. 일별 결과도 함께 확인하세요."
            : "비교할 지표 목표가 설정되지 않았습니다. 아래 실적과 산출 근거부터 확인하세요."}
        </p>
      )}
    </section>
  );
}
