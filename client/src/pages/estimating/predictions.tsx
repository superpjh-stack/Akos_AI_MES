import { ModelMethod } from "./model-method";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { can, money, request, type Row } from "../../api";
import {
  Badge,
  ErrorBox,
  Loading,
  Table,
  useData,
} from "../../components/common";
import { measured, modelStage, seoulTime } from "./format";
import { positive, QuotePicker, useEstimatingQuery } from "./selection";
import { PredictionResults, RunComparison } from "./prediction-results";

export function PredictionWorkspace({ user }: { user: Row }) {
  const { params } = useEstimatingQuery();
  const id = positive(params.get("quote_id"));
  return (
    <div className="production-workbench prediction-workbench">
      <header className="production-heading">
        <div>
          <p className="production-eyebrow">ESTIMATING · COST & DELIVERY</p>
          <h1>원가납기예측관리</h1>
          <p>예상 원가·소요일·마진을 확인하고 제안할 견적을 검토하세요.</p>
        </div>
      </header>
      <ol className="similar-steps" aria-label="예측 진행 순서">
        <li>1. 저장된 견적 선택</li>
        <li>2. 준비 상태 확인 후 실행</li>
        <li>3. 원가·소요일·마진 검토</li>
      </ol>
      {id ? (
        <PredictionEvidence key={id} id={id} user={user} />
      ) : (
        <>
          <QuotePicker
            title="예측할 견적"
            showSyntheticToggle={false}
            layout="cards"
          />
          <section className="production-onboarding">
            <div>
              <h2>예측할 견적을 선택하세요</h2>
              <p>
                품목과 내역을 저장한 견적을 선택하면 실행 준비 상태를 확인할 수
                있습니다.
              </p>
              <Link
                to={`/estimating/automation${params.get("include_synthetic") === "true" ? "?include_synthetic=true" : ""}`}
              >
                견적 작성
              </Link>
            </div>
            <button className="primary" disabled>
              AI 예측 실행
            </button>
          </section>
        </>
      )}
    </div>
  );
}
function PredictionEvidence({ id, user }: { id: number; user: Row }) {
  const quote = useData<Row>(`/quotes/${id}`),
    active = useData<Row>("/models/active");
  const history = useData<{ items: Row[]; saved_inputs: Row[] }>(
    `/quotes/${id}/predictions`,
  );
  const { params, update } = useEstimatingQuery();
  const [choosing, setChoosing] = useState(false),
    [running, setRunning] = useState(false),
    [failure, setFailure] = useState("");
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const [completedRun, setCompletedRun] = useState<number | null>(null);
  const [compare, setCompare] = useState<number | null>(null);
  const runs = history.data?.items || [];
  const selected = positive(params.get("run"));
  const current = selected ? runs.find((row) => row.id === selected) : runs[0];
  const other = runs.find(
    (row) => row.id === compare && row.id !== current?.id,
  );
  useEffect(() => {
    if (
      completedRun &&
      current?.id === completedRun &&
      !history.busy &&
      resultHeading.current
    ) {
      resultHeading.current.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
      resultHeading.current.focus({ preventScroll: true });
      setCompletedRun(null);
    }
  }, [completedRun, current?.id, history.busy]);
  const hasLines = quote.data?.items?.some((item: Row) => item.lines?.length);
  const allowed = can(user, "quotes");
  const ready =
    !quote.busy &&
    !active.busy &&
    !!active.data &&
    !active.error &&
    !quote.error &&
    hasLines &&
    allowed;
  const preparation =
    quote.busy || active.busy
      ? "견적과 실행 준비 상태를 확인하고 있습니다."
      : quote.error
        ? "기준 견적을 불러오지 못했습니다. 다시 불러오기를 눌러주세요."
        : !allowed
          ? "현재 계정에는 예측 실행 권한이 없습니다."
          : !hasLines
            ? "품목과 견적 내역을 작성한 뒤 저장하세요."
            : active.error
              ? "운영 모델 정보를 불러오지 못했습니다. 다시 조회하세요."
              : !active.data
                ? "활성 모델이 없습니다. 모델 관리 담당자에게 운영 모델 등록을 요청하세요."
                : "저장된 견적 입력값으로 예측합니다. 실행 결과는 이력에 저장됩니다.";
  function reload() {
    quote.reload();
    active.reload();
    history.reload();
  }
  async function predict() {
    if (running || !ready) return;
    setRunning(true);
    setFailure("");
    try {
      const run = await request<Row>(`/quotes/${id}/predict`, "POST");
      setCompletedRun(run.id);
      update({ run: run.id });
      setCompare(null);
      quote.reload();
      history.reload();
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setRunning(false);
    }
  }
  return (
    <>
      <ErrorBox
        message={failure || quote.error || active.error || history.error}
      />
      {(quote.error || active.error || history.error) && (
        <button className="secondary" onClick={reload}>
          다시 불러오기
        </button>
      )}
      <section className="panel prediction-baseline">
        <div className="panel-title">
          <div>
            <h2>
              {quote.data
                ? `${quote.data.project.name} · v${quote.data.version}`
                : "선택한 견적"}
            </h2>
            <p>
              {quote.data?.project.project_code} ·{" "}
              {quote.data?.project.customer || "고객 미확인"}
            </p>
            {quote.data?.is_synthetic && <Badge value="가상 데이터" />}
          </div>
          <div className="actions">
            <Link
              to={`/quotes/${id}${quote.data?.is_synthetic ? "?include_synthetic=true" : ""}`}
            >
              {allowed ? "견적 수정" : "견적 내역 보기"}
            </Link>
            <button
              className="secondary"
              disabled={running}
              aria-expanded={choosing}
              onClick={() => setChoosing(!choosing)}
            >
              다른 견적 선택
            </button>
          </div>
        </div>
        <dl className="production-facts">
          <div>
            <dt>견적금액</dt>
            <dd>{money(quote.data?.totals?.total_amount)}</dd>
          </div>
          <div>
            <dt>양식 원가</dt>
            <dd>{money(quote.data?.totals?.formula_cost)}</dd>
          </div>
          <div>
            <dt>요청 소요일</dt>
            <dd>{measured(quote.data?.project?.requested_days, "일")}</dd>
          </div>
          <div>
            <dt>장비 구성</dt>
            <dd>
              {Array.from(
                new Set(
                  (quote.data?.items || []).map(
                    (item: Row) => item.equipment_type,
                  ),
                ),
              ).join(", ") || "미입력"}
            </dd>
          </div>
        </dl>
        <section className="prediction-readiness" aria-label="예측 실행 준비">
          <div className="prediction-readiness-top">
            <div>
              <h3>
                {running
                  ? "예측 결과를 계산하고 있습니다"
                  : ready
                    ? "예측할 준비가 되었습니다"
                    : "실행 전 확인이 필요합니다"}
              </h3>
              <p
                id="prediction-preparation"
                role={running ? "status" : undefined}
              >
                {running
                  ? "완료되면 아래 결과로 이동합니다. 실행 결과는 이력에 저장됩니다."
                  : preparation}
              </p>
            </div>
            <button
              className="primary"
              aria-describedby="prediction-preparation"
              disabled={running || !ready}
              onClick={predict}
            >
              {running ? "예측 중…" : "AI 예측 실행"}
            </button>
          </div>
          <ul className="prediction-checklist">
            <li data-ready={!!hasLines && !quote.error}>
              <strong>견적 내역</strong>
              <span>
                {quote.busy
                  ? "확인 중"
                  : quote.error
                    ? "조회 실패"
                    : hasLines
                      ? "저장된 내역 있음"
                      : "품목·내역 저장 필요"}
              </span>
            </li>
            <li data-ready={!!active.data && !active.error}>
              <strong>운영 모델</strong>
              <span>
                {active.busy
                  ? "확인 중"
                  : active.error
                    ? "조회 실패"
                    : active.data
                      ? `v${active.data.version} · ${modelStage(active.data.data_stage)}`
                      : "활성 모델 없음"}
              </span>
            </li>
            <li data-ready={allowed}>
              <strong>실행 권한</strong>
              <span>{allowed ? "실행 가능" : "조회만 가능"}</span>
            </li>
          </ul>
        </section>
        <ModelMethod model={active.data} title="다음 예측에 사용할 모델" />
        {quote.data?.prediction_stale && (
          <p className="production-notice">
            최근 예측은 현재 저장된 견적과 입력이 다르거나 대조가 필요합니다.
            최신 견적을 판단하려면 다시 예측하세요.
          </p>
        )}
        {quote.data?.bom?.state === "unavailable" && (
          <p className="production-notice">
            확정 시점 BOM 자료가 보관되지 않아 해당 입력값을 확인할 수 없습니다.
          </p>
        )}
        {quote.data?.bom?.state === "project" && (
          <p className="production-notice">
            BOM 입력은 현재 프로젝트 자료를 사용합니다.
          </p>
        )}
      </section>
      {choosing && (
        <QuotePicker
          title="다른 기준 견적 선택"
          layout="cards"
          showSyntheticToggle={false}
          disabled={running}
          onSelect={(quoteId) => update({ quote_id: quoteId, run: null })}
        />
      )}
      {history.busy ? (
        <Loading />
      ) : current ? (
        <>
          {running && (
            <p className="production-notice">
              새 예측을 계산 중입니다. 아래는 이전에 저장된 실행 결과입니다.
            </p>
          )}
          <div className="prediction-result-heading">
            <h2 ref={resultHeading} tabIndex={-1}>
              예측 결과
            </h2>
            <p>예상값과 확인할 사항을 검토한 뒤 견적·납기 조건을 결정하세요.</p>
          </div>
          <div className="prediction-run-label">
            <strong>
              {current.id === runs[0]?.id ? "최근 실행" : "이전 실행"} #
              {current.id}
            </strong>
            <span>
              {seoulTime(current.created_at)} · 모델 v{current.model?.version} ·{" "}
              {modelStage(current.model?.data_stage)}
            </span>
            <span>아래 결과는 이 실행 당시 입력 기준입니다.</span>
          </div>
          <ModelMethod model={current.model} title="이 결과에 사용된 모델" />
          <PredictionResults
            run={current}
            quoteId={id}
            projectId={quote.data?.project_id}
            synthetic={!!quote.data?.is_synthetic}
          />
        </>
      ) : (
        !history.error && (
          <section className="production-empty">
            <h2>
              {selected
                ? "선택한 실행을 찾을 수 없습니다"
                : "아직 예측 결과가 없습니다"}
            </h2>
            <p>
              {selected
                ? "다른 견적의 실행이거나 조회할 수 없는 기록입니다."
                : "위에서 실행 준비 상태를 확인한 뒤 AI 예측 실행을 눌러주세요."}
            </p>
            {selected && (
              <button
                className="secondary"
                onClick={() => update({ run: null })}
              >
                최근 실행 보기
              </button>
            )}
          </section>
        )
      )}
      <details className="panel prediction-details">
        <summary>이전 실행 선택·비교 ({runs.length}건)</summary>
        <p>
          현재 표시한 결과와 이전 결과를 나란히 비교합니다. 입력값이나 모델
          버전이 다르면 결과 차이에 함께 영향을 줄 수 있습니다.
        </p>
        {runs.length < 2 && (
          <p className="production-muted">
            예측을 두 번 이상 실행하면 이전 결과와의 차이를 비교할 수 있습니다.
          </p>
        )}
        <div className="form-grid">
          <label className="field">
            <span>화면에 표시할 실행</span>
            <select
              value={current?.id || ""}
              onChange={(e) => {
                update({ run: Number(e.target.value) });
                setCompare(null);
              }}
            >
              <option value="" disabled>
                실행 선택
              </option>
              {runs.map((run) => (
                <option key={run.id} value={run.id}>
                  #{run.id} · {seoulTime(run.created_at)} · 모델 v
                  {run.model?.version}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>비교할 이전 실행</span>
            <select
              disabled={runs.length < 2}
              value={other?.id || ""}
              onChange={(e) => setCompare(positive(e.target.value))}
            >
              <option value="">비교 안 함</option>
              {runs
                .filter((run) => run.id !== current?.id)
                .map((run) => (
                  <option key={run.id} value={run.id}>
                    #{run.id} · {seoulTime(run.created_at)}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {current && other && <RunComparison current={current} other={other} />}
      </details>
      <details className="panel prediction-details">
        <summary>현재 저장된 입력·운영 모델 확인</summary>
        <p>
          {active.data
            ? `모델 v${active.data.version} · ${modelStage(active.data.data_stage)}`
            : "활성 모델이 없습니다."}
        </p>
        <FeatureTable rows={history.data?.saved_inputs || []} />
      </details>
      {current && (
        <details className="panel prediction-details">
          <summary>실행 #{current.id} 상세 근거·입력값</summary>
          <p>
            실행 시각 {seoulTime(current.created_at)} · BOM 특징{" "}
            {current.bom_used ? "사용" : "미수집"}
          </p>
          <FeatureTable rows={current.inputs || []} />
        </details>
      )}
    </>
  );
}
function FeatureTable({ rows }: { rows: Row[] }) {
  return (
    <Table
      rows={rows}
      columns={[
        ["label", "특징"],
        [
          "value",
          "값",
          (row) => (row.value == null ? "미확인" : String(row.value)),
        ],
      ]}
    />
  );
}
