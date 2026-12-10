import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { RefreshCw, Plus, ArrowRight } from "lucide-react";
import { DataChart, WorkspacePagination } from "../../components/workspace";
import {
  Filters,
  Search,
  useFatFilters,
  useMutation,
  sourceLink,
} from "../fat/shared";
import { FatResultEditor, type Result } from "../fat/results";
import { LoadState, localDateTime, useProcessData } from "../process/shared";
import { ReferenceInput } from "../process/reference";
import { ProductionDialog } from "./production-detail";
import type { Quality } from "./types";
import { filterParams } from "../../workspace/api";

type Task = Quality["rows"]["items"][number] & {
  project_name: string;
  project_code: string;
  issue: string;
  action: string;
  history: Result[];
};
type Workbench = Omit<Quality, "rows"> & {
  rows: Omit<Quality["rows"], "items"> & { items: Task[] };
  summary: { total: number; failed: number; passed: number };
  cutoff: string;
};
const rate = (n: number | null | undefined) =>
  n == null
    ? "검사 없음"
    : `${n.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`;

export function QualityWorkbench({
  canCreate = false,
}: {
  canCreate?: boolean;
}) {
  const state = useFatFilters();
  const [params] = useSearchParams();
  const result = params.get("result") || "FAIL";
  const [refresh, setRefresh] = useState(0);
  const response = useProcessData<Workbench>(
    "/analytics/quality/workbench",
    {
      ...state.query,
      item_code: params.get("item_code"),
      result,
    },
    refresh,
  );
  const data = response?.data;
  const [selection, setSelection] = useState<{
    task: Task;
    context: string;
  } | null>(null);
  const [create, setCreate] = useState(false);
  const [project, setProject] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const selected =
    selection?.context === params.toString() ? selection.task : null;
  function saved() {
    setSelection(null);
    setCreate(false);
    setRefresh((n) => n + 1);
    setNotice(
      "시험을 저장했습니다. 선택한 조회 기간을 기준으로 현황을 갱신합니다.",
    );
  }
  return (
    <div className="production-workbench quality-workbench">
      <header className="production-heading">
        <div>
          <p className="production-eyebrow">QUALITY · INSPECTION WORKSPACE</p>
          <h1>품질현황분석</h1>
          <p>불합격 원인을 확인하고, 조치와 재시험 결과까지 기록하세요.</p>
        </div>
        <div className="actions">
          <button
            className="secondary"
            onClick={() => setRefresh((n) => n + 1)}
          >
            <RefreshCw size={16} /> 새로고침
          </button>
          {canCreate && (
            <button
              className="primary"
              onClick={() => {
                setProject(state.query.project_id ?? null);
                setCreate(true);
              }}
            >
              <Plus size={16} /> 시험 기록 등록
            </button>
          )}
        </div>
      </header>
      {notice && (
        <p role="status" className="production-notice">
          {notice}
        </p>
      )}
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRefresh((n) => n + 1)}>
          다시 불러오기
        </button>
      )}
      {data && (
        <>
          <div className="production-report-meta">
            <span>집계 {localDateTime.format(new Date(data.as_of))}</span>
            <span>
              최종 판정 기준일 {data.cutoff} ·{" "}
              {state.query.include_synthetic
                ? "가상 데이터 포함"
                : "실제 데이터만"}
            </span>
          </div>
          <div className="production-summary" aria-label="품질 요약">
            <button
              className="production-summary-card danger"
              onClick={() => state.set("result", "FAIL")}
            >
              <span>최종 불합격</span>
              <strong>{data.summary.failed}건</strong>
              <small>선택 기간에 시작한 시험 중 기준일 최종 FAIL</small>
              <ArrowRight size={17} />
            </button>
            {data.metrics.map((m) => (
              <article className="production-summary-card" key={m.key}>
                <span>{m.label}</span>
                <strong>{rate(m.value)}</strong>
                <small>
                  합격 {m.numerator ?? 0} / 검사 {m.denominator ?? 0}건
                </small>
              </article>
            ))}
            <button
              className="production-summary-card"
              onClick={() => state.set("result", "all")}
            >
              <span>검사 대상</span>
              <strong>{data.summary.total}건</strong>
              <small>재시험은 최초 시험과 묶어 한 건으로 집계</small>
              <ArrowRight size={17} />
            </button>
          </div>
        </>
      )}
      <section className="production-filter-panel" aria-label="품질 조회 범위">
        <h2>검사 조회 기간·조건</h2>
        <p className="production-muted">
          최초 시험일로 조회합니다. 최종 판정과 이력에는 기준일까지의 재시험을
          반영합니다. 이전에 시작한 불합격도 보려면 기간을 넓히세요.
        </p>
        <Filters state={state}>
          <Search state={state} name="item_code" label="시험 항목 코드" />
        </Filters>
      </section>
      {data && (
        <>
          <section className="panel quality-queue">
            <div className="panel-title">
              <div>
                <h2>우선 확인할 검사</h2>
                <p className="production-muted">
                  검사를 선택하면 실패·조치 내용과 재시험 이력을 확인할 수
                  있습니다.
                </p>
              </div>
              <div>
                <Link to={`/fat/failures?${filterParams({
                  project_id: state.query.project_id,
                  start: state.query.start,
                  end: state.query.end,
                  include_synthetic: state.query.include_synthetic,
                  item: params.get("item_code"),
                })}`}>실패 원인 분석</Link>
                <small className="muted"> · 같은 기간의 개별 시험일 기준으로 분석</small>
              </div>
            </div>
            <div className="production-tabs" aria-label="검사 결과 보기">
              {[
                ["FAIL", "최종 불합격"],
                ["PASS", "최종 합격"],
                ["all", "전체 검사"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  aria-pressed={result === key}
                  onClick={() => state.set("result", key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="quality-task-list">
              {data.rows.items.map((task) => (
                <button
                  className="quality-task"
                  key={task.root_id}
                  onClick={() =>
                    setSelection({ task, context: params.toString() })
                  }
                >
                  <span
                    className={`production-status ${task.final_result === "FAIL" ? "overdue" : "complete"}`}
                  >
                    {task.final_result === "FAIL" ? "불합격" : "합격"}
                  </span>
                  <span>
                    <strong>{task.project_name}</strong>
                    <small>
                      {task.project_code} · {task.item_code}
                      {task.is_synthetic ? " · 가상" : ""}
                    </small>
                  </span>
                  <span>
                    <strong>{task.issue || "실패 내용 없음"}</strong>
                    <small>조치: {task.action || "미기록"}</small>
                  </span>
                  <span>
                    <strong>{task.tested_on}</strong>
                    <small>재시험 {task.retests}회 · 이력 보기</small>
                  </span>
                  <ArrowRight size={18} />
                </button>
              ))}
            </div>
            {!data.rows.total && (
              <div className="production-empty">
                <h3>
                  {data.summary.total
                    ? "해당 판정의 검사가 없습니다"
                    : "조회 조건에 해당하는 검사 기록이 없습니다"}
                </h3>
                <p>
                  {data.summary.total
                    ? "다른 판정 탭에서 검사 이력을 확인하세요."
                    : "기간과 프로젝트를 확인하거나 첫 시험 결과를 등록하세요. 검사 기록이 없으면 합격률을 계산하지 않습니다."}
                </p>
              </div>
            )}
            <WorkspacePagination
              {...data.rows}
              onChange={(page) =>
                state.controls.onChange({ ...state.query, page })
              }
            />
          </section>
          <section className="panel">
            <h2>품질 추이와 불합격 분포</h2>
            <p className="production-muted">
              위 판정 탭과 관계없이 선택한 기간·프로젝트·시험 항목 전체를
              집계합니다.
            </p>
            <div className="quality-charts">
              {[
                ["first_pass_rate", "초회 합격률", "%"],
                ["final_pass_rate", "최종 합격률", "%"],
                ["final_failures", "최종 불합격 항목", "건"],
              ].map(([key, title, unit]) => (
                <section key={key}>
                  <h3>{title}</h3>
                  <DataChart
                    points={data.series[key] || []}
                    unit={unit}
                    domainMax={unit === "%" ? 100 : undefined}
                  />
                </section>
              ))}
            </div>
          </section>
        </>
      )}
      {selected && (
        <QualityDetail
          key={selected.id}
          task={selected}
          cutoff={data?.cutoff || ""}
          canCreate={canCreate}
          close={() => setSelection(null)}
          saved={saved}
        />
      )}
      {create && canCreate && (
        <CreateTrial
          project={project}
          setProject={setProject}
          synthetic={state.query.include_synthetic}
          close={() => setCreate(false)}
          saved={saved}
        />
      )}
    </div>
  );
}

function QualityDetail({
  task,
  cutoff,
  canCreate,
  close,
  saved,
}: {
  task: Task;
  cutoff: string;
  canCreate: boolean;
  close: () => void;
  saved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const mutation = useMutation();
  const latest = task.history.at(-1);
  return (
    <ProductionDialog
      title={`${task.project_name} · ${task.item_code}`}
      close={close}
      editing={editing}
    >
      <p className="production-muted">
        {cutoff}까지의 검사 이력 ·{" "}
        {task.is_synthetic ? "가상 데이터 포함" : "실제 데이터"}
      </p>
      {mutation.feedback}
      {editing && latest ? (
        <FatResultEditor
          project={task.project_id}
          prior={latest}
          mutation={mutation}
          close={() => setEditing(false)}
          onSaved={saved}
        />
      ) : (
        <>
          <ol className="quality-timeline">
            {task.history.map((trial) => (
              <li key={trial.id}>
                <div className="panel-title">
                  <strong>
                    {trial.previous_id
                      ? `재시험 ${trial.retest_count}회`
                      : "최초 검사"}{" "}
                    · {trial.tested_on}
                  </strong>
                  <span
                    className={`production-status ${trial.result === "FAIL" ? "overdue" : "complete"}`}
                  >
                    {trial.result}
                  </span>
                </div>
                <p>
                  기준: {trial.standard} · 제품:{" "}
                  {trial.product_code || "미기록"}
                </p>
                <p>실패 내용: {trial.issue || "없음"}</p>
                <p>조치: {trial.action || "미기록"}</p>
                <p>기록자: {trial.recorded_by}</p>
                <Link
                  to={sourceLink(
                    trial.id,
                    trial.project_id,
                    trial.is_synthetic,
                  )}
                >
                  원본 시험 #{trial.id}
                </Link>
              </li>
            ))}
          </ol>
          {canCreate && latest?.result === "FAIL" && latest.is_latest && (
            <button className="primary" onClick={() => setEditing(true)}>
              조치·재시험 결과 입력
            </button>
          )}
          {latest && !latest.is_latest && (
            <p className="production-notice">
              이 검사 이후에 추가 시험이 있습니다. 조회 종료일을 넓히거나 원본
              시험에서 최신 이력을 확인하세요.
            </p>
          )}
        </>
      )}
    </ProductionDialog>
  );
}
function CreateTrial({
  project,
  setProject,
  synthetic,
  close,
  saved,
}: {
  project: number | null;
  setProject: (id: number | null) => void;
  synthetic: boolean;
  close: () => void;
  saved: () => void;
}) {
  const mutation = useMutation();
  return (
    <ProductionDialog
      title="시험 기록 등록"
      close={close}
      editing={mutation.pending}
    >
      {mutation.feedback}
      <ReferenceInput
        path="/fat/references/projects"
        label="프로젝트"
        value={String(project || "")}
        disabled={mutation.pending}
        query={{ include_synthetic: synthetic }}
        onChange={(choice) => setProject(choice ? Number(choice.id) : null)}
      />
      {project ? (
        <FatResultEditor
          key={project}
          project={project}
          prior={null}
          mutation={mutation}
          close={close}
          onSaved={saved}
        />
      ) : (
        <p className="production-empty">검사를 기록할 프로젝트를 선택하세요.</p>
      )}
    </ProductionDialog>
  );
}
