import { useEffect, useRef, useState } from "react";
import { request, uploadBatchItem, type Row } from "../api";
import { Panel, Table, ErrorBox, Modal, useData } from "../components/common";

const labels: Row = {
  pending: "업로드 대기",
  queued: "추출 대기",
  running: "추출 중",
  ready: "추출 완료",
  failed: "처리 실패",
};
export async function fingerprint(file: File) {
  // Sequential, bounded per file; do not read a complete batch into memory.
  if (!file.size || file.size > 20 * 1024 * 1024)
    throw new Error(`${file.name}: 0바이트 초과, 20MB 이하 파일만 선택하세요.`);
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return {
    filename: file.name,
    byte_size: file.size,
    sha256: Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join(""),
  };
}

export function IngestionPanel({
  projectId,
  user,
  categories,
  onVersion,
  onChanged,
  onPoll,
}: {
  projectId: string;
  user: Row;
  categories: string[];
  onVersion: (id: number) => void;
  onChanged: () => void;
  onPoll?: () => void;
}) {
  const [offset, setOffset] = useState(0);
  const { data, error, reload } = useData(
    `/library/projects/${projectId}/batches?offset=${offset}&limit=10`,
  );
  const [selected, setSelected] = useState<number | null>(null),
    [create, setCreate] = useState(false);
  const editable = [
    "admin",
    "manager",
    "estimator",
    "buyer",
    "quality",
  ].includes(user.role);
  useEffect(() => {
    const timer = setInterval(() => {
      reload();
      onPoll?.();
    }, 5000);
    return () => clearInterval(timer);
  }, [offset, projectId, onPoll]);
  return (
    <Panel title="일괄 수집 작업">
      <div className="padded">
        <p className="muted">
          목록 등록 → 원본 수신 → 추출 → 검수·승인 → 검색 가능 상태를 나누어
          추적합니다.
        </p>
        {data?.runtime && (
          <p className="muted">
            저장소: {data.runtime.storage === "local" ? "로컬" : "S3"} · 처리
            방식:{" "}
            {data.runtime.worker_mode === "independent"
              ? "독립 워커"
              : "내장 워커"}{" "}
            · 응답 중인 워커 {data.runtime.active_workers}개
          </p>
        )}
        {data?.runtime?.active_workers === 0 && (
          <div className="notice">
            응답 중인 문서 워커가 없습니다. 업로드는 보관되며 워커 실행 후
            추출됩니다.
          </div>
        )}
        <div className="actions">
          {editable && (
            <button className="primary" onClick={() => setCreate(true)}>
              일괄 수집 시작
            </button>
          )}
          <button className="secondary" onClick={reload}>
            수집 상태 갱신
          </button>
        </div>
      </div>
      <ErrorBox message={error} />
      <Table
        rows={data?.batches || []}
        empty="등록된 수집 작업이 없습니다."
        columns={[
          [
            "name",
            "수집 작업",
            (r) => (
              <button
                className="document-link"
                onClick={() => setSelected(r.id)}
              >
                {r.name}
              </button>
            ),
          ],
          [
            "received",
            "원본 수신",
            (r) => `${r.summary.received} / ${r.summary.total}`,
          ],
          ["duplicates", "중복", (r) => r.summary.duplicates],
          ["ready", "추출 완료", (r) => r.summary.ready],
          ["failed", "처리 실패", (r) => r.summary.failed],
          ["approved", "승인", (r) => r.summary.approved],
          ["searchable", "검색 가능", (r) => r.summary.searchable],
        ]}
      />
      {!!data?.total && (
        <div className="actions padded">
          <button
            className="secondary"
            disabled={!offset}
            onClick={() => setOffset(Math.max(0, offset - 10))}
          >
            이전 작업
          </button>
          <span>
            {offset + 1}–{Math.min(offset + 10, data.total)} / {data.total}
          </span>
          <button
            className="secondary"
            disabled={offset + 10 >= data.total}
            onClick={() => setOffset(offset + 10)}
          >
            다음 작업
          </button>
        </div>
      )}
      {(create || selected !== null) && (
        <BatchDialog
          projectId={projectId}
          batchId={selected}
          categories={categories}
          editable={editable}
          onVersion={(id) => {
            setCreate(false);
            setSelected(null);
            onVersion(id);
          }}
          onClose={() => {
            setCreate(false);
            setSelected(null);
            reload();
            onChanged();
          }}
          onChanged={() => {
            reload();
            onChanged();
          }}
        />
      )}
    </Panel>
  );
}

