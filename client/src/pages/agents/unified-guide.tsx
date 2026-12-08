import { Link, useSearchParams } from "react-router-dom";
import {
  ScanSearch,
  Truck,
  ClipboardCheck,
  Factory,
  ChartNoAxesCombined,
} from "lucide-react";
import { filterParams } from "../../workspace/api";
import type { FilterState } from "../fat/shared";
import { type Kind, type QRecord, domain } from "./shared";
import { PurchaseNext } from "./purchase-guide";
import { FatNext } from "./fat-guide";

export const questionGuide: Record<
  Kind,
  { title: string; help: string; basis: string }
> = {
  purchase_delays: {
    title: "늦어진 자재, 무엇부터 확인할까요?",
    help: "납기가 지났는데 아직 입고되지 않은 발주를 찾습니다.",
    basis: "자재 필요일 기준 · 미입고 잔량이 있는 납기 초과 발주를 집계합니다.",
  },
  fat_failures: {
    title: "어떤 시험이 자주 실패하나요?",
    help: "FAT 실패 항목과 반복 발생 기록을 확인합니다.",
    basis:
      "시험일 기준 · 실패 빈도는 원인이나 현재 고장 상태를 확정하지 않습니다.",
  },
  process_progress: {
    title: "계획보다 늦어진 공정은 어디인가요?",
    help: "승인 계획과 연결된 완료 실적을 비교합니다.",
    basis:
      "계획·실적의 기간 기준을 적용합니다. 같은 공정·단위별로 승인 계획에 연결된 완료량을 비교합니다.",
  },
  quality_summary: {
    title: "재시험 후 품질이 얼마나 개선됐나요?",
    help: "초회·최종 FAT 합격률과 최종 불합격 항목을 확인합니다.",
    basis:
      "최초 시험일 기준 · 종료일까지 기록된 재시험을 최종 판정에 반영합니다.",
  },
};
const icons = {
  purchase_delays: Truck,
  fat_failures: ClipboardCheck,
  process_progress: Factory,
  quality_summary: ChartNoAxesCombined,
};
export function UnifiedGuide({
  state,
  kind,
}: {
  state: FilterState;
  kind: Kind | "";
}) {
  const [, setParams] = useSearchParams();
  function choose(value: Kind) {
    const next = new URLSearchParams(state.params);
    next.set("query_type", value);
    if (
      next.get("area") &&
      next.get("area") !== "all" &&
      next.get("area") !== domain[value]
    )
      next.set("area", domain[value]);
    ["page", "source_page", "source_question"].forEach((key) =>
      next.delete(key),
    );
    setParams(next);
  }
  return (
    <>
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">INTEGRATED AI WORKSPACE</span>
          <h2>지금 확인할 업무를 고르면, 근거까지 연결합니다.</h2>
          <p>질문 선택 → 프로젝트·기간 확인 → 결과 조회 → 원자료 확인</p>
          <small>
            등록된 업무 기록 기반 집계 · 자유 질문의 생성 답변은 현재 지원하지
            않습니다.
          </small>
        </div>
        <ScanSearch size={46} aria-hidden="true" />
      </header>
      <section className="unified-question-grid" aria-label="추천 업무 질문">
        {(
          Object.entries(questionGuide) as [
            Kind,
            (typeof questionGuide)[Kind],
          ][]
        ).map(([value, info], index) => {
          const Icon = icons[value];
          return (
            <button
              key={value}
              aria-pressed={kind === value}
              onClick={() => choose(value)}
            >
              <div>
                <Icon size={24} aria-hidden="true" />
                <small>0{index + 1}</small>
              </div>
              <strong>{info.title}</strong>
              <span>{info.help}</span>
              <b>
                {kind === value
                  ? "선택됨 · 아래에서 조회 실행"
                  : "이 질문으로 시작 →"}
              </b>
            </button>
          );
        })}
      </section>
      {state.query.include_synthetic && (
        <div className="notice">
          샘플·가상 자료가 포함된 조회입니다.{" "}
          <Link to="/agents/query">실제 데이터로 돌아가기</Link>
        </div>
      )}
    </>
  );
}
export function UnifiedNext({ answer }: { answer: QRecord }) {
  if (
    answer.mode !== "structured" ||
    !answer.query_type ||
    answer.legacy_incomplete
  )
    return null;
  if (answer.query_type === "purchase_delays")
    return <PurchaseNext answer={answer} />;
  if (answer.query_type === "fat_failures") return <FatNext answer={answer} />;
  const quality = answer.query_type === "quality_summary";
  const scope = filterParams({
    project_id: answer.project_id,
    include_synthetic: answer.include_synthetic,
    start: answer.start,
    end: answer.end,
  });
  const current = filterParams({
    project_id: answer.project_id,
    include_synthetic: answer.include_synthetic,
    latest_only: true,
  });
  return (
    <section className="purchase-agent-next">
      <h2>
        {quality
          ? "불합격 근거를 확인하고 다음 시험을 준비하세요"
          : "차이가 있는 공정의 계획과 실적을 확인하세요"}
      </h2>
      <p>
        {quality
          ? "합격률과 원 시험·재시험 기록을 함께 검토하세요. 기록이 없거나 표본이 적으면 수치만으로 품질 개선을 단정할 수 없습니다."
          : "단위가 다른 수량은 합산하지 않습니다. 계획 연결 여부와 누락된 완료 실적을 먼저 확인하세요."}
      </p>
      <div className="actions">
        {quality ? (
          <>
            <Link to={`/dashboard/quality?${scope}`}>품질 현황 상세</Link>
            <Link to={`/fat/results?${current}`}>
              현재 최종 시험·재시험 확인
            </Link>
          </>
        ) : (
          <>
            <Link to={`/dashboard/production?${scope}`}>공정 진척 상세</Link>
            <Link to={`/process/results?${scope}`}>공정 계획·실적 확인</Link>
          </>
        )}
      </div>
      <small>
        {quality
          ? "품질 현황은 조회 기간을 유지하며, 현재 최종 시험은 기간 제한 없이 확인합니다."
          : "선택한 프로젝트와 기간을 유지합니다. 업무 수정 후 다시 조회하면 새 결과가 이력에 저장됩니다."}
      </small>
    </section>
  );
}
