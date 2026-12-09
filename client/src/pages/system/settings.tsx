import { useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox, Head, Panel } from "../../components/common";
import { workspaceRequest } from "../../workspace/api";
import { LoadState, useProcessData } from "../process/shared";
import { stamp } from "./shared";

type Values = {
  equipment_stale_minutes: number;
  default_page_size: number;
  notification_retention_days: number;
};
type Settings = {
  values: Values;
  version: number;
  updated_by: string | null;
  updated_at: string | null;
};
type Connection = {
  service: string;
  status: string;
  last_seen: string | null;
  description: string;
};
const fields: {
  key: keyof Values;
  label: string;
  unit: string;
  min: number;
  max: number;
  description: string;
  impact: string;
}[] = [
  {
    key: "equipment_stale_minutes",
    label: "설비 미확인 기준 (분)",
    unit: "분",
    min: 1,
    max: 1440,
    description:
      "설비의 마지막 관측 이후 이 시간을 넘기면 최근 데이터가 없는 설비로 분류합니다.",
    impact:
      "설비 상태 판단과 설비 미확인 알림 조건에 적용됩니다. 짧게 설정할수록 더 빨리 미확인으로 표시합니다.",
  },
  {
    key: "default_page_size",
    label: "목록 기본 표시 건수",
    unit: "건",
    min: 10,
    max: 100,
    description: "업무 목록에서 한 페이지에 기본으로 보여줄 데이터 수입니다.",
    impact:
      "별도 표시 건수를 지정하지 않은 화면에 적용합니다. 주소에 지정된 페이지 크기가 있으면 그 값이 우선합니다.",
  },
  {
    key: "notification_retention_days",
    label: "화면 알림 이력 보관 (일)",
    unit: "일",
    min: 1,
    max: 365,
    description: "알림 및 추천 화면에서 조회할 최근 이력의 기간입니다.",
    impact:
      "기간을 줄이면 오래된 알림이 조회 범위에서 제외됩니다. 저장된 원본 기록을 삭제하는 설정은 아닙니다.",
  },
];
const defaults: Values = {
  equipment_stale_minutes: 5,
  default_page_size: 25,
  notification_retention_days: 90,
};
const serviceInfo: Record<
  string,
  { title: string; help: string; href: string; link: string }
> = {
  database: {
    title: "업무 데이터 저장소",
    help: "프로젝트·견적·발주 데이터를 저장하는 데이터베이스의 응답을 확인합니다.",
    href: "/data/search",
    link: "업무 데이터 조회",
  },
  document_worker: {
    title: "문서 처리 서비스",
    help: "업로드한 자료의 추출 작업을 처리합니다. 최근 신호가 없으면 문서 처리 대기 현황을 확인하세요.",
    href: "/data/integration",
    link: "문서 처리 현황",
  },
  document_ingestion: {
    title: "문서 저장·수집 설정",
    help: "저장소 설정 여부를 보여줍니다. 설정됨은 파일 수집이나 연결 성공을 보장하지 않습니다.",
    href: "/data/integration",
    link: "자료 등록 관리",
  },
};
const statusLabels: Record<string, string> = {
  connected: "응답 확인",
  active: "최근 작동 확인",
  no_heartbeat: "최근 신호 없음",
  configured: "설정 확인",
  unconfigured: "설정 확인 필요",
};

