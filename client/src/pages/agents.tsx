import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { workspaceRequest, filterParams } from "../workspace/api";
import {
  Filters,
  useFatFilters,
  useMutation,
  type FilterState,
} from "./fat/shared";
import {
  Answer,
  areas,
  domain,
  queries,
  Select,
  type Area,
  type Kind,
  type QRecord,
} from "./agents/shared";
import { FatGuide, FatNext } from "./agents/fat-guide";
import { PurchaseGuide, PurchaseNext } from "./agents/purchase-guide";
import {
  UnifiedGuide,
  UnifiedNext,
  questionGuide,
} from "./agents/unified-guide";
import { AnalysisGuide, AnalysisHighlights } from "./agents/analysis-guide";
import { DomainEvidence } from "./agents/domain-evidence";
export { AgentDecisions } from "./agents/decisions";
export { AgentRecommendations } from "./agents/recommendations";
export { AgentHistory } from "./agents/history";

type Screen = "A01" | "A02" | "P05" | "F05";
const titles = {
  A01: "통합 AI 질의",
  A02: "생산/품질 분석",
  P05: "구매조달 AI Agent",
  F05: "FAT AI Agent",
};

export function AgentQuery({ screen }: { screen: Screen }) {
  const state = useFatFilters();
  const area =
    screen === "P05"
      ? "purchase"
      : screen === "F05"
        ? "fat"
        : ((Object.keys(areas).includes(state.params.get("area") ?? "")
            ? state.params.get("area")
            : "all") as Area);
  const choices = Object.fromEntries(
    Object.entries(queries).filter(([k]) =>
      screen === "A02"
        ? ["process_progress", "quality_summary"].includes(k)
        : area === "all" || domain[k as Kind] === area,
    ),
  );
  const selected = state.params.get("query_type") ?? "";
  const kind = (
    Object.keys(choices).includes(selected)
      ? selected
      : screen === "A02"
        ? "process_progress"
        : ""
  ) as Kind | "";
  const key = [
    screen,
    kind,
    area,
    state.query.project_id,
    state.query.start,
    state.query.end,
    state.query.include_synthetic,
  ].join("/");
  return (
    <div
      className={
        screen === "P05" ||
        screen === "F05" ||
        screen === "A01" ||
        screen === "A02"
          ? "purchase-workbench purchase-agent"
          : undefined
      }
    >
      <h1>{titles[screen]}</h1>
      {screen === "A02" ? (
        <AnalysisGuide state={state} kind={kind} />
      ) : screen === "A01" ? (
        <UnifiedGuide state={state} kind={kind} />
      ) : screen === "P05" ? (
        <PurchaseGuide state={state} />
      ) : (
        <FatGuide state={state} />
      )}
      {screen === "P05" && (
        <div className="purchase-section-heading">
          <h2>1. 분석할 프로젝트와 기간 선택</h2>
          <p>
            기간은 자재 필요일 기준입니다. 납기 초과 분석을 선택하면 질문을 직접
            입력하지 않아도 됩니다.
          </p>
        </div>
      )}
      {screen === "F05" && (
        <div className="purchase-section-heading">
          <h2>1. 분석할 프로젝트와 기간 선택</h2>
          <p>
            기간은 시험일 기준입니다. ‘실패·반복 항목 분석’을 선택하면 질문을
            직접 입력하지 않아도 됩니다.
          </p>
        </div>
      )}
      {screen === "A01" && (
        <div className="purchase-section-heading">
          <h2>조회할 프로젝트와 기간</h2>
          <p>
            {kind
              ? questionGuide[kind].basis
              : "위 질문 카드를 선택하면 해당 업무의 집계 기준을 안내합니다."}
          </p>
        </div>
      )}
      {screen === "A02" && (
        <div className="purchase-section-heading">
          <h2>분석할 프로젝트와 기간</h2>
          <p>
            {kind === "quality_summary"
              ? "최초 시험일 기준으로 조회하며, 종료일까지 기록된 재시험을 최종 판정에 반영합니다."
              : "승인 계획과 완료 실적을 조회합니다. 지표별 집계 기준과 계획 연결 여부는 결과의 산식·원자료에서 확인하세요."}
          </p>
        </div>
      )}
      <Filters
        state={state}
        domain={screen === "P05" ? "procurement" : "fat"}
        showSyntheticToggle={false}
      >
        {screen === "A01" && (
          <Select
            label="업무 범위"
            values={areas}
            value={area}
            onChange={(v) => state.set("area", v)}
          />
        )}
        <Select
          label={screen === "A02" ? "분석 지표" : "지원 질문"}
          values={choices}
          value={kind}
          onChange={(v) => state.set("query_type", v)}
          empty={
            screen === "A02"
              ? undefined
              : screen === "A01"
                ? "자유 질문 기록 (생성 답변 미지원)"
                : "자유 질문"
          }
        />
      </Filters>
      <Composer
        key={key}
        state={state}
        screen={screen}
        kind={kind}
        area={screen === "A02" ? "all" : area}
      />
      {state.query.project_id &&
        (screen === "P05" || screen === "F05") &&
        (screen === "P05" ? (
          <details className="purchase-agent-evidence">
            <summary>조달 원자료 펼치기 · 발주 및 대체품 근거</summary>
            <DomainEvidence state={state} purchase />
          </details>
        ) : (
          <details className="purchase-agent-evidence">
            <summary>FAT 원자료 펼치기 · 알람 및 사전점검 기록</summary>
            <DomainEvidence state={state} purchase={false} />
          </details>
        ))}
    </div>
  );
}
function Composer({
  state,
  screen,
  kind,
  area,
}: {
  state: FilterState;
  screen: Screen;
  kind: Kind | "";
  area: Area;
}) {
  const [text, setText] = useState(""),
    [answer, setAnswer] = useState<QRecord>();
  const action = useMutation();
  const { project_id, start, end, include_synthetic } = state.query;
  const links = filterParams({
    project_id,
    include_synthetic,
    ...(screen === "A02" ? { start, end } : {}),
  });
  const history = filterParams({
    project_id,
    include_synthetic,
    area: area === "all" ? null : area,
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    if (action.pending || !project_id || (!kind && !text.trim())) return;
    setAnswer(undefined);
    action.save(
      async () =>
        setAnswer(
          await workspaceRequest<QRecord>("/agents/questions", {}, "POST", {
            question:
              screen === "A02" && kind
                ? queries[kind]
                : text.trim() || (kind && queries[kind]),
            query_type: kind || null,
            project_id,
            start,
            end,
            include_synthetic,
            area,
          }),
        ),
      "조회 결과를 질문 이력에 저장했습니다.",
    );
  }
  return (
    <>
      <form
        className={
          screen === "P05" ||
          screen === "F05" ||
          screen === "A01" ||
          screen === "A02"
            ? "purchase-agent-composer"
            : undefined
        }
        onSubmit={submit}
      >
        {screen === "A02" && (
          <>
            <h2>
              {kind === "quality_summary"
                ? "초회·최종 품질 비교 준비"
                : "공정별 계획·실적 비교 준비"}
            </h2>
            <div className="unified-query-scope">
              <span>
                {project_id ? `프로젝트 #${project_id}` : "프로젝트 선택 필요"}
              </span>
              <span>
                {start || "시작 제한 없음"} ~ {end || "종료 제한 없음"}
              </span>
              <span>
                {include_synthetic ? "가상 자료 포함" : "실제 자료 기준"}
              </span>
            </div>
            <p>
              ‘지표 분석’을 누르면 조회 시점의 결과와 근거를 질문 이력에
              저장합니다. 조건을 바꾼 뒤에는 다시 분석하세요.
            </p>
          </>
        )}
        {screen === "A01" && (
          <>
            <h2>{kind ? questionGuide[kind].title : "자유 질문 기록"}</h2>
            <p>
              {kind
                ? "질문을 추가로 입력하지 않아도 조회할 수 있습니다. 아래 메모는 이력에 남으며 선택한 질문의 집계 조건을 변경하지 않습니다."
                : "질문을 이력에 저장합니다. 업무 데이터 분석 결과를 보려면 위의 추천 질문을 선택하세요."}
            </p>
            <div className="unified-query-scope">
              <span>
                {project_id ? `프로젝트 #${project_id}` : "프로젝트 선택 필요"}
              </span>
              <span>
                {start || "시작 제한 없음"} ~ {end || "종료 제한 없음"}
              </span>
              <span>
                {include_synthetic ? "가상 자료 포함" : "실제 자료 기준"}
              </span>
            </div>
          </>
        )}
        {screen === "P05" && (
          <>
            <h2>2. 분석 실행</h2>
            <p>
              {kind
                ? "납기 초과 미입고 발주를 업무 기록에서 집계합니다. 질문 입력은 선택 사항입니다."
                : "지원 질문에서 ‘납기 초과 미입고 발주’를 선택하세요. 자유 질문은 이력에 저장되지만 생성 답변은 제공되지 않습니다."}
            </p>
          </>
        )}
        {screen === "F05" && (
          <>
            <h2>2. 실패·반복 항목 분석 실행</h2>
            <p>
              {kind
                ? "선택한 범위의 시험 기록을 집계합니다. 질문 입력은 선택 사항입니다."
                : "지원 질문에서 FAT 실패와 반복 항목을 선택하세요. 자유 질문은 이력에만 저장되며 생성 답변은 제공되지 않습니다."}
            </p>
          </>
        )}
        {screen !== "A02" && (
          <label className="field">
            질문
            <textarea
              value={text}
              required={!kind}
              maxLength={2000}
              placeholder={kind ? queries[kind] : "질문을 입력하세요"}
              disabled={action.pending}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        )}
        {!project_id && <p>조회할 프로젝트를 선택하세요.</p>}
        <button
          className={
            screen === "P05" || screen === "A01" || screen === "A02"
              ? "primary"
              : undefined
          }
          disabled={!project_id || action.pending}
        >
          {(screen === "A01" || screen === "A02") && action.pending
            ? "근거 조회 중…"
            : screen === "A02"
              ? "지표 분석"
              : "질문 조회"}
        </button>
      </form>
      {action.feedback}
      {(screen === "A01" || screen === "A02") && action.pending && (
        <p role="status">선택한 범위의 업무 기록을 확인하고 있습니다…</p>
      )}
      {screen === "A02" && !answer && !action.pending && (
        <section className="unified-answer-placeholder">
          <h2>분석 결과가 여기에 표시됩니다</h2>
          <p>
            {kind === "quality_summary"
              ? "초회·최종 합격률, 두 비율의 차이, 최종 불합격 항목과 시험 근거를 확인할 수 있습니다."
              : "공정별 진척률, 지연 계획과 승인 계획·실적 원자료를 확인할 수 있습니다."}
          </p>
        </section>
      )}
      {screen === "A01" && !answer && !action.pending && (
        <section className="unified-answer-placeholder">
          <h2>조회 결과가 여기에 표시됩니다</h2>
          <p>
            {kind
              ? "프로젝트를 선택하고 ‘질문 조회’를 누르면 핵심 지표와 원자료 근거를 함께 확인할 수 있습니다."
              : "추천 질문을 선택해 분석을 시작하세요. 자유 질문은 이력에만 저장됩니다."}
          </p>
        </section>
      )}
      {screen === "P05" && action.pending && (
        <p role="status">발주 기록과 입고 근거를 확인하고 있습니다…</p>
      )}
      {screen === "F05" && action.pending && (
        <p role="status">시험 기록과 실패 근거를 확인하고 있습니다…</p>
      )}
      {answer && (
        <>
          <div
            className={
              screen === "P05" ||
              screen === "F05" ||
              screen === "A01" ||
              screen === "A02"
                ? "purchase-agent-answer"
                : undefined
            }
          >
            {screen === "A02" && <AnalysisHighlights answer={answer} />}
            <Answer
              row={answer}
              friendly={screen === "A01" || screen === "A02"}
            />
            {(screen === "A01" || screen === "A02") && (
              <p className="muted">
                이 결과는 조회 시점에 저장한 기록입니다. 최신 상태는 다시 질문
                조회하거나 원자료에서 확인하세요.
              </p>
            )}
          </div>
          {(screen === "A01" || screen === "A02") && (
            <UnifiedNext answer={answer} />
          )}
          {screen === "P05" && <PurchaseNext answer={answer} />}
          {screen === "F05" && <FatNext answer={answer} />}
        </>
      )}
      <nav className="actions" aria-label="후속 조회">
        <Link to={"/agents/history?" + history}>질문 이력</Link>
        {screen === "P05" && (
          <>
            <Link to={"/procurement/orders?" + links}>발주 원본</Link>
            <Link to={"/procurement/substitutes?" + links}>
              대체품 검토 근거
            </Link>
          </>
        )}
        {screen === "F05" && (
          <>
            <Link to={"/fat/alarms?" + links}>설비 알람 기록</Link>
            <Link to={"/fat/prechecks?" + links}>사전점검·조치 근거</Link>
          </>
        )}
      </nav>
    </>
  );
}
