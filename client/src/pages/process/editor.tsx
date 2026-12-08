import { Fragment, useEffect, useState, type FormEvent } from "react";
import { request, day } from "../../api";
import { ErrorBox } from "../../components/common";
import { workspaceRequest } from "../../workspace/api";
import { toLocalInput } from "./shared";
import { ReferenceInput, referenceKinds, type Reference } from "./reference";

export type Collection = "plans" | "results" | "material-usages" | "conditions";
export type WorkRow = {
  id: number;
  version: number;
  project_id: number;
  is_synthetic: boolean;
  cancelled_at?: string | null;
  superseded_at?: string | null;
  [key: string]: string | number | boolean | null | undefined;
};
type ProjectChoice = {
  id: number;
  project_code: string;
  name: string;
  is_synthetic: boolean;
};
type Field = {
  name: string;
  label: string;
  type?: "number" | "date" | "datetime-local" | "checkbox" | "reference";
  optional?: boolean;
};

export const names: Record<Collection, string> = {
  plans: "공정 계획",
  results: "작업 실적",
  "material-usages": "자재 투입",
  conditions: "작업 조건",
};
const assignments: Field[] = [
  { name: "process_code", label: "공정 코드" },
  { name: "operator", label: "작업자", optional: true },
  { name: "equipment_code", label: "설비 코드", optional: true },
  { name: "part_code", label: "부품 코드", optional: true },
];
const unit: Field = { name: "unit", label: "단위" };
const schema: Record<Collection, Field[]> = {
  plans: [
    ...assignments,
    { name: "planned_quantity", label: "계획 수량", type: "number" },
    unit,
    { name: "planned_hours", label: "계획 공수 (h)", type: "number" },
    { name: "due_on", label: "예정일", type: "date" },
    { name: "approved", label: "승인된 계획", type: "checkbox" },
  ],
  results: [
    { name: "plan_id", label: "공정 계획", type: "reference", optional: true },
    ...assignments,
    { name: "quantity", label: "완료 수량", type: "number" },
    unit,
    { name: "hours", label: "실적 공수 (h)", type: "number" },
    { name: "started_at", label: "시작 시각 (서울)", type: "datetime-local" },
    { name: "ended_at", label: "종료 시각 (서울)", type: "datetime-local" },
    { name: "lot", label: "생산 LOT", optional: true },
    { name: "is_rework", label: "재작업", type: "checkbox" },
  ],
  "material-usages": [
    { name: "receipt_id", label: "입고 LOT", type: "reference" },
    { name: "result_id", label: "작업 실적", type: "reference" },
    { name: "quantity", label: "투입 수량", type: "number" },
    unit,
  ],
  conditions: [
    ...assignments,
    { name: "applied_on", label: "적용일", type: "date" },
    { name: "standard_id", label: "승인 작업표준 개정", type: "reference" },
    { name: "parameter", label: "관리 항목" },
    { name: "value", label: "설정값", type: "number" },
    unit,
    { name: "lower", label: "하한", type: "number", optional: true },
    { name: "upper", label: "상한", type: "number", optional: true },
  ],
};

function fieldInput(row: WorkRow | null, field: Field) {
  const value = row?.[field.name];
  if (field.type === "datetime-local") return toLocalInput(String(value ?? ""));
  if (field.type === "date") return String(value ?? day());
  return String(value ?? "");
}

