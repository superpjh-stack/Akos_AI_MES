import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { ProductionDialog } from "../dashboard/production-detail";
import { FatResultCards } from "./result-cards";
import { day, request } from "../../api";
import { ErrorBox, useData } from "../../components/common";
import { filterParams } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import {
  Field,
  Filters,
  Pager,
  Search,
  useFatFilters,
  useMutation,
  type Mutation,
  type WriteProps,
} from "./shared";

export type Result = {
  id: number;
  project_id: number;
  project_code: string;
  item_code: string;
  standard: string;
  product_code: string | null;
  tested_on: string;
  result: "PASS" | "FAIL";
  issue: string;
  action: string;
  recorded_by: string;
  previous_id: number | null;
  retest_count: number;
  is_latest: boolean;
  is_synthetic: boolean;
};

export function FatResultEditor({
  project,
  prior,
  mutation,
  close,
  onSaved,
}: {
  project: number;
  prior: Result | null;
  mutation: Mutation;
  close: () => void;
  onSaved?: () => void;
}) {
  const [result, setResult] = useState("PASS");
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "");
    void mutation.save(async () => {
      await request(`/platform/projects/${project}/fat`, "POST", {
        item_code: text("item"),
        standard: text("standard"),
        product_code: text("product") || null,
        result,
        tested_on: text("date"),
        issue: text("issue"),
        action: text("action"),
        previous_id: prior?.id ?? null,
        recorded_by: "로그인 사용자",
      });
      (onSaved ?? close)();
    });
  }
  return (
    <form className="panel fat-test-form" onSubmit={submit}>
      <h2>
        {prior ? `시험 #${prior.id} 재시험` : "시험 기록"} · 프로젝트 #{project}
      </h2>
      {prior && (
        <div className="fat-prior">
          <strong>
            이전 시험 #{prior.id} · {prior.result}
          </strong>
          <p>실패 내용: {prior.issue || "미기록"}</p>
          <p>기존 조치: {prior.action || "미기록"}</p>
          <small>
            같은 항목과 기준으로 재시험합니다. 이번 조치와 실제 시험 결과를
            입력하세요.
          </small>
        </div>
      )}
      {!prior && (
        <p className="production-muted">
          시험 항목과 기준을 입력한 뒤 실제 결과를 선택하세요. 불합격이면 실패
          내용을 입력해야 합니다.
        </p>
      )}
      <fieldset className="purchase-fields" disabled={mutation.pending}>
        <div className="form-grid">
          <Field
            label="시험 항목 코드"
            name="item"
            required
            maxLength={200}
            defaultValue={prior?.item_code}
            readOnly={!!prior}
          />
          <Field
            label="시험 기준"
            name="standard"
            required
            maxLength={200}
            defaultValue={prior?.standard}
            readOnly={!!prior}
          />
          <Field
            label="제품 코드"
            name="product"
            maxLength={200}
            defaultValue={prior?.product_code ?? ""}
            readOnly={!!prior}
          />
          <Field
            label="시험일"
            type="date"
            name="date"
            required
            defaultValue={day()}
            max={day()}
            min={prior?.tested_on}
          />
          <label className="field">
            시험 결과
            <select value={result} onChange={(e) => setResult(e.target.value)}>
              <option>PASS</option>
              <option>FAIL</option>
            </select>
          </label>
          <label className="field form-wide">
            <span>실패 내용</span>
            <textarea
              name="issue"
              required={result === "FAIL"}
              maxLength={2000}
              rows={3}
              placeholder="어떤 조건에서 어떤 문제가 발생했나요?"
            />
          </label>
          <label className="field form-wide">
            <span>조치 내용</span>
            <textarea
              name="action"
              required={!!prior}
              maxLength={2000}
              rows={3}
              placeholder="조정·교체·설정 변경 등 이번에 수행한 조치를 기록하세요."
            />
          </label>
        </div>
      </fieldset>
      <button className="primary" disabled={mutation.pending}>
        시험 저장
      </button>
      <button
        type="button"
        className="secondary"
        disabled={mutation.pending}
        onClick={close}
      >
        닫기
      </button>
    </form>
  );
}
export function FatResults({ writable }: WriteProps) {
  const state = useFatFilters(),
    mutation = useMutation();
  const [, setParams] = useSearchParams();
  const [edit, setEdit] = useState<{
    row: Result | null;
    context: string;
  } | null>(null);
  const context = state.params.toString();
  const record = state.params.get("record_id");
  const query = {
    ...state.query,
    latest_only: !record && state.params.get("latest_only") === "true",
    result: state.params.get("result"),
    item: state.params.get("item"),
    record_id: record,
  };
  const { data, error, busy, reload } = useData<Page<Result>>(
    `/platform/fat-results?${filterParams(query)}`,
  );
  const project = edit?.row?.project_id ?? state.query.project_id;
  function chooseView(result: string) {
    const next = new URLSearchParams(state.params);
    next.delete("page");
    next.delete("record_id");
    if (result) {
      next.set("result", result);
      next.set("latest_only", "true");
    } else {
      next.delete("result");
      next.delete("latest_only");
    }
    setEdit(null);
    setParams(next);
  }
  return (
    <div className="purchase-workbench fat-results-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">FACTORY ACCEPTANCE TEST</span>
          <h2>시험 결과에서, 다음 조치까지.</h2>
          <p>
            최신 불합격을 확인하고 조치 후 재시험을 기록하세요. 이전 결과는
            이력으로 보존됩니다.
          </p>
        </div>
        <div className="purchase-count">
          <span>현재 조회 조건</span>
          <strong>
            {busy || !data ? "—" : data.total.toLocaleString()}
            <small> 건</small>
          </strong>
        </div>
      </header>
      <nav className="fat-result-views" aria-label="시험 업무 바로가기">
        {[
          ["FAIL", "최신 불합격", "조치와 재시험이 필요한 항목"],
          ["PASS", "최신 합격", "최신 시험에서 통과한 항목"],
          ["", "전체 시험 이력", "첫 시험부터 재시험까지 확인"],
        ].map(([value, label, hint]) => (
          <button
            key={value}
            aria-pressed={
              !record &&
              (value
                ? query.result === value && query.latest_only
                : !query.result && !query.latest_only)
            }
            onClick={() => chooseView(value)}
          >
            <strong>{label}</strong>
            <span>{hint}</span>
          </button>
        ))}
      </nav>
      <div className="purchase-section-heading">
        <h2>조회 범위와 시험 항목</h2>
        <p>
          기간은 시험일 기준입니다. 신규 시험을 등록하려면 프로젝트를 먼저
          선택하세요.
        </p>
      </div>
      <Filters state={state} showSyntheticToggle={false}>
        <Search state={state} name="item" label="시험 항목" />
        <label className="field">
          결과
          <select
            value={query.result ?? ""}
            onChange={(e) => state.set("result", e.target.value)}
          >
            <option value="">전체</option>
            <option>PASS</option>
            <option>FAIL</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            disabled={!!record}
            checked={query.latest_only}
            onChange={(e) =>
              state.set("latest_only", e.target.checked ? "true" : "")
            }
          />{" "}
          최신 결과만
        </label>
      </Filters>
      <section className="panel">
        <div className="panel-title">
          <h2>FAT 시험 이력</h2>
          {writable && (
            <button
              className="primary"
              disabled={!state.query.project_id}
              onClick={() => setEdit({ row: null, context })}
            >
              시험 기록 등록
            </button>
          )}
        </div>
        {record && (
          <button
            className="secondary"
            onClick={() => state.set("record_id", "")}
          >
            시험 #{record} · 전체 이력 보기
          </button>
        )}
        {edit?.context !== context && mutation.feedback}
        {writable && edit?.context === context && project && (
          <ProductionDialog
            title={
              edit.row
                ? `시험 #${edit.row.id} 재시험 등록`
                : "신규 FAT 시험 등록"
            }
            editing={mutation.pending}
            close={() => setEdit(null)}
          >
            <FatResultEditor
              key={edit.row?.id ?? "new"}
              project={project}
              prior={edit.row}
              mutation={mutation}
              close={() => {
                setEdit(null);
                reload();
              }}
            />
            {mutation.feedback}
          </ProductionDialog>
        )}
        {busy && <p role="status">조회 중…</p>}
        {!state.query.project_id && writable && (
          <p className="production-muted">
            신규 시험 등록: 위 조회 조건에서 프로젝트를 선택하세요.
          </p>
        )}
        {record && (
          <p className="production-muted">
            특정 시험의 원본 이력을 조회 중입니다. 전체 이력 보기로 돌아가 최신
            결과를 확인하세요.
          </p>
        )}
        <ErrorBox message={error} />
        {error && (
          <button className="secondary" onClick={reload}>
            시험 결과 다시 불러오기
          </button>
        )}
        {data && (
          <>
            <FatResultCards
              rows={data.items}
              writable={writable}
              busy={busy || mutation.pending}
              synthetic={state.query.include_synthetic}
              retest={(row) => setEdit({ row, context })}
              reset={state.reset}
            />
            <Pager page={data} state={state} />
          </>
        )}
      </section>
    </div>
  );
}
