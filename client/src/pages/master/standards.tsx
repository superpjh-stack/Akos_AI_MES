import { useState } from "react";
import { Link } from "react-router-dom";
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
        <Field
          label="적용일"
          name="effective_on"
          type="date"
          value={row?.effective_on}
        />
      </div>
      <DocumentPicker row={row} />
      <h3>작업 순서</h3>
      <ol className="master-edit-steps">
        {steps.map((step, index) => (
          <li key={index}>
            <div className="master-fields">
              <label className="field">
                작업 {index + 1}
                <textarea
                  required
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
    </MasterForm>
  );
}

export function WorkStandards({ admin }: { admin: boolean }) {
  const master = useMaster<Standard>("standards");
  return (
    <MasterFrame
      master={master}
      title="작업표준 관리"
      description="공정별 작업 순서와 점검 항목을 편집하고 작업표준을 승인합니다."
      admin={admin}
      filters={[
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
            <ol className="master-read-steps">
              {row.ordered_steps.map((step, index) => (
                <li key={index}>
                  <strong>{step.instruction}</strong>
                  {step.condition && <span>조건 · {step.condition}</span>}
                  {step.check_item && <span>점검 · {step.check_item}</span>}
                </li>
              ))}
            </ol>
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
