import { Link } from "react-router-dom";
import { ArrowRight, Boxes, RefreshCw, ScanSearch, Truck } from "lucide-react";
import { filterParams } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import { useProcessData } from "../process/shared";
import type { FilterState } from "../fat/shared";
import type { QRecord } from "./shared";

export function PurchaseGuide({ state }: { state: FilterState }) {
  const sample = useProcessData<Page<{ id: number; label: string }>>(
    "/procurement/references/projects",
    { search: "SAMPLE-PROCUREMENT-100", include_synthetic: true, page_size: 5 },
  );
  const project = sample?.data?.items.find((row) =>
    row.label.includes("SAMPLE-PROCUREMENT-100"),
  );
  const query = filterParams({
    project_id: state.query.project_id,
    include_synthetic: state.query.include_synthetic,
  });
  const ready = !!state.query.project_id;
  return (
    <>
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">PROCUREMENT ASSISTANT</span>
          <h2>구매 현황을 읽고, 다음 일을 찾으세요.</h2>
          <p>
            프로젝트를 선택하면 납기 초과 발주를 분석하고 원본 근거와 후속
            작업으로 연결합니다.
          </p>
          <small>
            업무 기록 기반 분석 · 자유 질문 생성 답변은 현재 지원하지 않습니다.
          </small>
        </div>
        <ScanSearch size={46} aria-hidden="true" />
      </header>
      <div className="risk-sample-access">
        <div>
          <strong>
            {state.query.include_synthetic
              ? "샘플·가상 데이터가 포함된 조회입니다"
              : "처음이라면 샘플로 시작하세요"}
          </strong>
          <span>
            발주 100건과 연결된 입고·대체품 사례로 업무 흐름을 확인할 수
            있습니다.
          </span>
        </div>
        {project ? (
          <Link
            to={`/procurement/assistant?project_id=${project.id}&include_synthetic=true&query_type=purchase_delays`}
          >
            샘플로 체험하기 <ArrowRight size={14} />
          </Link>
        ) : (
          <span>
            {!sample
              ? "샘플 프로젝트 확인 중…"
              : sample.error
                ? "샘플 조회에 실패했습니다. 아래에서 프로젝트를 선택하세요."
                : "접근 가능한 샘플이 없습니다. 아래에서 프로젝트를 선택하세요."}
          </span>
        )}
      </div>
      <section className="purchase-agent-tasks" aria-label="구매조달 업무 선택">
        <button
          disabled={!ready}
          aria-pressed={state.params.get("query_type") === "purchase_delays"}
          onClick={() => state.set("query_type", "purchase_delays")}
        >
          <Truck size={24} />
          <small>분석 준비</small>
          <strong>납기 초과 분석</strong>
          <span>미입고 잔량이 있는 지연 발주를 찾습니다.</span>
          <b>
            {ready
              ? "선택 후 아래에서 질문 조회"
              : "먼저 프로젝트를 선택하세요"}
          </b>
        </button>
        <Link to={`/procurement/materials?${query}`}>
          <Boxes size={24} />
          <small>업무 화면 이동</small>
          <strong>자재 사용처 찾기</strong>
          <span>입고 LOT의 사용처와 남은 수량을 확인합니다.</span>
          <b>자재이력조회 열기 →</b>
        </Link>
        <Link to={`/procurement/substitutes?${query}`}>
          <RefreshCw size={24} />
          <small>업무 화면 이동</small>
          <strong>대체품 검토</strong>
          <span>원품과 후보 규격, 호환 근거를 비교합니다.</span>
          <b>대체품추천 열기 →</b>
        </Link>
      </section>
    </>
  );
}

export function PurchaseNext({ answer }: { answer: QRecord }) {
  if (answer.mode !== "structured" || answer.query_type !== "purchase_delays")
    return null;
  const overdue = answer.metrics.find(
    (metric) => metric.key === "overdue",
  )?.value;
  const scope = {
    project_id: answer.project_id,
    include_synthetic: answer.include_synthetic,
  };
  const riskQuery = filterParams({
    ...scope,
    start: answer.start,
    end: answer.end,
    status: "납기 초과",
  });
  return (
    <section className="purchase-agent-next">
      <h2>
        {overdue === 0
          ? "조회 범위에 납기 초과 미입고 발주가 없습니다"
          : "근거 확인 후 바로 처리하세요"}
      </h2>
      <p>
        {overdue === 0
          ? "지연 예상이나 약속일 누락은 별도로 확인하세요. 이 결과는 선택한 프로젝트와 기간에 한정됩니다."
          : "납기리스크분석에서 필요일·약속일·잔량을 확인하고, 실제 입고나 변경된 납기를 원본 발주에 반영하세요."}
      </p>
      <div className="actions">
        <Link to={`/procurement/risks?${riskQuery}`}>납기 초과 발주 확인</Link>
        <Link to={`/procurement/orders?${filterParams(scope)}`}>
          발주 수정·입고 등록
        </Link>
        <Link to={`/procurement/substitutes?${filterParams(scope)}`}>
          대체품 검토
        </Link>
      </div>
      <small>
        업무 처리 후 다시 조회하면 최신 자료로 새 분석이 저장됩니다.
      </small>
    </section>
  );
}
