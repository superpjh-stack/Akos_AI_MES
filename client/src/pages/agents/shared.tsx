import { Link, useSearchParams } from "react-router-dom";
import { LoadState, useProcessData } from "../process/shared";
import { MetricCards, WorkspacePagination } from "../../components/workspace";
import type { Evidence, Metric, SeriesPoint } from "../../workspace/types";
import { Grid, stamp } from "../fat/shared";

export const queries = {
  purchase_delays: "납기 초과 미입고 발주",
  fat_failures: "FAT 실패와 반복 항목",
  process_progress: "공정별 계획 대비 실적",
  quality_summary: "초회·최종 FAT 합격률",
};
export const areas = {
  all: "통합",
  purchase: "구매조달",
  fat: "FAT",
  process: "생산",
  quality: "품질",
};
export type Kind = keyof typeof queries;
export type Area = keyof typeof areas;
export const domain: Record<Kind, Area> = {
  purchase_delays: "purchase",
  fat_failures: "fat",
  process_progress: "process",
  quality_summary: "quality",
};
const reports = {
  purchase_delays: "/procurement/risks",
  fat_failures: "/fat/failures",
  process_progress: "/dashboard/production",
  quality_summary: "/dashboard/quality",
};
export interface QRecord {
  id: number;
  project_id: number;
  user_id: number;
  recorded_by: string;
  question: string;
  area: Area;
  query_type: Kind | null;
  mode: "unconnected" | "structured";
  start: string | null;
  end: string | null;
  include_synthetic: boolean;
  is_synthetic: boolean;
  as_of: string;
  created_at: string;
  metrics: Metric[];
  groups: {
    item?: string;
    count?: number;
    repeat_projects?: number;
    process_code?: string;
    unit?: string;
    planned?: number | null;
    completed?: number | null;
    progress_percent?: number | null;
    delayed_plans?: number;
  }[];
  series: Record<string, SeriesPoint[]>;
  evidence: Evidence[];
  evidence_total: number;
  evidence_page_size: number;
  synthetic_count: number | null;
  legacy_incomplete?: boolean;
  answer: string;
}
export function Sources({ rows }: { rows: Evidence[] }) {
  return (
    <ul>
      {rows.map((e) => (
        <li key={e.kind + e.id}>
          <Link to={e.href}>{e.label}</Link>
        </li>
      ))}
    </ul>
  );
}
export function Select({
  label,
  values,
  value,
  onChange,
  empty,
}: {
  label: string;
  values: Record<string, string>;
  value: string;
  onChange: (value: string) => void;
  empty?: string;
}) {
  return (
    <label className="field">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {empty !== undefined && <option value="">{empty}</option>}
        {Object.entries(values).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Answer({
  row: original,
  friendly = false,
}: {
  row: QRecord;
  friendly?: boolean;
}) {
  const [url, setUrl] = useSearchParams();
  const requested =
    url.get("source_question") === String(original.id)
      ? Number(url.get("source_page"))
      : 1;
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  const paged = useProcessData<QRecord>(
    page > 1 ? "/agents/questions/" + original.id : null,
    {
      page,
      page_size: original.evidence_page_size,
      include_synthetic: original.include_synthetic,
    },
  );
  if (page > 1 && !paged?.data) return <LoadState response={paged} />;
  const row = page > 1 ? paged!.data! : original;

  const params = new URLSearchParams({ project_id: String(row.project_id) });
  if (row.start) params.set("start", row.start);
  if (row.end) params.set("end", row.end);
  if (row.include_synthetic) params.set("include_synthetic", "true");
  if (row.query_type === "purchase_delays") params.set("status", "납기 초과");
  return (
    <section className="panel">
      <h2>{friendly ? "조회 결과와 근거" : row.question}</h2>
      {friendly && <p>{row.question}</p>}
      <p>
        프로젝트 #{row.project_id} · 기준 시각 (서울) {stamp(row.as_of)}
        {row.is_synthetic && " · 가상 데이터"}
      </p>
      {row.legacy_incomplete ? (
        <p>{row.answer}</p>
      ) : row.mode === "unconnected" || !row.query_type ? (
        <p>
          생성 모델 미연결로 이 질문에 대한 생성 답변이 없습니다. 지원 질문을
          선택하면 기록된 업무 데이터를 조회할 수 있습니다.
        </p>
      ) : (
        <>
          <h3>구조화 조회 · {queries[row.query_type]}</h3>
          <p>
            조회 기간 {row.start ?? "처음"} ~ {row.end ?? "현재"}
            {row.include_synthetic && ` · 가상 근거 ${row.synthetic_count}건`}
          </p>
          {friendly && row.answer && (
            <p className="unified-answer-summary">{row.answer}</p>
          )}
          <MetricCards metrics={row.metrics} />
          {row.query_type === "process_progress" && (
            <>
              <Grid
                rows={row.groups}
                empty="해당 기간의 계획·실적이 없습니다."
                columns={[
                  ["공정", (g) => g.process_code],
                  ["계획량", (g) => `${g.planned ?? "미수집"} ${g.unit}`],
                  ["완료량", (g) => `${g.completed ?? "미수집"} ${g.unit}`],
                  [
                    "진척률",
                    (g) =>
                      g.progress_percent == null
                        ? "산출 불가"
                        : g.progress_percent + " %",
                  ],
                  ["지연 계획", (g) => g.delayed_plans],
                ]}
              />
              <p>
                진척률은 같은 공정·단위의 승인 계획에 연결된 완료량을 기준으로
                합니다.
              </p>
            </>
          )}
          {row.query_type === "fat_failures" && (
            <Grid
              rows={row.groups}
              empty="실패 항목이 없습니다."
              columns={[
                ["시험 항목", (g) => g.item],
                ["실패 시험", (g) => g.count],
                ["반복 발생 프로젝트", (g) => g.repeat_projects],
              ]}
            />
          )}
          {row.query_type === "quality_summary" && (
            <>
              <p>
                조회 기간의 최초 시험을 기준으로 묶고 종료일까지 기록된 재시험을
                최종 판정에 반영합니다.
              </p>
              <Grid
                rows={row.series.final_failures ?? []}
                columns={[
                  ["최종 불합격 항목", (g) => g.label],
                  ["건수", (g) => g.value],
                ]}
                empty="집계된 최종 불합격 항목이 없습니다."
              />
            </>
          )}
          <h3>
            조회 근거 ({row.evidence.length} / {row.evidence_total}건)
          </h3>
          {row.evidence.length ? (
            <Sources rows={row.evidence} />
          ) : (
            <p>조회 조건에 해당하는 원본 기록이 없습니다.</p>
          )}
          {row.evidence_total > row.evidence_page_size && (
            <WorkspacePagination
              page={page}
              page_size={row.evidence_page_size}
              total={row.evidence_total}
              onChange={(p) => {
                const next = new URLSearchParams(url);
                next.set("source_question", String(row.id));
                next.set("source_page", String(p));
                setUrl(next);
              }}
            />
          )}
          <Link to={reports[row.query_type] + "?" + params}>
            현재 업무 보고서
          </Link>
        </>
      )}
    </section>
  );
}
