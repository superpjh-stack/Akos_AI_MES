import { ShieldCheck } from "lucide-react";
import type { Report } from "./types";
const number = (n: number) =>
  n.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
export function QualityGuide({ data }: { data?: Report }) {
  const first = data?.metrics.find((m) => m.key === "first_pass_rate");
  const final = data?.metrics.find((m) => m.key === "final_pass_rate");
  const delta =
    first?.value != null && final?.value != null
      ? final.value - first.value
      : null;
  return (
    <>
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">QUALITY KPI</span>
          <h2>첫 시험부터 재시험까지, 품질 변화를 확인하세요.</h2>
          <p>합격률 비교 → 목표 차이 확인 → 불합격 항목 선택 → 원 시험 확인</p>
          <small>시험 표본과 근거를 함께 봅니다. 미수집은 0%와 다릅니다.</small>
        </div>
        <ShieldCheck size={46} aria-hidden="true" />
      </header>
      <div className="analysis-quality-comparison">
        {(
          [
            ["초회 합격률", first],
            ["최종 합격률", final],
          ] as const
        ).map(([label, m]) => (
          <article key={label}>
            <span>{label}</span>
            <strong>
              {!data
                ? "—"
                : m?.value == null
                  ? "산출 불가"
                  : `${number(m.value)}%`}
            </strong>
            <small>
              {m?.numerator != null && m.denominator != null
                ? `합격 ${m.numerator} / 시험 체인 ${m.denominator}건`
                : "표본 수와 산식은 아래 지표에서 확인하세요"}
            </small>
          </article>
        ))}
        <article>
          <span>최종 − 초회</span>
          <strong>
            {!data
              ? "—"
              : delta == null
                ? "산출 불가"
                : `${delta > 0 ? "+" : ""}${number(delta)}%p`}
          </strong>
          <small>
            퍼센트포인트 차이 · 개선 원인이나 조치 효과를 단정하지 않습니다
          </small>
        </article>
      </div>
      <div className="purchase-section-heading">
        <h2>프로젝트·품질 조회 범위</h2>
        <p>
          FAT는 최초 시험일 기준이며, 종료일까지 기록된 재시험을 최종 판정에
          반영합니다. 고객 과거 클레임은 프로젝트 수주일 기준입니다.
        </p>
      </div>
    </>
  );
}
