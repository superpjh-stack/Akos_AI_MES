import { Link } from "react-router-dom";
import { filterParams } from "../../workspace/api";
import { ProductionDialog } from "../dashboard/production-detail";
import { stamp } from "./shared";
import { severity } from "./event-editor";
export type Alarm = {
  id: number;
  project_id: number;
  equipment_code: string;
  recorded_by: string;
  is_synthetic: boolean;
  occurred_at: string;
  cleared_at: string | null;
  code: string;
  event_key: string;
  message: string;
  severity: keyof typeof severity;
  source: "manual" | "csv";
  duration_seconds: number | null;
};
export function AlarmDetail({
  row,
  synthetic,
  close,
}: {
  row: Alarm;
  synthetic: boolean;
  close: () => void;
}) {
  const scope = {
    project_id: row.project_id,
    include_synthetic: synthetic || row.is_synthetic,
  };
  return (
    <ProductionDialog title={`${row.code} · 알람 상세`} close={close}>
      <div className="alarm-detail-title">
        <span className={`alarm-severity ${row.severity}`}>
          {severity[row.severity]}
        </span>
        <h3>{row.equipment_code}</h3>
        <p>
          프로젝트 #{row.project_id} · 알람 #{row.id}
          {row.is_synthetic ? " · 가상" : ""}
        </p>
      </div>
      <section className="alarm-message">
        <h3>알람 메시지</h3>
        <p>{row.message || "메시지 없음"}</p>
      </section>
      <dl className="alarm-detail-facts">
        <dt>발생 시각 (서울)</dt>
        <dd>{stamp(row.occurred_at)}</dd>
        <dt>해제 시각 (서울)</dt>
        <dd>{row.cleared_at ? stamp(row.cleared_at) : "해제 기록 없음"}</dd>
        <dt>기록된 지속시간</dt>
        <dd>
          {row.duration_seconds == null
            ? "미확정"
            : `${row.duration_seconds}초`}
        </dd>
        <dt>이벤트 키</dt>
        <dd>{row.event_key}</dd>
        <dt>출처</dt>
        <dd>{row.source === "csv" ? "CSV 적재" : "수동 기록"}</dd>
        <dt>등록자</dt>
        <dd>{row.recorded_by || "미기록"}</dd>
      </dl>
      {!row.cleared_at && (
        <p className="substitute-warning">
          해제 기록이 없어 지속시간을 확정할 수 없습니다. 현재 설비에서 알람이
          계속 발생 중이라는 의미는 아닙니다.
        </p>
      )}
      <section className="alarm-next">
        <h3>연관 기록 확인</h3>
        <p>
          같은 프로젝트의 설비 관측과 시험 결과를 비교하세요. 이 링크는 관련
          기록 조회이며 원인 관계를 확정하지 않습니다.
        </p>
        <div className="actions">
          <Link
            to={`/process/monitoring?${filterParams({ ...scope, equipment_code: row.equipment_code })}`}
          >
            설비 관측 확인
          </Link>
          <Link
            to={`/fat/results?${filterParams({ ...scope, latest_only: true })}`}
          >
            프로젝트 최신 시험
          </Link>
        </div>
      </section>
    </ProductionDialog>
  );
}
