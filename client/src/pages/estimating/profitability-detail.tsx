import { Link } from "react-router-dom";
import { money, type Row } from "../../api";
import { DataChart } from "../../components/workspace";
import { Table } from "../../components/common";
import { ProductionDialog } from "../dashboard/production-detail";
import { measured, modelStage, percent } from "./format";
export function missingReasons(row: Row): string[] {
  const reasons = [];
  if (!row.prediction_state || row.prediction_state === "missing")
    reasons.push("예측 미실행");
  else if (
    row.prediction_state !== "current" ||
    row.cost_pred == null ||
    row.days_pred == null
  )
    reasons.push("예측 재검토");
  if (row.actual_cost == null) reasons.push("정산 원가 미입력");
  if (row.actual_days == null) reasons.push("실제 소요일 미입력");
  if (row.actual_margin == null || row.target_margin == null)
    reasons.push("매출·마진 기준 부족");
  if (row.requested_days == null) reasons.push("요청 소요일 미입력");
  return reasons;
}
export function predictionLink(row: Row) {
  return `/estimating/predictions?quote_id=${row.quote_id}${row.prediction_id ? `&run=${row.prediction_id}` : ""}${row.is_synthetic ? "&include_synthetic=true" : ""}`;
}
export function ProfitDetail({ row, close }: { row: Row; close: () => void }) {
  const risk = row.kind === "risk";
  return (
    <ProductionDialog title={`${row.name} · 수익성 검토`} close={close}>
      <p>
        {row.project_code} · {row.is_synthetic ? "가상 자료 포함" : "실제 자료"}
      </p>
      {risk ? (
        <>
          <h3>현재 예측의 위험 사유</h3>
          <p>
            {row.risk} · 예상 마진 {percent(row.margin)}
          </p>
          <ul>
            {(row.reasons || []).map((reason: string, index: number) => (
              <li key={index}>{reason}</li>
            ))}
          </ul>
          <p>
            견적금액 {money(row.total_amount)} · 납기 초과 예상{" "}
            {measured(
              row.delivery_over_days == null
                ? null
                : Math.max(0, row.delivery_over_days),
              "일",
            )}
          </p>
        </>
      ) : (
        <>
          {missingReasons(row).length > 0 && (
            <p className="production-notice">
              확인할 자료: {missingReasons(row).join(" · ")}
            </p>
          )}
          {row.prediction_state === "historical" && (
            <p className="production-notice">
              이전 개정 견적의 예측입니다. 현재 견적의 예상값으로 사용하지
              않습니다.
            </p>
          )}
          {row.prediction_state === "stale" && (
            <p className="production-notice">
              예측 입력이 현재 견적과 다르거나 대조가 필요합니다. 다시 예측한 뒤
              비교하세요.
            </p>
          )}
          <div className="profit-detail-charts">
            <section>
              <h3>원가 비교</h3>
              <DataChart
                points={[
                  { label: "예상 원가", value: row.cost_pred ?? null },
                  { label: "정산 원가", value: row.actual_cost ?? null },
                ]}
                unit="원"
              />
            </section>
            <section>
              <h3>마진 비교</h3>
              <DataChart
                points={[
                  {
                    label: "목표",
                    value:
                      row.target_margin == null
                        ? null
                        : row.target_margin * 100,
                  },
                  {
                    label: "예상",
                    value:
                      row.expected_margin == null
                        ? null
                        : row.expected_margin * 100,
                  },
                  {
                    label: "정산",
                    value:
                      row.actual_margin == null
                        ? null
                        : row.actual_margin * 100,
                  },
                ]}
                unit="%"
              />
            </section>
            <section>
              <h3>소요일 비교</h3>
              <DataChart
                points={[
                  { label: "요청", value: row.requested_days ?? null },
                  { label: "예상", value: row.days_pred ?? null },
                  { label: "실제", value: row.actual_days ?? null },
                ]}
                unit="일"
              />
            </section>
          </div>
          <p>
            정산 마진의 매출 기준: {row.revenue_basis || "미확인"} ·{" "}
            {money(row.revenue)}
          </p>
          <p className="production-muted">
            원가·소요일 차이를 보여주는 비교입니다. 차이가 발생한 원인은 견적
            내역과 프로젝트 기록에서 확인하세요.
          </p>
          <details>
            <summary>상세 수치와 계산 기준</summary>
            <dl className="production-facts">
              <div>
                <dt>원가 오차율 (예상 − 정산) ÷ 정산</dt>
                <dd>{percent(row.cost_error)}</dd>
              </div>
              <div>
                <dt>실제 납기 초과</dt>
                <dd>
                  {measured(
                    row.actual_over_days == null
                      ? null
                      : Math.max(0, row.actual_over_days),
                    "일",
                  )}
                </dd>
              </div>
            </dl>
            <p>
              정산 원가가 0이거나 자료가 없으면 원가 오차율을 계산하지 않습니다.
            </p>
          </details>
        </>
      )}
      <p>
        모델 {row.model_version == null ? "미확인" : `v${row.model_version}`} ·{" "}
        {modelStage(row.model_stage)}
      </p>
      <div className="project-links">
        <Link className="primary" to={predictionLink(row)}>
          {row.prediction_state === "missing"
            ? "예측 실행하기"
            : "근거 예측 확인"}
        </Link>
        <Link to={`/quotes/${row.quote_id}`}>견적 검토</Link>
        <Link to={`/projects/${row.project_id}`}>프로젝트 정산 확인</Link>
      </div>
    </ProductionDialog>
  );
}
export function Structure({
  rows,
  target,
  group,
  chooseIndustry,
}: {
  rows: Row[];
  target: number | null;
  group: string;
  chooseIndustry: (value: string) => void;
}) {
  return (
    <>
      <p>
        목표 마진 {percent(target)} · 예측 자료가 없는 그룹은 평균을 계산하지
        않습니다.
      </p>
      <div className="profit-card-grid">
        {rows.map((row, index) => (
          <article className="profit-card" key={`${row.group}-${index}`}>
            <h3>
              {row.group}
              {row.is_synthetic ? " · 가상" : ""}
            </h3>
            <dl className="production-facts">
              <div>
                <dt>견적 규모</dt>
                <dd>{money(row.amount)}</dd>
              </div>
              <div>
                <dt>평균 예상 마진</dt>
                <dd>{percent(row.avg_margin)}</dd>
              </div>
            </dl>
            <p>
              견적 {row.quotes}건 중 유효한 예측 {row.predicted}건
            </p>
            {row.avg_margin != null && target != null && (
              <p>
                {row.avg_margin < target
                  ? `목표보다 ${((target - row.avg_margin) * 100).toFixed(1)}%p 낮음`
                  : `목표보다 ${((row.avg_margin - target) * 100).toFixed(1)}%p 높음`}
              </p>
            )}
            {group === "industry" && (
              <button
                className="secondary"
                onClick={() => chooseIndustry(row.group)}
              >
                이 산업군 프로젝트 분석
              </button>
            )}
          </article>
        ))}
      </div>
      {!rows.length && (
        <p className="production-empty">
          분석 범위에 견적 자료가 없습니다. 조회 조건을 조정하세요.
        </p>
      )}
      <details className="profit-evidence">
        <summary>그룹별 상세 수치</summary>
        <Table
          rows={rows}
          columns={[
            ["group", "구분"],
            [
              "is_synthetic",
              "데이터",
              (r) => (r.is_synthetic ? "가상" : "실제"),
            ],
            ["quotes", "견적 수"],
            ["amount", "견적 합계", (r) => money(r.amount)],
            ["predicted", "유효한 예측 수"],
            ["avg_margin", "평균 예상 마진", (r) => percent(r.avg_margin)],
          ]}
        />
      </details>
    </>
  );
}
