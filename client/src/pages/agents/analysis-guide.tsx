import { Link } from "react-router-dom";
import { Factory, ClipboardCheck, ChartColumnIncreasing } from "lucide-react";
import type { FilterState } from "../fat/shared";
import type { Kind, QRecord } from "./shared";

export function AnalysisGuide({
  state,
  kind,
}: {
  state: FilterState;
  kind: Kind | "";
}) {
  return (
    <>
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">PRODUCTION & QUALITY</span>
          <h2>늦어진 공정과 품질 변화를, 근거로 확인하세요.</h2>
          <p>분석 목적 선택 → 프로젝트·기간 설정 → 지표 비교 → 원자료 확인</p>
          <small>승인 계획과 등록된 실적·시험 기록을 집계합니다.</small>
        </div>
        <ChartColumnIncreasing size={46} aria-hidden="true" />
      </header>
      <section className="analysis-mode-cards" aria-label="분석 목적 선택">
        <button
          aria-pressed={kind === "process_progress"}
          onClick={() => state.set("query_type", "process_progress")}
        >
          <Factory size={28} aria-hidden="true" />
          <strong>생산 진척 분석</strong>
          <span>
            승인 계획 대비 완료량과 기한이 지난 미완료 계획을 확인합니다.
          </span>
          <b>
            {kind === "process_progress"
              ? "선택됨 · 아래에서 지표 분석"
              : "생산 분석 선택 →"}
          </b>
        </button>
        <button
          aria-pressed={kind === "quality_summary"}
          onClick={() => state.set("query_type", "quality_summary")}
        >
          <ClipboardCheck size={28} aria-hidden="true" />
          <strong>FAT 품질 분석</strong>
          <span>
            초회·최종 합격률을 비교하고 최종 불합격 항목을 확인합니다.
          </span>
          <b>
            {kind === "quality_summary"
              ? "선택됨 · 아래에서 지표 분석"
              : "품질 분석 선택 →"}
          </b>
        </button>
      </section>
      {state.query.include_synthetic && (
        <div className="notice">
          샘플·가상 자료가 포함된 분석입니다.{" "}
          <Link to="/agents/analysis">실제 데이터로 돌아가기</Link>
        </div>
      )}
    </>
  );
}
const number = (value: number) =>
  value.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
export function AnalysisHighlights({ answer }: { answer: QRecord }) {
  if (answer.mode !== "structured" || answer.legacy_incomplete) return null;
  if (answer.query_type === "process_progress") {
    const groups = [...answer.groups].sort(
      (a, b) => (b.delayed_plans ?? 0) - (a.delayed_plans ?? 0),
    );
    const delayed = groups.filter((g) => (g.delayed_plans ?? 0) > 0).length;
    return (
      <section className="panel analysis-highlights">
        <h2>먼저 확인할 공정</h2>
        <p>
          {delayed
            ? `기한 경과 미완료 계획이 있는 공정·단위 그룹 ${delayed}개입니다. 지연 계획이 많은 순서로 표시합니다.`
            : "집계된 그룹에서 기한 경과 미완료 계획이 확인되지 않았습니다. 계획·실적 누락 여부도 함께 확인하세요."}
        </p>
        {!groups.length && (
          <p>
            선택한 기간에 비교할 계획·실적이 없습니다. 프로젝트와 조회 기간을
            확인하세요.
          </p>
        )}
        <div className="analysis-progress-list">
          {groups.map((g, i) => (
            <article key={`${g.process_code}-${g.unit}-${i}`}>
              <header>
                <strong>
                  {g.process_code} <small>({g.unit})</small>
                </strong>
                <span>
                  {g.progress_percent == null
                    ? "진척률 산출 불가"
                    : `${number(g.progress_percent)}%`}
                </span>
              </header>
              <div className="analysis-progress-track" aria-hidden="true">
                <span
                  style={{
                    width: `${Math.min(100, Math.max(0, g.progress_percent ?? 0))}%`,
                  }}
                />
              </div>
              <p>
                계획 {g.planned == null ? "미수집" : number(g.planned)} / 완료{" "}
                {g.completed == null ? "미수집" : number(g.completed)} {g.unit}
                <b>
                  {g.delayed_plans == null
                    ? "지연 계획 미확인"
                    : `지연 계획 ${g.delayed_plans}건`}
                </b>
              </p>
            </article>
          ))}
        </div>
        <small>
          막대는 100%까지 표시하며 초과 진척률은 숫자로 표시합니다. 단위가 다른
          수량은 합산하지 않습니다. 산출 불가는 0%와 다릅니다.
        </small>
      </section>
    );
  }
  if (answer.query_type !== "quality_summary") return null;
  const first = answer.metrics.find((m) => m.key === "first_pass_rate");
  const final = answer.metrics.find((m) => m.key === "final_pass_rate");
  const change =
    first?.value != null && final?.value != null
      ? final.value - first.value
      : null;
  return (
    <section className="panel analysis-highlights">
      <h2>초회와 최종 품질 비교</h2>
      <div className="analysis-quality-comparison">
        {(
          [
            ["초회 합격률", first],
            ["최종 합격률", final],
          ] as const
        ).map(([label, raw]) => {
          const m = raw as typeof first;
          return (
            <article key={String(label)}>
              <span>{String(label)}</span>
              <strong>
                {m?.value == null ? "산출 불가" : `${number(m.value)}%`}
              </strong>
              <small>
                {m?.numerator != null && m?.denominator != null
                  ? `합격 ${m.numerator} / 시험 체인 ${m.denominator}건`
                  : "표본 수는 아래 지표의 근거를 확인하세요"}
              </small>
            </article>
          );
        })}
        <article>
          <span>최종 − 초회</span>
          <strong>
            {change == null
              ? "산출 불가"
              : `${change > 0 ? "+" : ""}${number(change)}%p`}
          </strong>
          <small>퍼센트포인트 차이 · 개선 원인을 뜻하지 않습니다</small>
        </article>
      </div>
      <p>
        조회 기간에 시작한 최초 시험과 종료일까지의 재시험을 비교합니다. 표본이
        없으면 0%로 표시하지 않습니다.
      </p>
    </section>
  );
}
