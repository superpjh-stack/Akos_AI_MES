import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiRequestError } from "../../api";
import { workspaceRequest } from "../../workspace/api";
import { ReferenceInput } from "../process/reference";
import type { Catalog, Definition, Target } from "./types";

function errorText(e: unknown) {
  return e instanceof Error ? e.message : "저장에 실패했습니다.";
}
function values(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<
    string,
    string
  >;
}

export function DefinitionForm({
  catalog,
  editing,
  done,
  refresh,
}: {
  catalog: Catalog;
  editing?: Definition;
  done: () => void;
  refresh: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    formRef.current?.scrollIntoView?.({ block: "start" });
  }, []);
  const [formulaKey, setFormula] = useState(
    editing?.formula_key ?? catalog.formulas[0]?.key,
  );
  const [version, setVersion] = useState(editing?.version);
  const latest = catalog.items.find((d) => d.id === editing?.id);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const formula = catalog.formulas.find((f) => f.key === formulaKey);
  async function save(e: FormEvent<HTMLFormElement>) {
    const v = values(e);
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await workspaceRequest(
        "/kpi/definitions" + (editing ? "/" + editing.id : ""),
        {},
        editing ? "PUT" : "POST",
        {
          key: v.key,
          name: v.name,
          formula_key: formulaKey,
          unit: formula?.unit ?? v.unit,
          direction: v.direction,
          active: v.active === "on",
          ...(editing ? { version } : {}),
        },
      );
      done();
    } catch (e) {
      setError(errorText(e));
      if (e instanceof ApiRequestError && e.status === 409) refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <form ref={formRef} className="panel kpi-editor" onSubmit={save}>
      <h2>{editing ? "지표 수정" : "지표 등록"}</h2>
      <p className="muted">
        등록된 산식으로 계산합니다. 개선 방향은 목표 달성 판정에 사용됩니다.
        비활성화해도 기존 목표 이력은 남습니다.
      </p>
      <fieldset className="decision-form-body" disabled={busy}>
        <div className="form-grid">
          <label className="field">
            지표 코드
            <input required name="key" defaultValue={editing?.key} />
          </label>
          <label className="field">
            지표명
            <input required name="name" defaultValue={editing?.name} />
          </label>
          <label className="field">
            산식
            <select
              value={formulaKey}
              onChange={(e) => setFormula(e.target.value)}
            >
              {catalog.formulas.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            단위
            {formula?.unit ? (
              <input readOnly value={formula.unit} />
            ) : (
              <input required name="unit" defaultValue={editing?.unit} />
            )}
          </label>
          <label className="field">
            개선 방향
            <select
              name="direction"
              defaultValue={editing?.direction ?? "higher"}
            >
              <option value="higher">상향 · 높을수록 좋음</option>
              <option value="lower">하향 · 낮을수록 좋음</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              name="active"
              defaultChecked={editing?.active ?? true}
            />
            활성
          </label>
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {editing && latest && latest.version !== version && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setVersion(latest.version);
            setError("");
          }}
        >
          입력 유지하고 최신 버전 {latest.version} 적용
        </button>
      )}
      {editing && <p>저장 기준 버전 {version}</p>}
      <button
        className="primary"
        disabled={busy || (editing && latest?.version !== version)}
      >
        지표 저장
      </button>{" "}
      <button type="button" disabled={busy} onClick={done}>
        닫기
      </button>
    </form>
  );
}