export function BatchDialog({
  projectId,
  batchId,
  categories,
  editable,
  onClose,
  onChanged,
  onVersion,
}: {
  projectId: string;
  batchId: number | null;
  categories: string[];
  editable: boolean;
  onClose: () => void;
  onChanged: () => void;
  onVersion: (id: number) => void;
}) {
  const [batch, setBatch] = useState<Row | null>(null),
    [files, setFiles] = useState<File[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [progress, setProgress] = useState(""),
    [name, setName] = useState("프로젝트 자료 수집"),
    [category, setCategory] = useState("기타");
  const key = useRef(crypto.randomUUID()),
    stop = useRef(false);
  const id = batch?.id || batchId;
  async function refresh() {
    if (id) setBatch(await request(`/library/batches/${id}`));
  }
  useEffect(() => {
    if (!id || busy) return;
    let active = true;
    const load = () =>
      request(`/library/batches/${id}`)
        .then((d) => {
          if (active) setBatch(d);
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    void load();
    const timer = setInterval(load, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id, busy]);
  async function submit() {
    if (!files.length || files.length > 1000) {
      setError("1~1,000개 파일을 선택하세요.");
      return;
    }
    setBusy(true);
    setError("");
    stop.current = false;
    let current = batch;
    try {
      const manifest = [];
      for (let i = 0; i < files.length; i++) {
        if (stop.current) break;
        setProgress(`원본 확인 ${i + 1} / ${files.length}`);
        manifest.push(await fingerprint(files[i]));
      }
      if (stop.current) return;
      if (!current) {
        current = await request(
          `/library/projects/${projectId}/batches`,
          "POST",
          { name, category, request_key: key.current, files: manifest },
        );
        setBatch(current);
      }
      const pending = (current!.items as Row[]).filter(
        (item) => !item.version_id,
      );
      let uploaded = 0;
      for (const item of pending) {
        if (stop.current) break;
        const index = manifest.findIndex(
          (f) =>
            f.filename === item.filename &&
            f.byte_size === item.byte_size &&
            f.sha256 === item.sha256,
        );
        if (index < 0) continue;
        setProgress(`원본 전송 ${uploaded + 1} · ${item.filename}`);
        await uploadBatchItem(current!.id, item.id, files[index]);
        uploaded++;
      }
      setBatch(await request(`/library/batches/${current!.id}`));
      setProgress(
        stop.current
          ? "전송을 중지했습니다. 저장된 파일은 유지됩니다."
          : `이번 전송 ${uploaded}개 완료. 미수신 항목은 동일 파일을 다시 선택해 이어서 올릴 수 있습니다.`,
      );
      onChanged();
    } catch (e) {
      setError((e as Error).message);
      setProgress(
        "저장된 항목은 유지됩니다. 동일 파일을 선택하고 이어서 올려주세요.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={batch ? `수집 작업 · ${batch.name}` : "일괄 수집 등록"}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="padded batch-dialog">
        <div className="notice">
          로컬 검증 단계: 작업당 최대 1,000개·파일당 20MB. 추출 결과는 검수·승인
          전 검색에 게시되지 않습니다. 새 개정은 기존 자료실의 ‘새 개정’을
          사용하세요.
        </div>
        {batch && (
          <div className="project-summary">
            <div>
              <span>원본 수신</span>
              <strong>
                {batch.summary.received} / {batch.summary.total}
              </strong>
            </div>
            <div>
              <span>추출 완료</span>
              <strong>{batch.summary.ready}</strong>
            </div>
            <div>
              <span>처리 실패</span>
              <strong>{batch.summary.failed}</strong>
            </div>
            <div>
              <span>검색 가능</span>
              <strong>{batch.summary.searchable}</strong>
            </div>
          </div>
        )}
        {editable &&
          (!batch || batch.summary.received < batch.summary.total) && (
            <>
              {!id && (
                <div className="form-grid">
                  <label className="field">
                    <span>수집 작업명</span>
                    <input
                      value={name}
                      maxLength={200}
                      disabled={busy}
                      onChange={(e) => {
                        setName(e.target.value);
                        key.current = crypto.randomUUID();
                      }}
                    />
                  </label>
                  <label className="field">
                    <span>자료 분류</span>
                    <select
                      value={category}
                      disabled={busy}
                      onChange={(e) => {
                        setCategory(e.target.value);
                        key.current = crypto.randomUUID();
                      }}
                    >
                      {categories.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              <label className="field">
                <span>수집할 파일 (최대 1,000개)</span>
                <input
                  type="file"
                  multiple
                  disabled={busy || (!!batchId && !batch)}
                  accept=".pdf,.xlsx,.xls,.docx,.txt,.csv,.png,.jpg,.jpeg,.dwg,.dxf,.step,.stp"
                  onChange={(e) => {
                    setFiles(Array.from(e.target.files || []));
                    if (!id) key.current = crypto.randomUUID();
                  }}
                />
              </label>
              <div className="actions">
                <button
                  className="primary"
                  disabled={
                    busy ||
                    !files.length ||
                    !name.trim() ||
                    (!!batchId && !batch)
                  }
                  onClick={submit}
                >
                  {busy
                    ? "수집 중…"
                    : batch
                      ? "미수신 파일 이어 올리기"
                      : "목록 등록 및 수집"}
                </button>
                {busy && (
                  <button
                    className="secondary"
                    onClick={() => {
                      stop.current = true;
                      setProgress("현재 파일 처리 후 중지합니다.");
                    }}
                  >
                    전송 중지
                  </button>
                )}
              </div>
            </>
          )}
        {progress && <p role="status">{progress}</p>}
        <ErrorBox message={error} />
        {batch && (
          <Table
            rows={batch.items}
            columns={[
              ["filename", "파일"],
              ["status", "처리", (r) => labels[r.status]],
              [
                "duplicate",
                "중복",
                (r) => (r.duplicate ? "기존 원본 연결" : "—"),
              ],
              ["error", "확인 사항"],
              [
                "action",
                "검수·재처리",
                (r) =>
                  r.version_id && (
                    <button
                      className="subtle"
                      disabled={busy}
                      onClick={() => onVersion(r.version_id)}
                    >
                      자료 열기
                    </button>
                  ),
              ],
            ]}
          />
        )}
        {batch && !busy && (
          <button
            className="secondary"
            onClick={() => refresh().catch((e) => setError(e.message))}
          >
            작업 상태 갱신
          </button>
        )}
      </div>
    </Modal>
  );
}
