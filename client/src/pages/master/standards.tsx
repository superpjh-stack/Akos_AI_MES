import { useState } from "react";
import { day } from "../../api";
import { Link, useSearchParams } from "react-router-dom";
import { Badge } from "../../components/common";
import { DocumentPicker, type Document } from "./document-picker";
import {
  activeFilter,
  appliedFilter,
  dateFormat,
  Field,
  formText,
  MasterForm,
  MasterFrame,
  optionalText,
  Status,
  useMaster,
  type Revision,
} from "./shared";

type Step = {
  instruction: string;
  condition: string | null;
  check_item: string | null;
};
type Standard = Revision & {
  process_code: string;
  product_code: string;
  ordered_steps: Step[];
  document_version_id: number | null;
  document: Document | null;
  status: "draft" | "approved";
  effective_on: string | null;
  can_retire: boolean;
};
const emptyStep: Step = { instruction: "", condition: null, check_item: null };

function StandardForm({
  master,
}: {
  master: ReturnType<typeof useMaster<Standard>>;
}) {
  const row = master.editing;
  const [steps, setSteps] = useState(row?.ordered_steps ?? [emptyStep]);
  const [effective, setEffective] = useState(row?.effective_on ?? "");

  function change(index: number, key: keyof Step, value: string) {
    setSteps((previous) =>
      previous.map((step, position) =>
        position === index ? { ...step, [key]: value } : step,
      ),
    );
  }
  function move(index: number, direction: number) {
    setSteps((previous) => {
      const sorted = [...previous];
      const target = index + direction;
      [sorted[target], sorted[index]] = [sorted[index], sorted[target]];
      return sorted;
    });
  }
  function submit(data: FormData) {
    const documentId = optionalText(data, "document_version_id");
    void master.save(
      {
        code: formText(data, "code"),
        process_code: formText(data, "process_code"),
        product_code: formText(data, "product_code"),
        effective_on: optionalText(data, "effective_on"),
        document_version_id: documentId ? Number(documentId) : null,
        ordered_steps: steps,
      },
      "작업표준 초안을 저장했습니다.",
    );
  }

  return (
    <MasterForm
      title={
        row
          ? `${row.code} ${row.status === "approved" ? "개정" : "초안 수정"}`
          : "작업표준 등록"
      }
      submit={submit}
      submitLabel="초안 저장"
      close={() => master.open(undefined)}
      busy={master.busy}
    >
      <div className="standard-editor-intro">
        <strong>
          {row?.status === "approved"
            ? `개정 ${row.revision + 1} 초안 작성`
            : "작업표준 초안 작성"}
        </strong>
        <p>
          ① 적용 대상과 날짜 → ② 근거 문서 → ③ 작업·조건·점검 순서로 작성하세요.
          초안 저장 후 별도로 승인해야 적용 기준이 됩니다.
        </p>
        {row?.status === "approved" && (
          <small>
            기존 승인 개정은 유지됩니다. 새 초안의 작성만으로 현장 적용 기준이
            바뀌지 않습니다.
          </small>
        )}
      </div>
      <div className="master-fields">
        <Field
          label="표준 코드"
          name="code"
          value={row?.code}
          readOnly={!!row}
          required
        />
        <Field
          label="공정 코드"
          name="process_code"
          value={row?.process_code}
          required
        />
        <Field
          label="제품 코드"
          name="product_code"
          value={row?.product_code}
          required
        />
        <label className="field">
          적용일
          <input
            type="date"
            name="effective_on"
            value={effective}
            onChange={(e) => setEffective(e.target.value)}
          />
          <small>
            초안에서는 미정으로 둘 수 있으며 승인 전에는 필수입니다.
          </small>
        </label>
      </div>
      <h3>
        근거 문서 연결 <small>선택</small>
      </h3>
      <p className="muted">
        자료실의 문서 개정을 연결하면 작업자가 원본을 함께 확인할 수 있습니다.
      </p>
      <DocumentPicker row={row} />
      <div className="standard-step-heading">
        <h3>작업 순서 · {steps.length}단계</h3>
        <span>작업은 필수, 조건과 점검 항목은 선택입니다.</span>
      </div>
      <ol className="master-edit-steps">
        {steps.map((step, index) => (
          <li key={index}>
            <h4>STEP {String(index + 1).padStart(2, "0")}</h4>
            <div className="master-fields">
              <label className="field">
                작업 {index + 1}
                <textarea
                  required
                  placeholder="예: 부품을 지그에 고정하고 지정 순서로 체결"
                  maxLength={4000}
                  value={step.instruction}
                  onChange={(event) =>
                    change(index, "instruction", event.target.value)
                  }
                />
              </label>
              <label className="field">
                조건 {index + 1}
                <textarea
                  maxLength={4000}
                  placeholder="예: 체결 토크 12 N·m, 설비 설정값"
                  value={step.condition ?? ""}
                  onChange={(event) =>
                    change(index, "condition", event.target.value)
                  }
                />
              </label>
              <label className="field">
                점검 항목 {index + 1}
                <textarea
                  maxLength={4000}
                  placeholder="예: 체결 누락·흔들림·외관 손상 확인"
                  value={step.check_item ?? ""}
                  onChange={(event) =>
                    change(index, "check_item", event.target.value)
                  }
                />
              </label>
            </div>
            <div className="actions">
              <button
                type="button"
                className="secondary"
                disabled={!index}
                aria-label={`단계 ${index + 1} 위로`}
                onClick={() => move(index, -1)}
              >
                위로
              </button>
              <button
                type="button"
                className="secondary"
                disabled={index === steps.length - 1}
                aria-label={`단계 ${index + 1} 아래로`}
                onClick={() => move(index, 1)}
              >
                아래로
              </button>
              <button
                type="button"
                className="secondary"
                disabled={steps.length <= 1}
                aria-label={`단계 ${index + 1} 삭제`}
                onClick={() =>
                  setSteps((previous) =>
                    previous.filter((_, position) => position !== index),
                  )
                }
              >
                삭제
              </button>
            </div>
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="secondary"
        disabled={steps.length >= 100}
        onClick={() => setSteps((previous) => [...previous, emptyStep])}
      >
        단계 추가
      </button>
      <div className="standard-draft-summary">
        <strong>저장 전 확인</strong>
        <p>
          작업 {steps.length}단계 · 조건 작성{" "}
          {steps.filter((s) => s.condition?.trim()).length}단계 · 점검 항목 작성{" "}
          {steps.filter((s) => s.check_item?.trim()).length}단계
        </p>
        <p>적용일 {effective || "미정 — 초안 저장 후 승인 전에 지정하세요."}</p>
      </div>
    </MasterForm>
  );
}

export function WorkStandards({ admin }: { admin: boolean }) {
  const master = useMaster<Standard>("standards");
  const [params, setParams] = useSearchParams();
  function view(mode: "today" | "draft" | "all") {
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("revision");
    next.delete("active");
    next.delete("applied_on");
    next.delete("status");
    if (mode === "today") next.set("applied_on", day());
    if (mode === "draft") {
      next.set("status", "draft");
      next.set("active", "true");
    }
    setParams(next);
  }
  return (
    <MasterFrame
      master={master}
      title="작업표준 관리"
      description="공정별 작업 순서와 점검 항목을 편집하고 작업표준을 승인합니다."
      admin={admin}
      syntheticSelect
      overview={
        <div className="quality-overview standard-overview">
          <div>
            <span>조회 조건에 맞는 개정 기록</span>
            <strong>
              {master.loading ? "—" : (master.data?.total ?? "—")}
              <small>건</small>
            </strong>
            <p>
              {params.get("applied_on")
                ? `${params.get("applied_on")}에 적용되는 승인 개정입니다.`
                : params.get("status") === "draft"
                  ? "작성·검토 중인 초안입니다. 현장 적용 전 승인이 필요합니다."
                  : "최신 개정과 현장 적용 개정은 다를 수 있습니다."}
            </p>
          </div>
          <section>
            <h3>지금 필요한 작업표준 찾기</h3>
            <p>
              검사·작업 날짜에 맞는 승인 표준을 확인하고, 제품과 공정 코드로
              범위를 좁히세요.
            </p>
            <div className="actions">
              <button className="secondary" onClick={() => view("today")}>
                오늘 적용 표준
              </button>
              <button className="secondary" onClick={() => view("draft")}>
                작성 중 초안
              </button>
              <button className="subtle" onClick={() => view("all")}>
                전체 개정 이력
              </button>
              <button className="subtle" onClick={() => setParams({})}>
                필터 초기화
              </button>
            </div>
          </section>
        </div>
      }
      filters={[
        { key: "code", label: "표준 코드 (정확히 일치)" },
        { key: "process_code", label: "공정 코드" },
        { key: "product_code", label: "제품 코드" },
        { key: "revision", label: "개정", type: "number" },
        {
          key: "status",
          label: "승인 상태",
          options: [
            ["approved", "승인됨"],
            ["draft", "초안"],
          ],
        },
        appliedFilter,
        activeFilter,
      ]}
      form={<StandardForm key={master.editing?.id ?? "new"} master={master} />}
    >
      <div className="master-revisions">
        {master.data?.items.map((row) => (
          <article
            className="panel master-revision"
            key={row.id}
            aria-label={`${row.code} 개정 ${row.revision}`}
          >
            <header>
              <h2>
                {row.code} <small>개정 {row.revision}</small>
              </h2>
              <Badge value={row.status === "approved" ? "승인됨" : "초안"} />
              <Badge value={row.is_current ? "최신 개정" : "과거 개정"} />
              <Status row={row} />
            </header>
            <dl>
              <div>
                <dt>공정</dt>
                <dd>{row.process_code}</dd>
              </div>
              <div>
                <dt>제품</dt>
                <dd>{row.product_code}</dd>
              </div>
              <div>
                <dt>적용일</dt>
                <dd>
                  {row.effective_on
                    ? dateFormat.format(
                        new Date(`${row.effective_on}T00:00:00+09:00`),
                      )
                    : "미정"}
                </dd>
              </div>
              <div>
                <dt>승인자</dt>
                <dd>{row.approved_by ?? "—"}</dd>
              </div>
              <div>
                <dt>첨부 문서</dt>
                <dd>
                  {row.document ? (
                    <Link to={row.document.href}>
                      {row.document.label} · 개정 {row.document.revision}
                    </Link>
                  ) : (
                    "—"
                  )}
                </dd>
              </div>
            </dl>
            <StandardSteps key={`${row.id}-${row.version}`} row={row} />
            {row.status === "draft" && (
              <p className="standard-approval-note">
                {row.effective_on
                  ? `초안입니다. 승인하면 ${row.effective_on}부터 적용 대상으로 조회됩니다.`
                  : "승인하려면 먼저 초안 수정에서 적용일을 지정하세요."}
              </p>
            )}
            {admin && (row.is_current || row.can_retire) && (
              <div className="actions">
                {row.is_current && (
                  <button
                    className="secondary"
                    disabled={master.busy}
                    onClick={() => master.open(row)}
                  >
                    {row.status === "approved"
                      ? "개정"
                      : row.active
                        ? "초안 수정"
                        : "새 초안 작성"}
                  </button>
                )}
                {row.is_current && row.active && row.status === "draft" && (
                  <>
                    <button
                      disabled={master.busy || !row.effective_on}
                      onClick={() =>
                        void master.act(
                          row,
                          "approve",
                          "작업표준을 승인했습니다.",
                        )
                      }
                    >
                      승인
                    </button>
                    <button
                      className="secondary"
                      disabled={master.busy}
                      onClick={() =>
                        void master.act(
                          row,
                          "deactivate",
                          "초안을 폐기했습니다.",
                        )
                      }
                    >
                      초안 폐기
                    </button>
                  </>
                )}
                {row.can_retire && (
                  <button
                    className="secondary"
                    disabled={master.busy}
                    onClick={() =>
                      void master.act(
                        row,
                        "deactivate",
                        "승인 개정을 비활성화했습니다.",
                      )
                    }
                  >
                    승인 개정 비활성화
                  </button>
                )}
              </div>
            )}
          </article>
        ))}
      </div>
    </MasterFrame>
  );
}

function StandardSteps({ row }: { row: Standard }) {
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<number[]>([]);
  return (
    <section className="standard-reading" aria-label={`${row.code} 작업 순서`}>
      <div className="standard-step-heading">
        <strong>작업 순서 · {row.ordered_steps.length}단계</strong>
        <button
          type="button"
          className="subtle"
          aria-pressed={checking}
          onClick={() => setChecking(!checking)}
        >
          {checking ? "읽기 모드" : "순서 확인 모드"}
        </button>
      </div>
      {checking && (
        <div className="standard-local-check">
          <p role="status">
            확인한 단계 {checked.length} / {row.ordered_steps.length}
          </p>
          <small>
            개인 확인용입니다. 작업 완료·검사 결과로 저장되지 않으며
            새로고침하면 초기화됩니다. 적용 여부는 ‘오늘 적용 표준’에서
            확인하세요.
          </small>
          <button
            type="button"
            className="subtle"
            onClick={() => setChecked([])}
          >
            확인 초기화
          </button>
        </div>
      )}
      <ol className="master-read-steps standard-read-steps">
        {row.ordered_steps.map((step, index) => (
          <li
            key={index}
            className={
              checking && checked.includes(index) ? "step-checked" : ""
            }
          >
            <div className="standard-step-title">
              <span className="standard-step-number">
                {String(index + 1).padStart(2, "0")}
              </span>
              <strong>{step.instruction}</strong>
              {checking && (
                <label className="check">
                  <input
                    type="checkbox"
                    aria-label={`${row.code} 단계 ${index + 1} 확인`}
                    checked={checked.includes(index)}
                    onChange={(e) =>
                      setChecked(
                        e.target.checked
                          ? [...checked, index]
                          : checked.filter((n) => n !== index),
                      )
                    }
                  />
                  확인
                </label>
              )}
            </div>
            <div className="standard-step-details">
              <section>
                <span>작업 조건</span>
                <p>{step.condition || "별도 조건 미등록"}</p>
              </section>
              <section>
                <span>점검 항목</span>
                <p>{step.check_item || "점검 항목 미등록"}</p>
              </section>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
