import { Link } from "react-router-dom";
import { money, type Row } from "../../api";
import { Table } from "../../components/common";
import { measured, percent, seoulTime } from "./format";
const valid = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const difference = (a: unknown, b: unknown, format: (n: number) => string) =>
  valid(a) && valid(b)
    ? `${a - b > 0 ? "+" : ""}${format(a - b)}`
    : "비교 자료 부족";
export function PredictionResults({
  run,
  quoteId,
  projectId,
  synthetic,
}: {
  run: Row;
  quoteId: number;
  projectId?: number;
  synthetic: boolean;
}) {
  const cost = run.cost || {},
    days = run.days || {},
    margin = run.margin || {},
    risk = run.risk || {};
  const missing =
    !valid(cost.pred) ||
    !valid(days.pred) ||
    !valid(margin.expected) ||
    !valid(days.requested);
  const overall =
    missing && (!risk.overall || risk.overall === "정상")
      ? "판단 자료 부족"
      : risk.overall || "판단 자료 부족";
  const reasons = risk.reasons || {};
  const suffix = synthetic ? "&include_synthetic=true" : "";
  return (
    <>
      <div
        className="production-summary prediction-summary"
        aria-label="예측 결과 요약"
      >
        <article className="production-summary-card">
          <span>예상 원가</span>
          <strong>{money(cost.pred)}</strong>
          <small>{relativeResult(cost.pred, run.formula?.cost, "cost")}</small>
        </article>
        <article className="production-summary-card">
          <span>예상 소요일</span>
          <strong>{measured(days.pred, "일")}</strong>
          <small>{relativeResult(days.pred, days.requested, "days")}</small>
        </article>
        <article className="production-summary-card">
          <span>예상 마진</span>
          <strong>{percent(margin.expected)}</strong>
          <small>
            {relativeResult(margin.expected, margin.target, "margin")}
            <span className="prediction-conservative">
              보수적 예상 {percent(margin.conservative)}
            </span>
          </small>
        </article>
        <article
          className={`production-summary-card ${overall === "위험" ? "danger" : overall !== "정상" ? "warning" : ""}`}
        >
          <span>종합 위험</span>
          <strong>{overall}</strong>
          <small>
            {missing
              ? "일부 판단 자료가 없습니다. 항목별 사유를 확인하세요."
              : "실행 당시 입력과 모델 기준"}
          </small>
        </article>
      </div>
      <section className="panel prediction-range-panel">
        <h2>예상값이 달라질 수 있는 범위</h2>
        <div className="prediction-ranges">
          <Range
            title="원가 예측 범위"
            data={cost}
            target={run.formula?.cost}
            targetLabel="양식 원가"
            format={money}
          />
          <Range
            title="소요일 예측 범위"
            data={days}
            target={days.requested}
            targetLabel="요청 소요일"
            format={(n) => measured(n, "일")}
          />
        </div>
        <p className="production-muted">
          예측 범위는 실행 결과에 제공된 하한·상한입니다. 확정 금액이나 확정
          납품일이 아닙니다.
        </p>
      </section>
      <section className="panel prediction-review-panel">
        <h2>확인할 사항과 다음 업무</h2>
        <p className="production-muted">
          주의·위험으로 표시된 항목의 사유를 확인하고 연결된 업무에서
          검토하세요.
        </p>
        <div className="prediction-actions">
          {[
            {
              key: "gap",
              title: "양식 원가와의 차이",
              href: `/quotes/${quoteId}${synthetic ? "?include_synthetic=true" : ""}`,
              action: "견적 내역 검토",
            },
            {
              key: "delivery",
              title: "요청 소요일 충족",
              href: `/estimating/similar?quote_id=${quoteId}${suffix}`,
              action: "유사 사례 비교",
            },
            {
              key: "profit",
              title: "목표 마진 확보",
              href: projectId
                ? `/estimating/profitability?project_id=${projectId}${suffix}`
                : `/quotes/${quoteId}${synthetic ? "?include_synthetic=true" : ""}`,
              action: projectId ? "수익성 분석" : "견적금액 확인",
            },
          ].map((item) => (
            <article
              key={item.key}
              data-risk={risk[item.key] || "판단 자료 부족"}
            >
              <div className="panel-title">
                <h3>{item.title}</h3>
                <span>{risk[item.key] || "판단 자료 부족"}</span>
              </div>
              <p>
                {reasons[item.key] ||
                  "판단 근거가 없습니다. 견적 입력과 실행 결과를 확인하세요."}
              </p>
              <Link to={item.href}>{item.action} →</Link>
            </article>
          ))}
        </div>
      </section>
      <details className="panel prediction-details prediction-factor-details">
        <summary>예측에 영향을 준 요인</summary>
        <p className="production-muted">
          원가와 소요일에 영향을 준 입력값입니다. 원가는 비율, 소요일은 일
          단위로 표시합니다.
        </p>
        <Table
          rows={[
            ...(run.factors?.cost || []).map((r: Row) => ({
              ...r,
              target: "원가",
            })),
            ...(run.factors?.days || []).map((r: Row) => ({
              ...r,
              target: "납기",
            })),
          ]}
          columns={[
            ["target", "대상"],
            ["label", "영향 요인"],
            [
              "value",
              "입력값",
              (r) => (r.value == null ? "미확인" : String(r.value)),
            ],
            [
              "effect",
              "영향",
              (r) =>
                r.unit === "ratio"
                  ? percent(r.effect)
                  : measured(r.effect, "일"),
            ],
          ]}
        />
      </details>
    </>
  );
}
function Range({
  title,
  data,
  target,
  targetLabel,
  format,
}: {
  title: string;
  data: Row;
  target: unknown;
  targetLabel: string;
  format: (n: number) => string;
}) {
  const points = [data.low, data.high, data.pred, target].filter(valid),
    max = Math.max(1, ...points),
    min = Math.min(0, ...points);
  const position = (value: number) => (100 * (value - min)) / (max - min);
  const complete = valid(data.low) && valid(data.high) && data.low <= data.high;
  return (
    <section className="prediction-range">
      <h3>{title}</h3>
      <p>
        {valid(data.low) ? format(data.low) : "하한 미확인"} ~{" "}
        {valid(data.high) ? format(data.high) : "상한 미확인"}
      </p>
      {complete ? (
        <div
          className="prediction-range-track"
          role="img"
          aria-label={`${title}: ${format(data.low)}부터 ${format(data.high)}. 예측 ${valid(data.pred) ? format(data.pred) : "미확인"}. ${targetLabel} ${valid(target) ? format(target) : "미입력"}`}
        >
          <span
            className="prediction-range-band"
            style={{
              left: `${position(data.low)}%`,
              width: `${position(data.high) - position(data.low)}%`,
            }}
          />
          {valid(data.pred) && (
            <span
              className="prediction-range-point"
              style={{ left: `${position(data.pred)}%` }}
            />
          )}
          {valid(target) && (
            <span
              className="prediction-range-target"
              style={{ left: `${position(target)}%` }}
            />
          )}
        </div>
      ) : (
        <p className="production-muted">범위를 표시할 자료가 부족합니다.</p>
      )}
      <p className="production-muted">
        ● 예측 {valid(data.pred) ? format(data.pred) : "미확인"} · │{" "}
        {targetLabel} {valid(target) ? format(target) : "미입력"}
      </p>
    </section>
  );
}
export function RunComparison({
  current,
  other,
}: {
  current: Row;
  other: Row;
}) {
  const rows = [
    {
      label: "예상 원가",
      a: current.cost?.pred,
      b: other.cost?.pred,
      format: money,
    },
    {
      label: "예상 소요일",
      a: current.days?.pred,
      b: other.days?.pred,
      format: (n: number) => measured(n, "일"),
    },
    {
      label: "예상 마진",
      a: current.margin?.expected,
      b: other.margin?.expected,
      format: percent,
    },
  ];
  return (
    <div className="table-wrap">
      <table>
        <caption>선택한 두 실행 비교</caption>
        <thead>
          <tr>
            <th scope="col">항목</th>
            <th scope="col">
              표시 실행 #{current.id}
              <br />
              {seoulTime(current.created_at)}
            </th>
            <th scope="col">
              비교 실행 #{other.id}
              <br />
              {seoulTime(other.created_at)}
            </th>
            <th scope="col">표시 − 비교</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              <td>{r.format(r.a)}</td>
              <td>{r.format(r.b)}</td>
              <td>
                {r.label === "예상 마진"
                  ? difference(r.a, r.b, (n) => `${(n * 100).toFixed(1)}%p`)
                  : difference(r.a, r.b, r.format)}
              </td>
            </tr>
          ))}
          <tr>
            <th scope="row">모델 버전</th>
            <td>v{current.model?.version}</td>
            <td>v{other.model?.version}</td>
            <td>실행 당시 기준</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function relativeResult(
  value: unknown,
  baseline: unknown,
  kind: "cost" | "days" | "margin",
) {
  if (!valid(value) || !valid(baseline)) return "기준 대비 비교 자료 부족";
  const delta = value - baseline;
  if (delta === 0)
    return kind === "cost"
      ? "양식 원가와 같음"
      : kind === "days"
        ? "요청 소요일과 같음"
        : "목표 마진과 같음";
  if (kind === "cost")
    return `양식 원가보다 ${money(Math.abs(delta))} ${delta > 0 ? "높음" : "낮음"}`;
  if (kind === "days")
    return `요청보다 ${measured(Math.abs(delta), "일")} ${delta > 0 ? "더 필요" : "여유"}`;
  return `목표보다 ${(Math.abs(delta) * 100).toFixed(1)}%p ${delta > 0 ? "높음" : "낮음"}`;
}