export function TargetForm({
  catalog,
  editing,
  done,
  refresh,
  synthetic,
  initialDefinition,
  initialProject,
  initialProcess,
  initialStart,
  initialEnd,
}: {
  catalog: Catalog;
  editing?: Target;
  done: () => void;
  refresh: () => void;
  synthetic: boolean;
  initialDefinition?: number;
  initialProject?: number;
  initialProcess?: string;
  initialStart?: string;
  initialEnd?: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    formRef.current?.scrollIntoView?.({ block: "start" });
  }, []);
  const [definitionId, setDefinitionId] = useState(
    String(
      editing?.definition_id ??
        catalog.items.find((d) => d.id === initialDefinition && d.active)?.id ??
        catalog.items.find((d) => d.active)?.id ??
        "",
    ),
  );
  const [project, setProject] = useState(
    String(editing ? (editing.project_id ?? "") : (initialProject ?? "")),
  );
  const [base, setBase] = useState(editing);
  const [checkLatest, setCheckLatest] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const definition = catalog.items.find((d) => String(d.id) === definitionId);
  const formula = catalog.formulas.find(
    (f) => f.key === definition?.formula_key,
  );
  async function save(e: FormEvent<HTMLFormElement>) {
    const v = values(e);
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await workspaceRequest(
        "/kpi/targets" + (base ? "/" + base.id : ""),
        {},
        editing ? "PUT" : "POST",
        {
          owner: v.owner,
          target: Number(v.target),
          valid_from: v.valid_from,
          valid_to: v.valid_to || null,
          ...(base
            ? { revision: base.revision }
            : {
                definition_id: Number(definitionId),
                project_id: project ? Number(project) : null,
                process_code:
                  (formula?.domain === "productivity" &&
                    v.process_code?.trim()) ||
                  null,
              }),
        },
      );
      done();
    } catch (e) {
      setError(errorText(e));
      if (e instanceof ApiRequestError && e.status === 409) {
        setCheckLatest(!!base);
        refresh();
      }
    } finally {
      setBusy(false);
    }
  }
  async function adoptLatest() {
    if (!base) return;
    setBusy(true);
    try {
      const latest = await workspaceRequest<Target>(
        `/kpi/targets/${base.id}/latest`,
      );
      setCheckLatest(false);
      if (latest.id !== base.id) {
        setBase(latest);
        setError("");
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form ref={formRef} className="panel kpi-editor" onSubmit={save}>
      <h2>{editing ? "목표 개정" : "목표 등록"}</h2>
      <div className="notice">
        {editing
          ? "지표·프로젝트·공정은 유지됩니다. 새 시작일은 이전 목표 시작일 이후여야 하며, 이전 적용 기간은 새 시작일 전날까지로 조정됩니다."
          : "프로젝트를 ‘공통’으로 두면 특정 프로젝트에 한정되지 않는 목표입니다. 공정 코드를 비워두면 공정 공통 목표입니다."}
      </div>
      <fieldset className="decision-form-body" disabled={busy}>
        <div className="form-grid">
          <label className="field">
            대상 지표
            <select
              required
              disabled={!!editing}
              value={definitionId}
              onChange={(e) => setDefinitionId(e.target.value)}
            >
              <option value="">선택</option>
              {catalog.items
                .filter((d) => d.active || editing?.definition_id === d.id)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </select>
          </label>
          <ReferenceInput
            path="/equipment/references/projects"
            label="적용 프로젝트"
            optional
            disabled={!!editing}
            emptyLabel="공통"
            value={project}
            query={{ include_synthetic: synthetic }}
            onChange={(r) => setProject(String(r?.id ?? ""))}
          />
          {formula?.domain === "productivity" && (
            <label className="field">
              적용 공정 코드
              <input
                name="process_code"
                disabled={!!editing}
                defaultValue={editing?.process_code ?? initialProcess ?? ""}
                placeholder="공통"
              />
            </label>
          )}
          <label className="field">
            목표값 ({definition?.unit ?? "—"})
            <input
              required
              type="number"
              min="0"
              max={definition?.unit === "%" ? 100 : undefined}
              step="any"
              name="target"
              defaultValue={editing?.target}
            />
          </label>
          <label className="field">
            담당자
            <input required name="owner" defaultValue={editing?.owner} />
          </label>
          <label className="field">
            적용 시작일
            <input
              required
              type="date"
              name="valid_from"
              defaultValue={editing ? undefined : initialStart}
            />
          </label>
          <label className="field">
            적용 종료일
            <input
              type="date"
              name="valid_to"
              defaultValue={
                editing ? (editing.valid_to ?? "") : (initialEnd ?? "")
              }
            />
          </label>
        </div>
      </fieldset>
      {formula && (
        <p>
          {formula.label} ·{" "}
          {definition?.direction === "higher" ? "상향" : "하향"} 개선
        </p>
      )}
      {definition && (
        <p className="muted">
          {definition.direction === "higher"
            ? "목표 이상이면 달성"
            : "목표 이하이면 달성"}{" "}
          · 단위 {definition.unit}
          {["production_quantity", "actual_hours"].includes(
            definition.formula_key,
          ) && " · 하루 합계 목표로 비교합니다"}
        </p>
      )}
      {base && (
        <p>
          저장 기준 개정 {base.revision} · 기존 목표 {base.target} · 담당{" "}
          {base.owner} · 기간 {base.valid_from} ~ {base.valid_to ?? "계속"}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {checkLatest && (
        <button type="button" disabled={busy} onClick={adoptLatest}>
          입력 유지하고 최신 개정 적용
        </button>
      )}
      <button
        className="primary"
        disabled={busy || !definitionId || checkLatest}
      >
        목표 저장
      </button>{" "}
      <button type="button" disabled={busy} onClick={done}>
        닫기
      </button>
    </form>
  );
}
