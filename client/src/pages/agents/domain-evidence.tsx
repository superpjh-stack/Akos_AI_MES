import { Link } from "react-router-dom";
import { filterParams } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import { Grid, Pager, stamp, type FilterState } from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import { Select } from "./shared";

const endpoints = {
  orders: "/procurement/orders",
  substitutes: "/procurement/substitutes",
  alarms: "/fat/alarms",
  checks: "/fat/prechecks",
};
type Row = {
  id: number;
  project_id: number;
  is_synthetic: boolean;
  reference?: string;
  risk?: string;
  needed_on?: string;
  original_code?: string;
  candidate_code?: string;
  spec_comparison?: string;
  evidence_document_version_id?: number;
  document_label?: string;
  item?: string;
  standard_name?: string;
  revision?: number;
  source_fat_id?: number;
  note?: string;
  code?: string;
  message?: string;
  occurred_at?: string;
};
export function DomainEvidence({
  state,
  purchase,
}: {
  state: FilterState;
  purchase: boolean;
}) {
  const choices = purchase
    ? { orders: "발주 납기", substitutes: "대체품 근거" }
    : { alarms: "설비 알람", checks: "점검·조치" };
  const raw = state.params.get("source") ?? "";
  const kind = (
    Object.keys(choices).includes(raw) ? raw : purchase ? "orders" : "alarms"
  ) as keyof typeof endpoints;
  const response = useProcessData<Page<Row>>(endpoints[kind], {
    ...state.query,
  });
  function source(row: Row) {
    const q = filterParams({
      project_id: row.project_id,
      record_id: row.id,
      include_synthetic:
        row.is_synthetic || state.query.include_synthetic || null,
    });
    if (kind === "substitutes")
      return (
        <Link
          to={`/projects/${row.project_id}?tab=documents&version_id=${row.evidence_document_version_id}`}
        >
          {row.document_label} · 문서 #{row.evidence_document_version_id}
        </Link>
      );
    if (kind === "checks") {
      q.set("record_id", String(row.source_fat_id));
      return <Link to={"/fat/results?" + q}>시험 #{row.source_fat_id}</Link>;
    }
    return (
      <Link to={endpoints[kind] + "?" + q}>
        {kind === "orders" ? row.reference : "알람 #" + row.id}
      </Link>
    );
  }
  return (
    <section className="panel">
      <h2>{purchase ? "조달 원자료" : "FAT 관련 기록"}</h2>
      <Select
        label="원자료 종류"
        value={kind}
        values={Object.fromEntries(Object.entries(choices))}
        onChange={(v) => state.set("source", v)}
      />
      <LoadState response={response} />
      {response?.data && (
        <>
          <Grid
            rows={response.data.items}
            empty="조건에 해당하는 원자료가 없습니다."
            columns={[
              ["원본", source],
              [
                "기록",
                (r) =>
                  kind === "orders"
                    ? r.risk
                    : kind === "substitutes"
                      ? r.original_code + " → " + r.candidate_code
                      : kind === "checks"
                        ? r.item + " · " + r.standard_name + " v" + r.revision
                        : r.code,
              ],
              [
                "내용",
                (r) =>
                  kind === "orders"
                    ? r.needed_on
                    : kind === "substitutes"
                      ? r.spec_comparison
                      : kind === "alarms"
                        ? stamp(r.occurred_at ?? null) + " · " + r.message
                        : r.note || "메모 미기록",
              ],
              ["데이터", (r) => (r.is_synthetic ? "가상" : "업무 기록")],
            ]}
          />
          <Pager page={response.data} state={state} />
        </>
      )}
    </section>
  );
}
