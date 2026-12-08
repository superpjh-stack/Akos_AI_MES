import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ProductionDialog } from "../dashboard/production-detail";
import {
  SubstituteCard,
  SubstituteComparison,
  substituteStatuses as statuses,
} from "./substitute-card";
import { workspaceRequest } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import {
  Field,
  Filters,
  Pager,
  Search,
  useFatFilters,
  useMutation,
  type Mutation,
} from "../fat/shared";
import { ReferenceInput } from "../process/reference";
import { LoadState, useProcessData } from "../process/shared";
import { base, SelectFilter, type ProjectRow } from "./shared";

export type Candidate = ProjectRow & {
  id: number;
  version: number;
  original_code: string;
  candidate_code: string;
  original_spec: string | null;
  candidate_spec: string | null;
  supplier: string | null;
  spec_comparison: string;
  evidence_document_version_id: number;
  document_label: string;
  document_status: string;
  status: keyof typeof statuses;
  reviewer: string | null;
  review_note: string | null;
  reviewed_at: string | null;
  recorded_by: string;
};
type Editor =
  | { kind: "new"; project: number }
  | { kind: "edit" | "review"; row: Candidate };

function CandidateForm({
  editor,
  synthetic,
  mutation,
  close,
}: {
  editor: Editor;
  synthetic: boolean;
  mutation: Mutation;
  close: () => void;
}) {
  const row = "row" in editor ? editor.row : undefined;
  const project = "project" in editor ? editor.project : editor.row.project_id;
  const review = editor.kind === "review";
  const [original, setOriginal] = useState(row?.original_code ?? "");
  const [candidate, setCandidate] = useState(row?.candidate_code ?? "");
  const [document, setDocument] = useState(
    String(row?.evidence_document_version_id ?? ""),
  );
  const query = {
    project_id: String(project),
    include_synthetic: synthetic || !!row?.is_synthetic,
  };
  const sameItem = !!original && original === candidate;
  const ready =
    review || (!!original && !!candidate && !!document && !sameItem);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void mutation.save(async () => {
      const body = review
        ? {
            status: data.get("status"),
            review_note: data.get("review_note"),
            version: row?.version,
          }
        : {
            project_id: project,
            original_code: original,
            candidate_code: candidate,
            evidence_document_version_id: Number(document),
            supplier: data.get("supplier") || null,
            spec_comparison: data.get("spec_comparison"),
            ...(row ? { version: row.version } : {}),
          };
      await workspaceRequest(
        base + "/substitutes" + (row ? "/" + row.id : ""),
        {},
        row ? "PUT" : "POST",
        body,
      );
      close();
    });
  }
  return (
    <form className="panel substitute-form" onSubmit={submit}>
      <h2>
        {review ? "대체품 검토" : row ? "대체 후보 수정" : "대체 후보 등록"}
      </h2>
      {!review && (
        <p className="production-muted">
          원품과 후보를 선택하고, 승인된 문서로 규격 차이와 호환 근거를
          작성하세요.
        </p>
      )}
      <fieldset className="purchase-fields" disabled={mutation.pending}>
        {review && row ? (
          <>
            <SubstituteComparison row={row} />
            <p className="production-muted">
              규격 차이와 문서를 확인한 뒤 판정과 검토 의견을 입력하세요.
            </p>
            <label className="field">
              검토 판정
              <select required name="status" defaultValue="">
                <option value="">선택</option>
                <option
                  value="approved"
                  disabled={
                    !!row.document_status && row.document_status !== "approved"
                  }
                >
                  승인
                </option>
                <option value="rejected">반려</option>
              </select>
            </label>
            <label className="field">
              <span>검토 의견</span>
              <textarea
                name="review_note"
                required
                maxLength={4000}
                rows={4}
                placeholder="승인 조건 또는 반려 사유를 구체적으로 남겨주세요."
              />
            </label>
          </>
        ) : (
          <div className="form-grid">
            <ReferenceInput
              path={base + "/references/items"}
              query={query}
              label="원품"
              value={original}
              disabled={mutation.pending}
              onChange={(x) => setOriginal(String(x?.id ?? ""))}
            />
            <ReferenceInput
              path={base + "/references/items"}
              query={query}
              label="대체 후보"
              value={candidate}
              disabled={mutation.pending}
              onChange={(x) => setCandidate(String(x?.id ?? ""))}
            />
            <ReferenceInput
              path={base + "/references/documents"}
              query={query}
              label="승인 근거 문서"
              value={document}
              disabled={mutation.pending}
              onChange={(x) => setDocument(String(x?.id ?? ""))}
            />
            <label className="field form-wide">
              <span>규격 차이와 호환 근거</span>
              <textarea
                name="spec_comparison"
                maxLength={4000}
                defaultValue={row?.spec_comparison}
                required
                rows={5}
                placeholder="치수·재질·전기 사양의 차이, 설치 영향, 확인한 문서 내용을 기록하세요."
              />
            </label>
            <Field
              label="후보 공급사"
              name="supplier"
              maxLength={200}
              defaultValue={row?.supplier ?? ""}
            />
          </div>
        )}
      </fieldset>
      {sameItem && !review && (
        <p role="alert">원품과 대체 후보는 서로 다른 품목을 선택하세요.</p>
      )}
      {!ready && !sameItem && (
        <p className="production-muted">
          제안 저장에는 원품·대체 후보·승인 근거 문서 선택이 필요합니다.
        </p>
      )}
      {row && !review && (
        <p className="substitute-warning">
          수정본은 다시 검토 대기로 등록됩니다. 기존 승인·반려 판정은 초기화되고
          재검토가 필요합니다.
        </p>
      )}
      <button className="primary" disabled={mutation.pending || !ready}>
        {review ? "검토 저장" : "제안 저장"}
      </button>
      <button
        className="secondary"
        type="button"
        disabled={mutation.pending}
        onClick={close}
      >
        닫기
      </button>
    </form>
  );
}
export function ProcurementSubstitutes({
  writable,
  reviewer,
}: {
  writable: boolean;
  reviewer: boolean;
}) {
  const state = useFatFilters(),
    mutation = useMutation(),
    context = state.params.toString();
  const [editing, setEditing] = useState<{
    editor: Editor;
    context: string;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  const open = (editor: Editor) => setEditing({ editor, context });
  const response = useProcessData<Page<Candidate>>(
    base + "/substitutes",
    {
      ...state.query,
      status: state.params.get("status"),
      supplier: state.params.get("supplier"),
      material: state.params.get("material"),
    },
    mutation.refresh + retry,
  );
  const data = response?.data;
  return (
    <div className="purchase-workbench substitute-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">SUBSTITUTE REVIEW</span>
          <h2>대체 가능성은, 비교 근거에서 시작합니다.</h2>
          <p>
            원품과 후보의 규격을 나란히 비교하고, 승인 문서를 확인한 뒤
            검토하세요.
          </p>
        </div>
        <div className="purchase-count">
          <span>현재 조회 조건</span>
          <strong>
            {data ? data.total.toLocaleString() : "—"}
            <small> 건</small>
          </strong>
        </div>
      </header>
      <nav className="substitute-views" aria-label="대체품 검토 바로가기">
        {[
          ["", "전체 후보", "등록된 비교안 확인"],
          ["proposed", "검토 대기", "근거를 확인하고 판정"],
          ["approved", "승인 후보", "승인 조건과 문서 확인"],
          ["rejected", "반려 후보", "보완 사유를 확인하고 수정"],
        ].map(([value, label, hint]) => (
          <button
            key={value}
            aria-pressed={(state.params.get("status") || "") === value}
            onClick={() => state.set("status", value)}
          >
            <strong>{label}</strong>
            <span>{hint}</span>
          </button>
        ))}
      </nav>
      <div className="risk-sample-access">
        {state.query.include_synthetic &&
        state.params.get("material") === "SAMPLE-SUB-" ? (
          <>
            <div>
              <strong>대체품 샘플 조회 중</strong>
              <span>
                검토 대기·승인·반려 사례와 샘플 근거 문서가 연결되어 있습니다.
              </span>
            </div>
            <Link to="/procurement/substitutes">실제 데이터로 돌아가기</Link>
          </>
        ) : (
          <>
            <div>
              <strong>대체품 비교를 샘플로 확인하세요</strong>
              <span>
                원품·후보 규격과 검토 근거를 갖춘 가상 사례 100건입니다.
              </span>
            </div>
            <Link to="/procurement/substitutes?material=SAMPLE-SUB-&include_synthetic=true">
              샘플 데이터 100건 보기
            </Link>
          </>
        )}
      </div>
      <div className="purchase-section-heading">
        <h2>비교할 품목과 프로젝트 찾기</h2>
        <p>
          기간은 제안 등록일 기준입니다. 새 후보를 등록하려면 프로젝트를
          선택하세요.
        </p>
      </div>
      <Filters state={state} domain="procurement" showSyntheticToggle={false}>
        <Search state={state} name="material" label="품목 코드·규격" />
        <Search state={state} name="supplier" label="후보 공급사 검색" />
        <SelectFilter
          state={state}
          name="status"
          label="검토 상태"
          options={Object.entries(statuses)}
        />
      </Filters>
      {writable && (
        <>
          <button
            className="primary"
            disabled={!state.query.project_id}
            onClick={() =>
              state.query.project_id &&
              open({ kind: "new", project: state.query.project_id })
            }
          >
            후보 등록
          </button>
          {!state.query.project_id && (
            <small> 등록할 프로젝트를 선택하세요.</small>
          )}
        </>
      )}
      {editing?.context === context && (
        <ProductionDialog
          title={
            editing.editor.kind === "review"
              ? "대체품 근거 확인·검토"
              : editing.editor.kind === "edit"
                ? "대체 후보 수정"
                : "새 대체 후보 등록"
          }
          editing={mutation.pending}
          close={() => setEditing(null)}
        >
          <CandidateForm
            key={JSON.stringify(editing.editor)}
            editor={editing.editor}
            synthetic={state.query.include_synthetic}
            mutation={mutation}
            close={() => setEditing(null)}
          />
          {mutation.feedback}
        </ProductionDialog>
      )}
      {editing?.context !== context && mutation.feedback}
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRetry((n) => n + 1)}>
          대체 후보 다시 불러오기
        </button>
      )}
      {data && (
        <section className="panel">
          <h2>대체 후보 비교</h2>
          {!data.items.length ? (
            <div className="purchase-empty">
              <h3>조건에 해당하는 대체 후보가 없습니다.</h3>
              <p>
                검색 조건을 변경하거나 프로젝트를 선택해 비교안을 등록하세요.
              </p>
              <button className="secondary" onClick={state.reset}>
                조회 조건 초기화
              </button>
            </div>
          ) : (
            <div className="substitute-list">
              {data.items.map((row) => (
                <SubstituteCard
                  key={row.id}
                  row={row}
                  writable={writable}
                  reviewer={reviewer}
                  edit={() => open({ kind: "edit", row })}
                  review={() => open({ kind: "review", row })}
                />
              ))}
            </div>
          )}
          <Pager page={data} state={state} />
        </section>
      )}
    </div>
  );
}
