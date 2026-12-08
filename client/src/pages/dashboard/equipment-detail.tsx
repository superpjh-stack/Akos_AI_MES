import { useState } from "react";
import { WorkspacePagination } from "../../components/workspace";
import { EventEditor, states } from "../fat/event-editor";
import { useMutation, stamp } from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import { ReferenceInput } from "../process/reference";
import { ProductionDialog } from "./production-detail";
import {
  ObservationHistory,
  sourceName,
  type Device,
  type Workbench,
} from "./equipment";
import type { Filters } from "../../workspace/types";

export function EquipmentDetail({
  device,
  query,
  refresh,
  writable,
  close,
  saved,
}: {
  device: Device;
  query: Filters & { process_code: string | null };
  refresh: number;
  writable: boolean;
  close: () => void;
  saved: () => void;
}) {
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(false);
  const response = useProcessData<Workbench>(
    "/analytics/equipment/workbench",
    {
      ...query,
      state: null,
      equipment_code: device.equipment_code,
      equipment_page: 1,
      page,
    },
    refresh,
    true,
  );
  const data = response?.data;
  const current = data?.equipment.items[0];
  if (editing)
    return (
      <ObservationDialog
        project={query.project_id ?? current?.project_id ?? null}
        equipment={device.equipment_code}
        synthetic={query.include_synthetic}
        close={() => setEditing(false)}
        saved={saved}
      />
    );
  return (
    <ProductionDialog
      title={`${device.equipment_name} · 설비 상세`}
      close={close}
    >
      <LoadState response={response} />
      {current && (
        <>
          <dl className="production-facts">
            <div>
              <dt>현재 상태</dt>
              <dd>{states[current.current_state]}</dd>
            </div>
            <div>
              <dt>최근 관측</dt>
              <dd>{stamp(current.observed_at)}</dd>
            </div>
            <div>
              <dt>기록 당시 상태</dt>
              <dd>{current.state ? states[current.state] : "기록 없음"}</dd>
            </div>
            <div>
              <dt>출처</dt>
              <dd>
                {current.observed_at ? sourceName(current.source) : "기록 없음"}
              </dd>
            </div>
          </dl>
          <p>
            {current.project_name ||
              "관측할 프로젝트를 선택해 상태를 기록하세요."}
          </p>
          {current.stale && (
            <p className="production-notice">
              마지막 관측 후 {data!.stale_minutes}분이 지나 현재 상태를 확인해야
              합니다.
            </p>
          )}
        </>
      )}
      {data && !current && (
        <p>
          현재 조회 범위에서 설비를 찾을 수 없습니다. 상세를 닫고 목록을 다시
          확인하세요.
        </p>
      )}
      {writable && current && (
        <button className="primary" onClick={() => setEditing(true)}>
          이 설비 상태 기록
        </button>
      )}
      <h3>선택 기간의 관측 이력</h3>
      <p className="production-muted">
        {query.start || "처음"} ~ {query.end || "현재"} · 현재 상태는 이 기간과
        별도로 집계합니다.
      </p>
      {data && (
        <>
          <ObservationHistory data={data} />
          <WorkspacePagination {...data.rows} onChange={setPage} />
        </>
      )}
    </ProductionDialog>
  );
}
export function ObservationDialog({
  project: initialProject,
  equipment,
  synthetic,
  close,
  saved,
}: {
  project: number | null;
  equipment: string;
  synthetic: boolean;
  close: () => void;
  saved: () => void;
}) {
  const [project, setProject] = useState(initialProject);
  const mutation = useMutation();
  return (
    <ProductionDialog
      title={equipment ? `${equipment} · 상태 기록` : "설비 상태 기록"}
      close={close}
      editing={mutation.pending}
    >
      <p className="production-muted">
        현장에서 확인한 상태와 관측 시각을 기록하세요.
      </p>
      {mutation.feedback}
      <ReferenceInput
        label="프로젝트"
        path="/equipment/references/projects"
        value={String(project || "")}
        disabled={mutation.pending}
        query={{ include_synthetic: synthetic }}
        onChange={(choice) => setProject(choice ? Number(choice.id) : null)}
      />
      {project ? (
        <EventEditor
          key={project}
          observation
          project={project}
          synthetic={synthetic}
          mutation={mutation}
          initialEquipment={equipment}
          initiallyOpen
          onSaved={saved}
          onClose={close}
        />
      ) : (
        <p className="production-empty">관측을 기록할 프로젝트를 선택하세요.</p>
      )}
    </ProductionDialog>
  );
}
