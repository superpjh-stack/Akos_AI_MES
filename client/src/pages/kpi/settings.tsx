import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { SlidersHorizontal } from "lucide-react";
import { ReferenceInput } from "../process/reference";
import { DefinitionForm, TargetForm } from "./forms";
import {
  WorkspaceFilters,
  WorkspacePagination,
} from "../../components/workspace";
import { useWorkspaceFilters } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import { LoadState, useProcessData } from "../process/shared";
import type { Catalog, Definition, Target } from "./types";

export function KpiSettings() {
  const state = useWorkspaceFilters();
  const [params, setParams] = useSearchParams();
  const [refresh, setRefresh] = useState(0);
  const [editor, setEditor] = useState<{
    key: number;
    type: "target" | "definition";
    target?: Target;
    definition?: Definition;
  }>();
  const catalog = useProcessData<Catalog>(
    "/kpi/definitions",
    {},
    refresh,
    true,
  );
  const filters = {
    ...state.value,
    process_code: params.get("process_code"),
    definition_id: params.get("definition_id"),
  };
  const targets = useProcessData<Page<Target>>(
    "/kpi/targets",
    filters,
    refresh,
    true,
  );
  function reload() {
    setRefresh((n) => n + 1);
  }
  function done() {
    setEditor(undefined);
    reload();
  }
  function edit(
    type: "target" | "definition",
    definition?: Definition,
    target?: Target,
  ) {
    setEditor((old) => ({
      key: (old?.key ?? 0) + 1,
      type,
      definition,
      target,
    }));
  }
  function update(k: string, v: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next);
  }
  const defs = catalog?.data;
  return (
    <div className="purchase-workbench kpi-settings">
      <h1>KPI 관리</h1>
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">KPI CONFIGURATION</span>
          <h2>무엇을 측정할지 정하고, 언제 적용할 목표인지 명확히 하세요.</h2>
          <p>① 지표·산식 정의 → ② 적용 대상·목표 설정 → ③ 개정 이력 관리</p>
          <small>
            목표 개정은 기존 기록을 덮어쓰지 않고 새 이력으로 저장합니다.
          </small>
        </div>
        <SlidersHorizontal size={46} aria-hidden="true" />
      </header>
      <div className="alarm-summary">
        <article>
          <span>등록된 지표</span>
          <strong>
            {defs?.items.length ?? "—"}
            <small> 개</small>
          </strong>
          <small>지표 정의는 전체 목록 기준</small>
        </article>
        <article>
          <span>활성 지표</span>
          <strong>
            {defs?.items.filter((d) => d.active).length ?? "—"}
            <small> 개</small>
          </strong>
          <small>새 목표를 설정할 수 있는 지표</small>
        </article>
        <article>
          <span>조회된 목표 이력</span>
          <strong>
            {targets?.data?.total ?? "—"}
            <small> 건</small>
          </strong>
          <small>조회 조건 전체 · 과거 개정 포함</small>
        </article>
      </div>
      <section className="panel">
        <h2>목표 이력 조회 범위</h2>
        <p className="muted">
          기간은 목표 적용 기간과 겹치는 이력을 찾습니다. 프로젝트·공정 선택 시
          해당 범위와 공통 목표를 함께 조회합니다. 아래 지표 정의는 이 필터와
          별개입니다.
        </p>
        <WorkspaceFilters
          {...state}
          showSyntheticToggle={false}
          onReset={() => setParams({})}
          projectControl={
            <ReferenceInput
              path="/equipment/references/projects"
              label="프로젝트"
              optional
              disabled={false}
              value={String(filters.project_id ?? "")}
              query={{ include_synthetic: filters.include_synthetic }}
              onChange={(r) => update("project_id", String(r?.id ?? ""))}
            />
          }
        />
        <label className="field">
          공정 코드
          <input
            type="search"
            value={filters.process_code ?? ""}
            onChange={(e) => update("process_code", e.target.value)}
          />
        </label>
        <label className="field">
          지표 필터
          <select
            value={filters.definition_id ?? ""}
            onChange={(e) => update("definition_id", e.target.value)}
          >
            <option value="">전체 지표</option>
            {defs?.items.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </section>
      <div className="training-section-heading">
        <p className="muted">
          {filters.include_synthetic ? "샘플·가상 목표 포함" : "실제 목표 기준"}{" "}
          ·{" "}
          <Link
            to={
              filters.include_synthetic
                ? "/kpi/settings?include_synthetic=false"
                : "/kpi/settings?include_synthetic=true"
            }
          >
            {filters.include_synthetic
              ? "실제 목표만 보기"
              : "샘플 목표 함께 보기"}
          </Link>
        </p>
        <button className="secondary" onClick={reload}>
          설정 새로고침
        </button>
      </div>
      <LoadState response={catalog} />
      {defs && (
        <>
          <div className="training-section-heading">
            <div>
              <h2>1. 지표 정의</h2>
              <p className="muted">
                산식·단위·개선 방향을 설정합니다. 목표 이력이 있는 지표의
                코드·산식·단위·방향은 변경할 수 없습니다.
              </p>
            </div>
            <button className="primary" onClick={() => edit("definition")}>
              새 지표
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>코드 · 지표명</th>
                  <th>산식</th>
                  <th>단위</th>
                  <th>개선 방향</th>
                  <th>상태</th>
                  <th>변경</th>
                </tr>
              </thead>
              <tbody>
                {defs.items.map((d) => (
                  <tr key={d.id}>
                    <th>
                      {d.key} · {d.name}
                    </th>
                    <td>
                      {
                        defs.formulas.find((f) => f.key === d.formula_key)
                          ?.label
                      }
                    </td>
                    <td>{d.unit}</td>
                    <td>
                      {d.direction === "higher"
                        ? "높을수록 좋음"
                        : "낮을수록 좋음"}
                    </td>
                    <td>
                      {d.active ? "활성" : "비활성"} · v{d.version}
                    </td>
                    <td>
                      <button onClick={() => edit("definition", d)}>
                        지표 수정
                      </button>
                      <button
                        className="secondary"
                        disabled={!d.active}
                        onClick={() => edit("target", d)}
                        aria-label={`${d.name} 목표 등록`}
                      >
                        목표 등록
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editor?.type === "definition" && (
            <DefinitionForm
              key={editor.key}
              catalog={defs}
              editing={editor.definition}
              done={done}
              refresh={reload}
            />
          )}
          <h2>2. 목표 설정·개정 이력</h2>
          <p className="muted">
            ‘목표 개정’은 같은 지표와 적용 대상에 새 시작일의 목표를 추가합니다.
            개정 완료 행은 과거 기록입니다.
          </p>
          <button
            disabled={!defs.items.some((d) => d.active)}
            onClick={() => edit("target")}
          >
            새 목표
          </button>
          {editor?.type === "target" && (
            <TargetForm
              key={editor.key}
              catalog={defs}
              editing={editor.target}
              done={done}
              refresh={reload}
              synthetic={filters.include_synthetic}
              initialDefinition={
                editor.definition?.id ??
                (Number(filters.definition_id) || undefined)
              }
              initialProject={filters.project_id ?? undefined}
              initialProcess={filters.process_code ?? undefined}
              initialStart={filters.start ?? undefined}
              initialEnd={filters.end ?? undefined}
            />
          )}
        </>
      )}
      <LoadState response={targets} />
      {targets?.data && (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>지표</th>
                  <th>프로젝트 · 공정</th>
                  <th>목표</th>
                  <th>적용 기간</th>
                  <th>담당자</th>
                  <th>개정</th>
                  <th>변경</th>
                </tr>
              </thead>
              <tbody>
                {targets.data.items.map((t) => {
                  const d = defs?.items.find((d) => d.id === t.definition_id);
                  return (
                    <tr key={t.id}>
                      <th>{d?.name ?? t.definition_id}</th>
                      <td>
                        {t.project_id ?? "공통"} · {t.process_code ?? "공통"}
                        {t.is_synthetic ? " · 가상" : ""}
                      </td>
                      <td>
                        {t.target} {d?.unit}
                      </td>
                      <td>
                        {t.valid_from} ~ {t.valid_to ?? "계속"}
                      </td>
                      <td>{t.owner}</td>
                      <td>{t.revision}</td>
                      <td>
                        <button
                          disabled={t.revised || !d?.active}
                          onClick={() => edit("target", undefined, t)}
                        >
                          {t.revised ? "개정 완료" : "목표 개정"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!targets.data.total && (
            <div className="unified-answer-placeholder">
              <h3>조회된 목표가 없습니다</h3>
              <p>
                활성 지표에서 목표를 등록하거나 프로젝트·기간 조건을 조정하세요.
              </p>
            </div>
          )}
          <WorkspacePagination
            {...targets.data}
            onChange={(n) => update("page", String(n))}
          />
        </>
      )}
    </div>
  );
}
