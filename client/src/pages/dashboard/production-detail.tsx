import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ProcessEditor } from "../process/editor";
import { localDateTime } from "../process/shared";
import {
  quantity,
  statusNames,
  type Activity,
  type Task,
} from "./production-types";

export function ProductionDialog({
  title,
  children,
  close,
  editing = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  editing?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="production-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!editing) close();
      }}
    >
      <div className="panel-title">
        <h2>{title}</h2>
        {!editing && (
          <button
            className="secondary"
            onClick={close}
            aria-label="작업 상세 닫기"
          >
            닫기
          </button>
        )}
      </div>
      {children}
    </dialog>
  );
}
export function ActivityList({
  rows,
  synthetic,
}: {
  rows: Activity[];
  synthetic: boolean;
}) {
  return (
    <div className="production-activity">
      {rows.map((r) => (
        <article key={r.id}>
          <div>
            <strong>{r.project_name}</strong>
            <small>
              {r.process_code} · {localDateTime.format(new Date(r.ended_at))}
              {r.is_synthetic ? " · 가상" : ""}
            </small>
          </div>
          <div>
            <strong>{quantity(r.quantity, r.unit)}</strong>
            <small>
              {quantity(r.hours, "h")} · LOT {r.lot || "미입력"}
            </small>
          </div>
          <Link
            to={`/process/results?${new URLSearchParams({ project_id: String(r.project_id), record_id: String(r.id), tab: "results", include_synthetic: String(synthetic) })}`}
          >
            실적 확인
          </Link>
        </article>
      ))}
    </div>
  );
}
export function TaskDetail({
  task,
  rows,
  total,
  synthetic,
  cutoff,
  canCreate,
  editing,
  setEditing,
  saved,
  close,
}: {
  task: Task;
  rows: Activity[];
  total: number;
  synthetic: boolean;
  cutoff: string;
  canCreate: boolean;
  editing: boolean;
  setEditing: (x: boolean) => void;
  saved: () => void;
  close: () => void;
}) {
  const context = new URLSearchParams({
    project_id: String(task.project_id),
    include_synthetic: String(synthetic),
  });
  return (
    <ProductionDialog
      title={`${editing ? "실적 입력 · " : ""}${task.project_name} · ${task.process_code}`}
      close={close}
      editing={editing}
    >
      <p className="production-muted">
        {task.project_code} · 계획 #{task.id}
        {task.is_synthetic ? " · 가상 데이터 포함" : ""}
      </p>
      <div className="production-detail-summary">
        <span className={`production-status ${task.status}`}>
          {statusNames[task.status]}
          {task.status === "overdue" ? ` · ${task.late_days}일` : ""}
        </span>
        <strong>남은 수량 {quantity(task.remaining, task.unit)}</strong>
        <p>
          승인 계획 {quantity(task.planned_quantity, task.unit)} 중{" "}
          {quantity(task.completed, task.unit)} 완료 · {cutoff} 기준
        </p>
      </div>
      <dl className="production-facts">
        <div>
          <dt>예정일</dt>
          <dd>{task.due_on}</dd>
        </div>
        <div>
          <dt>담당자</dt>
          <dd>{task.operator || "미지정"}</dd>
        </div>
        <div>
          <dt>설비</dt>
          <dd>{task.equipment_code || "미지정"}</dd>
        </div>
        <div>
          <dt>계획 공수</dt>
          <dd>{quantity(task.planned_hours, "h")}</dd>
        </div>
      </dl>
      {editing ? (
        <ProcessEditor
          embedded
          kind="results"
          row={null}
          projectId={task.project_id}
          synthetic={synthetic}
          initialValues={{
            plan_id: String(task.id),
            process_code: task.process_code,
            unit: task.unit,
            operator: task.operator || "",
            equipment_code: task.equipment_code || "",
            part_code: task.part_code || "",
          }}
          dismiss={() => setEditing(false)}
          saved={saved}
        />
      ) : (
        <div className="actions">
          {canCreate && (
            <button className="primary" onClick={() => setEditing(true)}>
              이 계획에 실적 입력
            </button>
          )}
          <Link
            to={`/process/results?${context}&tab=plans&record_id=${task.id}`}
          >
            계획 원본 확인
          </Link>
          <Link to={`/projects/${task.project_id}`}>프로젝트 확인</Link>
        </div>
      )}
      <section className="production-related">
        <h3>
          연결된 완료 실적 <small>{total}건</small>
        </h3>
        <p className="production-muted">
          기준일까지 완료한 실적입니다. 조회 시작일 이전 실적도 포함합니다.
        </p>
        {rows.length ? (
          <ActivityList rows={rows} synthetic={synthetic} />
        ) : (
          <p>이 계획에 연결된 완료 실적이 없습니다.</p>
        )}
        {total > rows.length && (
          <Link
            to={`/process/results?${context}&tab=results&plan_id=${task.id}`}
          >
            연결 실적 전체 보기 ({total}건)
          </Link>
        )}
      </section>
    </ProductionDialog>
  );
}
