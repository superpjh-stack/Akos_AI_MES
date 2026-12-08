import { useState, type FormEvent } from "react";
import { workspaceRequest } from "../../workspace/api";
import { ReferenceInput } from "../process/reference";
import { toLocalInput } from "../process/shared";
import { Field, type Mutation } from "./shared";

export const states = {
  running: "가동",
  idle: "대기",
  stopped: "정지",
  unknown: "미확인",
};
export const severity = { info: "정보", warning: "경고", critical: "심각" };
type EditorProps = {
  observation: boolean;
  project: number;
  synthetic: boolean;
  mutation: Mutation;
  initialEquipment?: string;
  initiallyOpen?: boolean;
  onSaved?: () => void;
  onClose?: () => void;
};
export const eventPath = (observation: boolean) =>
  observation ? "/equipment/observations" : "/fat/alarms";

export function EventEditor({
  observation,
  project,
  synthetic,
  mutation,
  initialEquipment = "",
  initiallyOpen = false,
  onSaved,
  onClose,
}: EditorProps) {
  const [equipment, setEquipment] = useState(initialEquipment),
    [open, setOpen] = useState(initiallyOpen);
  const label = observation ? "관측 기록" : "알람 기록";
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const read = (key: string) => String(data.get(key) ?? "");
    const common = {
      project_id: project,
      equipment_code: equipment,
      source: "manual",
    };
    const body = observation
      ? {
          ...common,
          process_code: read("process_code") || null,
          work_hours:
            read("work_hours") === "" ? null : Number(read("work_hours")),
          state: read("state"),
          observed_at: read("time") + "+09:00",
        }
      : {
          ...common,
          code: read("code"),
          event_key: read("event_key"),
          severity: read("severity"),
          message: read("message"),
          occurred_at: read("time") + "+09:00",
          cleared_at: read("clear") ? read("clear") + "+09:00" : null,
        };
    void mutation.save(async () => {
      await workspaceRequest(eventPath(observation), {}, "POST", body);
      setOpen(false);
      setEquipment(initialEquipment);
      onSaved?.();
    });
  }
  if (!open)
    return (
      <button
        className="primary"
        disabled={!project}
        onClick={() => setOpen(true)}
      >
        {label} 등록
      </button>
    );
  return (
    <form className="panel" onSubmit={save}>
      <h2>
        {label} 등록 · 프로젝트 #{project}
      </h2>
      <ReferenceInput
        path={`/${observation ? "equipment" : "fat"}/references/equipment`}
        label="대상 설비"
        value={equipment}
        disabled={mutation.pending}
        query={{ project_id: String(project), include_synthetic: synthetic }}
        onChange={(r) => setEquipment(String(r?.id ?? ""))}
      />
      <Field
        label={observation ? "관측 시각 (서울)" : "발생 시각 (서울)"}
        name="time"
        type="datetime-local"
        step="1"
        defaultValue={toLocalInput(new Date().toISOString()).slice(0, 19)}
        required
      />
      {observation ? (
        <>
          <label className="field">
            관측 상태
            <select name="state">
              {Object.entries(states).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <Field label="공정 코드" name="process_code" maxLength={80} />
          <Field
            label="관측 작업시간 (h)"
            name="work_hours"
            type="number"
            min="0"
            step="any"
          />
        </>
      ) : (
        <>
          <Field label="알람 코드" name="code" required maxLength={80} />
          <Field label="이벤트 키" name="event_key" required maxLength={200} />
          <label className="field">
            심각도
            <select name="severity">
              {Object.entries(severity).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <Field
            label="해제 시각 (서울)"
            type="datetime-local"
            step="1"
            name="clear"
          />
          <Field label="메시지" name="message" maxLength={4000} />
        </>
      )}
      <button className="primary" disabled={mutation.pending}>
        저장
      </button>
      <button
        className="secondary"
        type="button"
        disabled={mutation.pending}
        onClick={() => {
          setOpen(false);
          onClose?.();
        }}
      >
        닫기
      </button>
    </form>
  );
}

export function Upload({
  project,
  mutation,
}: {
  project: number;
  mutation: Mutation;
}) {
  const [file, setFile] = useState<File | null>(null);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) return;
    const form = e.currentTarget,
      body = new FormData();
    body.set("file", file);
    body.set("project_id", String(project));
    void mutation.save(async () => {
      await workspaceRequest("/fat/alarms/import", {}, "POST", body);
      form.reset();
      setFile(null);
    }, "CSV를 적재했습니다.");
  }
  return (
    <details className="panel">
      <summary>알람 CSV 적재</summary>
      <p>
        UTF-8 CSV · 최대 5MB 및 10,000행. 발생·해제 시각에는 시간대를
        포함하세요.
      </p>
      <p>
        필수 열 <code>equipment_code,code,severity,event_key,occurred_at</code>
      </p>
      <p>
        선택 열 <code>cleared_at,message</code> · 심각도{" "}
        <code>info, warning, critical</code>
      </p>
      <form onSubmit={submit}>
        <Field
          label="알람 CSV"
          type="file"
          name="file"
          accept=".csv,text/csv"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <button
          className="primary"
          disabled={!file || !project || mutation.pending}
        >
          선택 프로젝트에 적재
        </button>
      </form>
    </details>
  );
}