function SettingsEditor({
  data,
  saved,
  reload,
}: {
  data: Settings;
  saved: (result: Settings) => void;
  reload: () => void;
}) {
  const [draft, setDraft] = useState<Values>({ ...data.values });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = fields.filter((f) => draft[f.key] !== data.values[f.key]);
  const valid =
    fields.every(
      (f) =>
        Number.isInteger(draft[f.key]) &&
        draft[f.key] >= f.min &&
        draft[f.key] <= f.max,
    ) && [10, 25, 50, 100].includes(draft.default_page_size);
  const show = (n: number) => (Number.isFinite(n) ? String(n) : "미입력");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !changed.length || !valid) return;
        setBusy(true);
        setError("");
        try {
          const result = await workspaceRequest<Settings>(
            "/system/settings",
            {},
            "PUT",
            { version: data.version, values: draft },
          );
          saved(result);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="settings-edit-header">
        <span>모든 사용자에게 적용되는 공통 기준</span>
        <button
          type="button"
          className="subtle"
          disabled={busy}
          onClick={() => {
            setDraft({ ...defaults });
            setError("");
          }}
        >
          기본값 불러오기
        </button>
      </div>
      <fieldset className="settings-fields" disabled={busy}>
        {fields.map((field, index) => (
          <section className="settings-field-card" key={field.key}>
            <div className="settings-field-copy">
              <span className="settings-number">0{index + 1}</span>
              <h3>
                {field.key === "notification_retention_days"
                  ? "알림 이력 조회 기간"
                  : field.label}
              </h3>
              <p>{field.description}</p>
              <small>{field.impact}</small>
            </div>
            <div className="settings-field-input">
              <label className="field">
                {field.label}
                {field.key === "default_page_size" ? (
                  <select
                    name={field.key}
                    value={draft[field.key]}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        [field.key]: Number(e.target.value),
                      })
                    }
                  >
                    {[10, 25, 50, 100].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="number"
                    name={field.key}
                    value={
                      Number.isNaN(draft[field.key]) ? "" : draft[field.key]
                    }
                    min={field.min}
                    max={field.max}
                    step={1}
                    required
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        [field.key]: e.target.valueAsNumber,
                      })
                    }
                  />
                )}
              </label>
              <small>
                현재 {data.values[field.key]}
                {field.unit} · 기본 {defaults[field.key]}
                {field.unit}
                {field.key !== "default_page_size"
                  ? ` · 허용 ${field.min}~${field.max}`
                  : ""}
              </small>
            </div>
          </section>
        ))}
      </fieldset>
      <section className="settings-changes" aria-label="저장할 변경 내용">
        <h3>
          {changed.length
            ? `저장할 변경 ${changed.length}개`
            : "현재 설정과 같습니다"}
        </h3>
        {changed.length ? (
          <ul>
            {changed.map((f) => (
              <li key={f.key}>
                <span>{f.label}</span>
                <strong>
                  {data.values[f.key]}
                  {f.unit} → {show(draft[f.key])}
                  {f.unit}
                </strong>
              </li>
            ))}
          </ul>
        ) : (
          <p>값을 바꾸면 적용 전후 내용을 여기에서 확인할 수 있습니다.</p>
        )}
        <p>
          기본값 불러오기와 입력 취소는 저장 전까지 운영 설정에 반영되지
          않습니다.
        </p>
      </section>
      <ErrorBox message={error} />
      {error && (
        <button
          className="subtle"
          type="button"
          disabled={busy}
          onClick={reload}
        >
          입력 취소하고 최신 설정 조회
        </button>
      )}
      <div className="settings-save-bar">
        <span>
          {changed.length
            ? "아직 저장하지 않은 변경이 있습니다."
            : "저장된 설정을 보고 있습니다."}
        </span>
        <button
          type="button"
          className="secondary"
          disabled={busy || !changed.length}
          onClick={() => {
            setDraft({ ...data.values });
            setError("");
          }}
        >
          입력 취소
        </button>
        <button
          className="primary"
          type="submit"
          disabled={busy || !changed.length || !valid}
        >
          {busy ? "저장 중…" : "저장"}
        </button>
      </div>
    </form>
  );
}

export function SystemSettings({
  onPageSizeChange,
}: {
  onPageSizeChange: (size: number) => void;
}) {
  const [refresh, setRefresh] = useState(0);
  const [connectionRefresh, setConnectionRefresh] = useState(0);
  const [saved, setSaved] = useState(false);
  const [savedData, setSavedData] = useState<Settings>();
  const response = useProcessData<Settings>("/system/settings", {}, refresh);
  const connections = useProcessData<Connection[]>(
    "/system/connections",
    {},
    connectionRefresh,
  );
  const data = savedData ?? response?.data;
  return (
    <>
      <Head
        title="시스템 설정"
        sub="서비스 상태를 확인하고, 현장 운영에 맞게 공통 기준을 조정하세요."
      >
        <Link
          className="secondary"
          to="/system/logs?kind=security&action=system.settings_changed"
        >
          설정 변경 이력
        </Link>
      </Head>
      <Panel title="내부 서비스 상태">
        <div className="settings-service-toolbar">
          <p>직접 확인한 응답·최근 신호·설정 상태를 구분해 표시합니다.</p>
          <button
            className="secondary"
            onClick={() => setConnectionRefresh((n) => n + 1)}
          >
            상태 새로고침
          </button>
        </div>
        <LoadState response={connections} />
        {connections?.data && (
          <div className="settings-services">
            {connections.data.map((service) => {
              const info = serviceInfo[service.service];
              return (
                <article key={service.service}>
                  <span
                    className={`settings-service-status ${["connected", "active"].includes(service.status) ? "ok" : ["no_heartbeat", "unconfigured"].includes(service.status) ? "attention" : "configured"}`}
                  >
                    {statusLabels[service.status] ?? service.status}
                  </span>
                  <h3>{info?.title ?? service.service}</h3>
                  <p>{info?.help ?? service.description}</p>
                  <small>
                    {service.service === "document_ingestion"
                      ? "마지막 수집 기록"
                      : service.service === "database"
                        ? "응답 확인 시각"
                        : "마지막 신호"}{" "}
                    · {stamp(service.last_seen)}
                  </small>
                  {info && <Link to={info.href}>{info.link} →</Link>}
                  <details>
                    <summary>기술 정보</summary>
                    <p>{service.description}</p>
                  </details>
                </article>
              );
            })}
          </div>
        )}
      </Panel>
      <Panel title="운영 기준">
        <LoadState response={response} />
        {saved && (
          <p role="status" className="notice">
            설정을 저장했습니다.
          </p>
        )}
        {data && (
          <>
            <div className="settings-meta">
              <span>최종 변경 · {stamp(data.updated_at)}</span>
              <span>
                {data.updated_by ?? "기본 설정"} · 버전 {data.version}
              </span>
            </div>
            <SettingsEditor
              key={`${data.version}-${refresh}`}
              data={data}
              reload={() => {
                setSavedData(undefined);
                setSaved(false);
                setRefresh((n) => n + 1);
              }}
              saved={(result) => {
                setSavedData(result);
                setSaved(true);
                onPageSizeChange(result.values.default_page_size);
              }}
            />
          </>
        )}
      </Panel>
    </>
  );
}
