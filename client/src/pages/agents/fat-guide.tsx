import { Link } from "react-router-dom";
import { Activity, ArrowRight, ClipboardCheck, ScanSearch } from "lucide-react";
import { filterParams } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import { useProcessData } from "../process/shared";
import type { FilterState } from "../fat/shared";
import type { QRecord } from "./shared";

export function FatGuide({ state }: { state: FilterState }) {
  const sample = useProcessData<Page<{ id: number; label: string }>>(
    "/fat/references/projects",
    { search: "SAMPLE-PRECHECK-100", include_synthetic: true, page_size: 5 },
  );
  const project = sample?.data?.items.find((row) =>
    row.label.includes("SAMPLE-PRECHECK-100"),
  );
  const scope = filterParams({
    project_id: state.query.project_id,
    include_synthetic: state.query.include_synthetic,
  });
  return (
    <>
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">FAT ASSISTANT</span>
          <h2>실패한 시험을 살펴보고, 다음 점검을 준비하세요.</h2>
          <p>
            시험 기록에서 실패·반복 항목을 찾고, 원 시험과 품질기준을 확인해
            후속 점검으로 연결합니다.
          </p>
          <small>
            업무 기록 기반 집계 · 원인 진단과 자유 질문 생성 답변은 지원하지
            않습니다.
          </small>
        </div>
        <ScanSearch size={46} aria-hidden="true" />
      </header>
      <div className="risk-sample-access">
        <div>
          <strong>
            {state.query.include_synthetic
              ? "샘플·가상 데이터가 포함된 조회입니다"
              : "처음이라면 샘플로 분석 흐름을 확인하세요"}
          </strong>
          <span>
            실패 시험과 연결된 품질기준·사전점검 사례를 확인할 수 있습니다.
          </span>
        </div>
        {project ? (
          <Link
            to={`/fat/assistant?project_id=${project.id}&include_synthetic=true&query_type=fat_failures`}
          >
            샘플로 체험하기 <ArrowRight size={14} />
          </Link>
        ) : (
          <span>
            {!sample
              ? "샘플 프로젝트 확인 중…"
              : sample.error
                ? "샘플 조회에 실패했습니다. 아래에서 프로젝트를 선택하세요."
                : "접근 가능한 샘플이 없습니다."}
          </span>
        )}
        {state.query.include_synthetic && (
          <Link to="/fat/assistant?query_type=fat_failures">
            실제 데이터로 돌아가기
          </Link>
        )}
      </div>
      <section className="purchase-agent-tasks" aria-label="FAT 업무 선택">
        <button
          aria-pressed={state.params.get("query_type") === "fat_failures"}
          onClick={() => state.set("query_type", "fat_failures")}
        >
          <ScanSearch size={24} />
          <small>분석 준비</small>
          <strong>실패·반복 항목 분석</strong>
          <span>선택한 프로젝트의 실패 시험과 반복 항목을 집계합니다.</span>
          <b>선택 후 아래에서 질문 조회 →</b>
        </button>
        <Link to={`/fat/alarms?${scope}`}>
          <Activity size={24} />
          <small>관련 기록 확인</small>
          <strong>알람 흐름 살펴보기</strong>
          <span>설비별 알람과 발생·해제 기록을 확인합니다.</span>
          <b>PLC/알람로그분석 열기 →</b>
        </Link>
        <Link to={`/fat/prechecks?${scope}`}>
          <ClipboardCheck size={24} />
          <small>점검 실행</small>
          <strong>다음 시험 전 점검</strong>
          <span>실패 근거와 승인 품질기준을 보고 담당자를 지정합니다.</span>
          <b>사전점검 추천 열기 →</b>
        </Link>
      </section>
    </>
  );
}

export function FatNext({ answer }: { answer: QRecord }) {
  if (answer.mode !== "structured" || answer.query_type !== "fat_failures")
    return null;
  const scope = {
    project_id: answer.project_id,
    include_synthetic: answer.include_synthetic,
  };
  return (
    <section className="purchase-agent-next">
      <h2>분석 근거를 확인하고, 다음 시험을 준비하세요.</h2>
      <p>
        실패 빈도는 원인이나 현재 고장 상태를 확정하지 않습니다. 원 시험과 후속
        재시험을 확인한 뒤 점검을 등록하세요.
      </p>
      <div className="actions">
        <Link
          to={`/fat/failures?${filterParams({ ...scope, start: answer.start, end: answer.end })}`}
        >
          조회 기간의 반복 Fail 상세
        </Link>
        <Link
          to={`/fat/results?${filterParams({ ...scope, latest_only: true })}`}
        >
          현재 최종 시험·재시험 등록
        </Link>
        <Link to={`/fat/prechecks?${filterParams(scope)}`}>
          사전점검 등록·완료 처리
        </Link>
      </div>
      <small>
        최종 시험과 사전점검은 기간 제한 없이 연결합니다. 조치 후 다시 분석하면
        최신 기록으로 결과가 저장됩니다.
      </small>
    </section>
  );
}