export function ProcessEditor({
  kind,
  row,
  projectId,
  synthetic,
  dismiss,
  saved,
  initialValues,
  embedded = false,
  guided = false,
}: {
  kind: Collection;
  row: WorkRow | null;
  projectId?: number | null;
  synthetic: boolean;
  dismiss: () => void;
  saved: () => void;
  initialValues?: Record<string, string>;
  embedded?: boolean;
  guided?: boolean;
}) {
  const [project, setProject] = useState(
    String(row?.project_id || projectId || ""),
  );
  const [values, setValues] = useState(() => ({
    ...Object.fromEntries(
      schema[kind].map((field) => [field.name, fieldInput(row, field)]),
    ),
    ...(!row ? initialValues : {}),
  }));
  const [projects, setProjects] = useState<ProjectChoice[]>();
  const [projectError, setProjectError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    request<ProjectChoice[]>(
      `/platform/projects?include_synthetic=${synthetic}`,
    )
      .then((data) => {
        if (active) setProjects(data);
      })
      .catch((reason: Error) => {
        if (active) setProjectError(reason.message);
      });
    return () => {
      active = false;
    };
  }, [synthetic]);

  function change(name: string, value: string, choice?: Reference) {
    setValues((previous) => {
      const next = { ...previous, [name]: value };
      if (["process_code", "part_code", "applied_on"].includes(name))
        next.standard_id = "";
      if ((name === "plan_id" || name === "receipt_id") && choice?.unit)
        next.unit = choice.unit;
      if (name === "plan_id" && choice?.process_code)
        next.process_code = choice.process_code;
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { project_id: Number(project) };
    for (const field of schema[kind]) {
      const raw = values[field.name];
      if (field.type === "checkbox") body[field.name] = data.has(field.name);
      else if (!raw && field.optional) body[field.name] = null;
      else if (field.type === "reference") body[field.name] = Number(raw);
      else if (field.type === "datetime-local") {
        const stored = row?.[field.name];
        body[field.name] =
          stored && raw === fieldInput(row, field) ? stored : `${raw}+09:00`;
      } else body[field.name] = raw;
    }
    if (row) body.version = row.version;
    setBusy(true);
    setError("");
    try {
      await workspaceRequest(
        `/process/${kind}${row ? `/${row.id}` : ""}`,
        {},
        row ? "PUT" : "POST",
        body,
      );
      saved();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="panel"
      aria-label={`${names[kind]} 편집`}
    >
      {!embedded && (
        <div className="panel-title">
          <h2>
            {names[kind]}{" "}
            {row ? (kind === "conditions" ? "개정" : "수정") : "등록"}
          </h2>
        </div>
      )}
      {guided && (
        <div className="process-entry-guide">
          <h3>
            {kind === "conditions"
              ? "1. 작업 대상 → 2. 적용일·승인 표준 → 3. 설정값·허용 범위"
              : "1. 프로젝트·계획 선택 → 2. 작업 정보 → 3. 수량·시간·LOT"}
          </h3>
          <p>
            {kind === "conditions"
              ? "공정과 부품, 적용일에 맞는 승인 작업표준을 선택하세요. 허용 범위는 해당 표준의 조건을 확인해 입력하세요."
              : "계획을 선택하면 공정 코드와 단위를 가져옵니다. 실적 공수는 실제 투입 공수를 입력하세요."}
          </p>
        </div>
      )}
      <div className="form-grid">
        <label className="field">
          <span>프로젝트</span>
          <select
            value={project}
            required
            disabled={!!row || busy}
            onChange={(event) => {
              setProject(event.target.value);
              setValues((previous) => ({
                ...previous,
                plan_id: "",
                standard_id: "",
                result_id: "",
                receipt_id: "",
              }));
            }}
          >
            <option value="">프로젝트 선택</option>
            {project &&
              !projects?.some((option) => String(option.id) === project) && (
                <option value={project}>#{project}</option>
              )}
            {projects?.map((option) => (
              <option key={option.id} value={option.id}>
                {option.project_code} · {option.name}
                {option.is_synthetic ? " · 가상" : ""}
              </option>
            ))}
          </select>
        </label>
        {schema[kind]
          .map((field) => {
            if (field.type === "reference") {
              const referenceKind =
                referenceKinds[field.name as keyof typeof referenceKinds];
              const standardContext =
                referenceKind === "standards"
                  ? {
                      process_code: values.process_code.trim(),
                      part_code: values.part_code.trim(),
                      applied_on: values.applied_on,
                    }
                  : undefined;
              const query = {
                project_id: project,
                include_synthetic: synthetic,
                ...standardContext,
              };
              return (
                <ReferenceInput
                  key={JSON.stringify([referenceKind, query])}
                  kind={referenceKind}
                  label={field.label}
                  value={values[field.name]}
                  optional={field.optional}
                  query={query}
                  disabled={
                    busy ||
                    !project ||
                    Boolean(
                      standardContext &&
                      (!standardContext.process_code ||
                        !standardContext.applied_on),
                    )
                  }
                  onChange={(choice) =>
                    change(field.name, choice ? String(choice.id) : "", choice)
                  }
                />
              );
            }
            const timestamp = field.type === "datetime-local";
            return (
              <label className="field" key={field.name}>
                <span>{field.label}</span>
                {field.type === "checkbox" ? (
                  <input
                    type="checkbox"
                    name={field.name}
                    defaultChecked={Boolean(row?.[field.name])}
                    disabled={busy}
                  />
                ) : (
                  <input
                    value={values[field.name]}
                    required={!field.optional}
                    type={
                      timestamp
                        ? embedded && !guided
                          ? "datetime-local"
                          : "text"
                        : field.type || "text"
                    }
                    step={
                      timestamp && embedded && !guided
                        ? "1"
                        : field.type === "number"
                          ? "any"
                          : undefined
                    }
                    pattern={
                      timestamp
                        ? "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?"
                        : undefined
                    }
                    placeholder={timestamp ? "2026-12-05T12:00:00" : undefined}
                    title={
                      timestamp
                        ? "YYYY-MM-DDTHH:mm:ss, 초 미만은 최대 6자리"
                        : undefined
                    }
                    readOnly={
                      kind === "material-usages" && field.name === "unit"
                    }
                    disabled={busy}
                    onChange={(event) => change(field.name, event.target.value)}
                  />
                )}
              </label>
            );
          })
          .map((element, index) => (
            <Fragment key={schema[kind][index].name}>
              {guided &&
                (kind === "conditions" ? [0, 4, 6] : [0, 1, 5]).includes(
                  index,
                ) && (
                  <h3 className="process-form-step">
                    {kind === "conditions"
                      ? index === 0
                        ? "1. 작업 대상"
                        : index === 4
                          ? "2. 적용일·승인 표준"
                          : "3. 설정값·허용 범위"
                      : index === 0
                        ? "1. 계획 연결"
                        : index === 1
                          ? "2. 작업 정보"
                          : "3. 완료 수량·시간·LOT"}
                  </h3>
                )}
              {element}
            </Fragment>
          ))}
      </div>
      <ErrorBox message={error || projectError} />
      <button className="primary" disabled={busy || !project}>
        {busy ? "저장 중…" : "저장"}
      </button>
      <button
        className="secondary"
        type="button"
        onClick={dismiss}
        disabled={busy}
      >
        닫기
      </button>
    </form>
  );
}
