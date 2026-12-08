import { useState } from "react";
import { Download, ChartColumnIncreasing } from "lucide-react";
import { Link } from "react-router-dom";
import { can, downloadData, type Row } from "../../api";
import { ErrorBox, Panel } from "../../components/common";
import type { Page, SeriesPoint } from "../../workspace/types";
import { Filters, Grid, Pager, stamp } from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import {
  AreaSelect,
  areas,
  labels,
  Select,
  type Area,
  type Preview,
  type SourceRow,
  type useDataFilters,
} from "./shared";

type State = ReturnType<typeof useDataFilters>;
const metrics = {
  purchases: { id: "promise_days", name: "평균 약속 리드타임", unit: "일" },
  fat: { id: "failure_rate", name: "시험 실패율", unit: "%" },
  process: { id: "actual_hours", name: "총 작업시간", unit: "시간" },
};
const dayLabels = {
  purchases: "발주일",
  fat: "시험일",
  process: "작업 시작일 (서울)",
};
const firstFields: Record<Area, (keyof SourceRow)[]> = {
  purchases: ["reference", "material", "quantity", "unit", "ordered_on"],
  fat: ["item_code", "product_code", "tested_on", "result"],
  process: ["process_code", "lot", "quantity", "unit", "hours", "started_at"],
};
function renderValue(row: SourceRow, field: keyof SourceRow) {
  const value = row[field];
  if (value == null) return "미수집";
  if (typeof value === "boolean") return value ? "예" : "아니오";
  if (field === "started_at" || field === "ended_at")
    return stamp(String(value));
  return String(value);
}
function Records({
  state,
  data,
  fields,
}: {
  state: State;
  data: Page<SourceRow>;
  fields: (keyof SourceRow)[];
}) {
  return (
    <>
      <Grid
        rows={data.items}
        empty="조건에 해당하는 원자료가 없습니다."
        columns={[
          [
            "원자료",
            (r) => {
              return (
                <Link to={r.source_href}>
                  #{r.id}
                  {r.is_synthetic ? " · 가상" : ""}
                </Link>
              );
            },
          ],
          ...fields.map((f): [string, (r: SourceRow) => string] => [
            labels[f],
            (r) => renderValue(r, f),
          ]),
        ]}
      />
      <Pager page={data} state={state} />
    </>
  );
}
type SeriesResponse = Page<SourceRow> & {
  missing_count: number;
  synthetic_count: number;
  points: SeriesPoint[];
  as_of: string;
};
function bucketEnd(label: string, aggregation: string) {
  const date = new Date(label + "T00:00:00Z");
  if (aggregation === "week") date.setUTCDate(date.getUTCDate() + 6);
  if (aggregation === "month") {
    date.setUTCMonth(date.getUTCMonth() + 1);
    date.setUTCDate(0);
  }
  return date.toISOString().slice(0, 10);
}
const metricHelp: Record<string, string> = {
  count:
    "기간별 원자료 기록 건수입니다. 기록이 없는 기간은 자동으로 0을 채우지 않습니다.",
  promise_days:
    "약속일 − 발주일의 평균입니다. 약속일이 없는 기록은 평균에서 제외됩니다. 실제 입고 소요일이나 납기 지연일을 뜻하지 않습니다.",
  failure_rate:
    "FAIL 시험 건수 ÷ 전체 시험 건수 × 100입니다. 최초·재시험 기록을 함께 포함하며 최종 불합격률과 다릅니다.",
  actual_hours:
    "등록된 실적 공수의 합계입니다. 시작~종료 경과시간이나 설비 가동시간과 다릅니다.",
};
export function Visualization({ state }: { state: State }) {
  const choice = metrics[state.area];
  const metric = state.params.get("metric") === choice.id ? choice.id : "count";
  const aggregation = state.params.get("aggregation") ?? "day";
  const unit = metric === "count" ? "건" : choice.unit;
  const title = metric === "count" ? "기록 건수" : choice.name;
  const [retry, setRetry] = useState(0),
    [view, setView] = useState("chart");
  const [picked, setPicked] = useState<{
    label: string;
    context: string;
  } | null>(null);
  const context = JSON.stringify([
    state.area,
    metric,
    aggregation,
    state.query.project_id,
    state.query.start,
    state.query.end,
    state.query.include_synthetic,
  ]);
  const selected = picked?.context === context ? picked.label : null;
  const scope = { ...state.query, area: state.area, metric, aggregation };
  const response = useProcessData<SeriesResponse>("/data/series", scope, retry);
  const data = response?.data;
  const start = selected
    ? state.query.start && state.query.start > selected
      ? state.query.start
      : selected
    : null;
  const last = selected ? bucketEnd(selected, aggregation) : null;
  const end =
    last && state.query.end && state.query.end < last ? state.query.end : last;
  const drill = useProcessData<SeriesResponse>(
    selected ? "/data/series" : null,
    { ...scope, start, end },
    retry,
  );
  const records = selected ? drill : response;
  const valid = (data?.points ?? []).filter((p) => p.value != null);
  const peak = [...valid].sort((a, b) => b.value! - a.value!)[0];
  const scale = Math.max(...valid.map((p) => Math.abs(p.value!)), 1);
  const number = (value: number | null) =>
    value == null
      ? "미수집"
      : value.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
  function selectPeriod(label: string | null) {
    setPicked(label ? { label, context } : null);
    state.set("page", "1");
  }
  return (
    <div className="purchase-workbench visualization-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">DATA VISUALIZATION</span>
          <h2>시간에 따른 변화를 보고, 원자료로 확인하세요.</h2>
          <p>발주·FAT·공정 기록을 일별·주별·월별로 비교합니다.</p>
        </div>
        <ChartColumnIncreasing size={46} aria-hidden="true" />
      </header>
      <section className="purchase-agent-tasks" aria-label="시각화 업무 선택">
        {(
          [
            ["purchases", "발주 추이", "발주 건수와 평균 약속 리드타임"],
            ["fat", "FAT 품질 추이", "시험 건수와 시험 실패율"],
            ["process", "공정 작업 추이", "실적 건수와 총 실적 공수"],
          ] as const
        ).map(([area, label, help]) => (
          <button
            key={area}
            aria-pressed={state.area === area}
            onClick={() => state.changeArea(area)}
          >
            <strong>{label}</strong>
            <span>{help}</span>
            <small>선택 후 아래에서 지표 조정</small>
          </button>
        ))}
      </section>
      <div className="alarm-summary">
        <article>
          <span>조회 대상 원자료</span>
          <strong>
            {data?.total ?? "—"}
            <small> 건</small>
          </strong>
          <small>{dayLabels[state.area]} 기준</small>
        </article>
        <article>
          <span>지표 결측</span>
          <strong>
            {data?.missing_count ?? "—"}
            <small> 건</small>
          </strong>
          <small>미수집은 0과 구분합니다</small>
        </article>
        <article>
          <span>가장 높은 기간 값</span>
          <strong>
            {peak ? number(peak.value) : "—"}
            <small> {unit}</small>
          </strong>
          <small>
            {peak
              ? `${peak.label} 시작 구간 · 동일 최댓값은 첫 구간 표시`
              : "비교할 값이 없습니다"}
          </small>
        </article>
      </div>
      <section className="panel">
        <h2>조회 범위와 비교 기준</h2>
        <p className="muted">
          {dayLabels[state.area]} 기준 · 주별은 월요일, 월별은 매월 1일
          시작입니다. 조회 시작·종료일에 걸친 구간은 선택한 날짜만 집계합니다.
        </p>
        <Filters state={state} showSyntheticToggle={false}>
          <AreaSelect state={state} />
          <Select
            label="지표"
            options={{ count: "기록 건수", [choice.id]: choice.name }}
            value={metric}
            onChange={(v) => state.set("metric", v)}
          />
          <Select
            label="집계 단위"
            options={{ day: "일별", week: "주별", month: "월별" }}
            value={aggregation}
            onChange={(v) => state.set("aggregation", v)}
          />
        </Filters>
        <button onClick={() => setRetry((n) => n + 1)}>차트 다시 조회</button>
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>{title}</h2>
          <nav className="tabs" aria-label="시각화 보기">
            <button
              aria-pressed={view === "chart"}
              onClick={() => setView("chart")}
            >
              차트 보기
            </button>
            <button
              aria-pressed={view === "table"}
              onClick={() => setView("table")}
            >
              수치표 보기
            </button>
          </nav>
        </div>
        <p>{metricHelp[metric]}</p>
        <LoadState response={response} />
        {data && (
          <>
            <p className="muted">
              조회 기간 {state.query.start || "전체 시작"} ~{" "}
              {state.query.end || "전체 종료"} · 집계 {stamp(data.as_of)}
              {state.query.include_synthetic
                ? ` · 가상 ${data.synthetic_count}건 포함`
                : ""}
            </p>
            <p>
              기간을 누르면 아래에서 해당 구간의 원자료를 확인합니다. 높은 값이
              곧 문제를 뜻하지는 않습니다.
            </p>
            {!data.points.length ? (
              <div className="precheck-empty">
                <h3>표시할 데이터가 없습니다</h3>
                <p>프로젝트·기간을 변경하거나 다른 데이터 영역을 선택하세요.</p>
              </div>
            ) : view === "chart" ? (
              <div className="visualization-bars">
                {data.points.map((point) => (
                  <button
                    key={point.label}
                    className="visualization-bar"
                    aria-pressed={selected === point.label}
                    onClick={() => selectPeriod(point.label)}
                  >
                    <span>{point.label}</span>
                    <span className="visualization-track">
                      <i
                        className={
                          point.value != null && point.value < 0
                            ? "negative"
                            : ""
                        }
                        style={{
                          width: `${(Math.abs(point.value ?? 0) / scale) * 100}%`,
                        }}
                      />
                    </span>
                    <strong>
                      {number(point.value)} {point.value == null ? "" : unit}
                    </strong>
                  </button>
                ))}
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>구간 시작일</th>
                      <th>
                        {title} ({unit})
                      </th>
                      <th>원자료 확인</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.points.map((point) => (
                      <tr key={point.label}>
                        <th>{point.label}</th>
                        <td>{number(point.value)}</td>
                        <td>
                          <button onClick={() => selectPeriod(point.label)}>
                            {point.label} 기록 보기
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <small>
              막대는 값의 절대 크기를 표시합니다. 음수는 별도 색상과 부호로
              구분합니다. 평균·비율은 기간별 값을 합산하지 않습니다.
            </small>
          </>
        )}
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>집계 대상 기록</h2>
          {selected && (
            <button onClick={() => selectPeriod(null)}>
              전체 조회 기간 기록
            </button>
          )}
        </div>
        <p>
          {selected
            ? `${start} ~ ${end} 구간의 원자료`
            : "전체 조회 범위의 원자료"}{" "}
          · {records?.data?.total ?? "—"}건
        </p>
        {selected && <LoadState response={drill} />}
        {records?.data && (
          <Records
            state={state}
            data={records.data}
            fields={
              metric === "promise_days"
                ? [...firstFields.purchases, "promised_on"]
                : firstFields[state.area]
            }
          />
        )}
      </section>
    </div>
  );
}
export function ExportView({ state, user }: { state: State; user: Row }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [completed, setCompleted] = useState<string | null>(null);
  const context = state.params.toString();
  const res = useProcessData<Preview>(
    "/data/preview",
    { ...state.query, area: state.area },
    refresh,
  );
  const data = res?.data;
  const param = state.params.get("fields");
  const fields =
    param === null
      ? firstFields[state.area]
      : (data?.fields ?? []).filter((f) => param.split(",").includes(f));
  const format = state.params.get("format") === "xlsx" ? "xlsx" : "csv";
  const { project_id, start, end, include_synthetic } = state.query;
  const projectQuery = new URLSearchParams();
  if (project_id) projectQuery.set("project_id", String(project_id));
  if (include_synthetic) projectQuery.set("include_synthetic", "true");
  async function save() {
    if (!data || !fields.length || !data.total || data.total > 10000 || busy)
      return;
    setError("");
    setCompleted(null);
    setBusy(true);
    try {
      await downloadData(state.area, format, {
        area: state.area,
        project_id,
        start,
        end,
        include_synthetic,
        fields,
        format,
        snapshot: data.snapshot,
      });
      setCompleted(context);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="purchase-workbench export-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">DATA EXPORT</span>
          <h2>필요한 데이터만 골라, 바로 업무에 활용하세요.</h2>
          <p>자료 선택 → 조회 범위 설정 → 항목 확인 → 파일 다운로드</p>
        </div>
        <Download size={46} aria-hidden="true" />
      </header>
      <section className="purchase-agent-tasks" aria-label="다운로드 자료 선택">
        {(
          [
            [
              "purchases",
              "발주 데이터",
              "자재·수량·공급사·납기 정보를 정리합니다.",
            ],
            [
              "fat",
              "FAT 시험 데이터",
              "시험 항목·기준·판정 결과를 확인합니다.",
            ],
            [
              "process",
              "공정 실적 데이터",
              "LOT·작업시간·생산 실적을 분석합니다.",
            ],
          ] as const
        ).map(([area, title, help]) => (
          <button
            key={area}
            aria-pressed={state.area === area}
            onClick={() => state.changeArea(area)}
          >
            <strong>{title}</strong>
            <span>{help}</span>
            <small>
              {state.area === area ? "선택한 데이터" : "이 데이터 선택"}
            </small>
          </button>
        ))}
      </section>
      <div className="alarm-summary">
        <article>
          <span>다운로드 대상</span>
          <strong>
            {data?.total.toLocaleString("ko-KR") ?? "—"}
            <small> 건</small>
          </strong>
          <small>선택한 조회 범위 전체 · 최대 10,000건</small>
        </article>
        <article>
          <span>선택한 항목</span>
          <strong>
            {fields.length}
            <small> 개</small>
          </strong>
          <small>필요한 열만 골라 파일을 구성하세요</small>
        </article>
        <article>
          <span>파일 형식</span>
          <strong>{format === "xlsx" ? "Excel" : "CSV"}</strong>
          <small>
            {format === "xlsx"
              ? "엑셀에서 열어 검토·보고"
              : "다른 시스템으로 전달·분석"}
          </small>
        </article>
      </div>
      <Panel title="1. 조회 범위 설정">
        <p className="muted">
          {dayLabels[state.area]} 기준으로 조회합니다. 프로젝트와 기간을
          설정하면 아래 미리보기에 반영됩니다.
        </p>
        <Filters state={state} showSyntheticToggle={false} />
      </Panel>
      <LoadState response={res} />
      <button
        className="secondary"
        onClick={() => {
          setRefresh((v) => v + 1);
          setError("");
          setCompleted(null);
        }}
      >
        미리보기 갱신
      </button>
      {data && (
        <>
          <div className="export-layout">
            <Panel title="2. 파일에 넣을 항목 선택">
              <div className="actions">
                <button
                  className="secondary"
                  onClick={() =>
                    state.set("fields", firstFields[state.area].join(","))
                  }
                >
                  기본 항목
                </button>
                <button
                  className="secondary"
                  onClick={() => state.set("fields", data.fields.join(","))}
                >
                  전체 선택
                </button>
                <button
                  className="secondary"
                  onClick={() => state.set("fields", "none")}
                >
                  선택 해제
                </button>
              </div>
              <fieldset className="export-fields">
                <legend>출력 필드</legend>
                {data.fields.map((key) => (
                  <label
                    key={key}
                    className={fields.includes(key) ? "selected" : ""}
                  >
                    <input
                      type="checkbox"
                      checked={fields.includes(key)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...fields, key]
                          : fields.filter((f) => f !== key);
                        state.set(
                          "fields",
                          next.length ? next.join(",") : "none",
                        );
                      }}
                    />
                    {labels[key] ?? key}
                  </label>
                ))}
              </fieldset>
              {!fields.length && (
                <p role="status">
                  다운로드할 항목을 하나 이상 선택하세요. ‘기본 항목’으로 빠르게
                  시작할 수 있습니다.
                </p>
              )}
            </Panel>
            <Panel title="3. 파일 다운로드">
              <Select
                label="파일 형식"
                options={{ csv: "CSV", xlsx: "Excel (.xlsx)" }}
                value={format}
                onChange={(v) => state.set("format", v)}
              />
              <dl className="export-receipt">
                <div>
                  <dt>데이터</dt>
                  <dd>{areas[state.area]}</dd>
                </div>
                <div>
                  <dt>프로젝트</dt>
                  <dd>
                    {project_id ? `프로젝트 #${project_id}` : "전체 프로젝트"}
                  </dd>
                </div>
                <div>
                  <dt>기간</dt>
                  <dd>
                    {start || "시작 제한 없음"} ~ {end || "종료 제한 없음"}
                  </dd>
                </div>
                <div>
                  <dt>파일 구성</dt>
                  <dd>
                    {data.total.toLocaleString("ko-KR")}행 · {fields.length}개
                    항목
                  </dd>
                </div>
              </dl>
              <p>
                출력 대상 {data.total.toLocaleString("ko-KR")}건 ·{" "}
                {include_synthetic ? "가상 포함" : "가상 제외"}
              </p>
              <p className="muted">
                기준 시각 (서울) {stamp(data.as_of)}
                <br />
                현재 페이지뿐 아니라 조회 범위 전체를 내려받습니다.
              </p>
              {data.total > 10000 && (
                <p role="alert">
                  10,000건을 초과했습니다. 위에서 프로젝트를 선택하거나 조회
                  기간을 줄여주세요.
                </p>
              )}
              {data.total === 0 && (
                <p role="status">
                  다운로드할 데이터가 없습니다. 프로젝트 또는 기간을 변경해
                  주세요.
                </p>
              )}
              <button
                className="primary export-download"
                disabled={
                  busy || !fields.length || !data.total || data.total > 10000
                }
                onClick={save}
              >
                <Download size={18} aria-hidden="true" />
                {busy ? "파일 생성 중…" : format.toUpperCase() + " 다운로드"}
              </button>
              {completed === context && (
                <p role="status">
                  파일을 생성해 브라우저에 전달했습니다. 다운로드 목록을
                  확인하세요.
                </p>
              )}
              <ErrorBox message={error} />
            </Panel>
          </div>
          <Panel title="선택한 항목 미리보기">
            <p className="muted">
              전체 {data.total.toLocaleString("ko-KR")}건 중 현재 페이지를
              표시합니다. ‘원자료’ 링크는 기록 확인용입니다.
            </p>
            {fields.length ? (
              <Records state={state} data={data} fields={fields} />
            ) : (
              <p>항목을 선택하면 미리보기가 표시됩니다.</p>
            )}
          </Panel>
        </>
      )}
      <div className="actions">
        {can(user, "quotes") && (
          <Link to={"/estimating/quotes?" + projectQuery}>
            견적별 Excel 다운로드
          </Link>
        )}
        <Link
          to={
            "/data/search?" +
            new URLSearchParams({
              ...Object.fromEntries(projectQuery),
              kind: "document",
            })
          }
        >
          승인 문서 원본 및 JSON 패키지
        </Link>
      </div>
    </div>
  );
}
