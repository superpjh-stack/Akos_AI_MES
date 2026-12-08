import { useRef, useState } from "react";
import { uploadDocument, type Row } from "../../api";
import { Modal, ErrorBox } from "../../components/common";

const extensions =
  ".pdf,.xlsx,.xls,.docx,.txt,.csv,.png,.jpg,.jpeg,.dwg,.dxf,.step,.stp";
type Entry = {
  id: number;
  file: File;
  title: string;
  category: string;
  reason: string;
  status: "pending" | "uploading" | "done" | "duplicate" | "failed";
  error: string;
};
export function suggestCategory(path: string, categories: string[]) {
  const rules: [string, RegExp][] = [
    ["고객 요구사항", /요구|사양|rfq|specification/i],
    ["견적·계약", /견적|계약|quotation|estimate|contract/i],
    ["설계·BOM", /도면|설계|bom|drawing|\.(dwg|dxf|step|stp)$/i],
    ["구매·조달", /구매|발주|조달|purchase/i],
    ["FAT·품질", /검사|시험|품질|fat|quality/i],
    ["제작·조립", /제작|조립|assembly/i],
    ["설치·인수", /설치|인수|installation/i],
    ["정산·회고", /정산|회고|settlement/i],
  ];
  const matches = rules.filter(
    ([category, regex]) => categories.includes(category) && regex.test(path),
  );
  return matches.length === 1
    ? { category: matches[0][0], reason: "파일명·폴더명 기준 제안" }
    : {
        category: categories.includes("기타")
          ? "기타"
          : categories[0] || "기타",
        reason: matches.length
          ? "분류 후보가 여러 개입니다. 확인하세요."
          : "분류를 직접 확인하세요.",
      };
}
function invalid(entry: Entry, categories: string[]) {
  if (!entry.file.size || entry.file.size > 20 * 1024 * 1024)
    return "파일은 0바이트 초과, 20MB 이하이어야 합니다.";
  const ext = entry.file.name
    .slice(entry.file.name.lastIndexOf("."))
    .toLowerCase();
  if (!extensions.split(",").includes(ext))
    return "자동 등록을 지원하지 않는 파일 형식입니다.";
  if (entry.file.name.length > 200 || /[\x00-\x1f]/.test(entry.file.name))
    return "원본 파일명을 확인하세요(200자 이하).";
  if (!entry.title.trim() || entry.title.trim().length > 200)
    return "문서명은 1~200자로 입력하세요.";
  if (!categories.includes(entry.category)) return "자료 분류를 선택하세요.";
  return "";
}
export function UploadDialog({
  projectId,
  existing,
  categories,
  onClose,
  onDone,
}: {
  projectId: string;
  existing: Row;
  categories: string[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false),
    sequence = useRef(0);
  const revision = !!existing.document_id;
  const completed = entries.filter((entry) =>
    ["done", "duplicate"].includes(entry.status),
  ).length;
  function summary(rows: Entry[]) {
    return `업로드 ${rows.filter((r) => r.status === "done").length}개 완료 · 동일 원본 ${rows.filter((r) => r.status === "duplicate").length}개는 기존 자료를 유지했습니다.`;
  }
  function add(files: FileList | null) {
    if (!files || lock.current) return;
    const added = Array.from(files)
      .slice(0, revision ? 1 : 200)
      .map((file): Entry => {
        const suggestion = suggestCategory(
          file.webkitRelativePath || file.name,
          categories,
        );
        return {
          id: ++sequence.current,
          file,
          title: existing.title || file.name,
          category:
            revision || (existing.category && existing.category !== "기타")
              ? existing.category
              : suggestion.category,
          reason: revision
            ? "기존 문서의 제목·분류 유지"
            : existing.category && existing.category !== "기타"
              ? "자료실에서 선택한 분류"
              : suggestion.reason,
          status: "pending",
          error: "",
        };
      });
    if (files.length + (revision ? 0 : entries.length) > 200) {
      setError(
        "한 번에 최대 200개까지 등록할 수 있습니다. 폴더를 나누어 선택하세요.",
      );
      return;
    }
    setError("");
    setEntries((old) => (revision ? added : [...old, ...added]));
  }
  function patch(id: number, update: Partial<Entry>) {
    setEntries((old) =>
      old.map((entry) => (entry.id === id ? { ...entry, ...update } : entry)),
    );
  }
  return (
    <Modal
      title={revision ? `${existing.title} · 새 개정` : "프로젝트 자료 업로드"}
      onClose={() => {
        if (lock.current) return;
        if (completed) onDone(summary(entries));
        else onClose();
      }}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (lock.current || !entries.length) return;
          const pending = entries.filter(
            (entry) => !["done", "duplicate"].includes(entry.status),
          );
          if (!pending.length) return;
          lock.current = true;
          setBusy(true);
          setError("");
          const results = [...entries];
          try {
            for (const entry of pending) {
              let status: Entry["status"] = "failed",
                message = invalid(entry, categories);
              if (!message) {
                patch(entry.id, { status: "uploading", error: "" });
                try {
                  const body = new FormData();
                  body.set("file", entry.file);
                  body.set("title", entry.title.trim());
                  body.set("category", entry.category);
                  if (revision)
                    body.set("document_id", String(existing.document_id));
                  const result = await uploadDocument(projectId, body);
                  status = result.duplicate ? "duplicate" : "done";
                } catch (reason) {
                  message = (reason as Error).message;
                }
              }
              const update = { status, error: message };
              patch(entry.id, update);
              Object.assign(
                results.find((row) => row.id === entry.id)!,
                update,
              );
            }
            if (
              results.every((row) => ["done", "duplicate"].includes(row.status))
            )
              onDone(summary(results));
            else
              setError(
                "일부 파일을 등록하지 못했습니다. 아래 사유를 확인해 수정·제외한 뒤 재시도하세요. 완료한 파일은 다시 전송하지 않습니다.",
              );
          } finally {
            lock.current = false;
            setBusy(false);
          }
        }}
      >
        <p>
          프로젝트 #{projectId}에 등록합니다. 파일명·폴더명으로 분류를 제안하며,
          문서 내용을 분석한 결과는 아닙니다.
        </p>
        <fieldset disabled={busy} className="upload-file-controls">
          <label className="field">
            파일 (각 20MB 이하)
            <input
              type="file"
              multiple={!revision}
              accept={extensions}
              onChange={(event) => {
                add(event.target.files);
                event.target.value = "";
              }}
            />
          </label>
          {!revision && (
            <label className="field">
              폴더 선택
              <input
                type="file"
                multiple
                ref={(element) => {
                  element?.setAttribute("webkitdirectory", "");
                }}
                onChange={(event) => {
                  add(event.target.files);
                  event.target.value = "";
                }}
              />
            </label>
          )}
        </fieldset>
        <p className="muted">
          최대 200개 · 폴더 경로는 등록 전 분류 참고용이며 서버에는 파일별로
          저장합니다. 같은 프로젝트의 동일 원본은 기존 자료를 유지하며, 분류도
          덮어쓰지 않습니다.
        </p>
        <div className="upload-review-list">
          {entries.map((entry) => {
            const saved = ["done", "duplicate"].includes(entry.status);
            const issue = invalid(entry, categories);
            return (
              <fieldset
                key={entry.id}
                disabled={busy || saved}
                className="upload-review-row"
              >
                <legend>
                  {entry.file.webkitRelativePath || entry.file.name}
                </legend>
                <div className="workspace-filters">
                  <label className="field">
                    문서명
                    <input
                      aria-label={`${entry.file.name} 문서명`}
                      value={entry.title}
                      readOnly={revision}
                      maxLength={200}
                      onChange={(event) =>
                        patch(entry.id, { title: event.target.value })
                      }
                    />
                  </label>
                  <label className="field">
                    자료 분류
                    <select
                      aria-label={`${entry.file.name} 자료 분류`}
                      value={entry.category}
                      disabled={revision}
                      onChange={(event) =>
                        patch(entry.id, {
                          category: event.target.value,
                          reason: "직접 선택",
                        })
                      }
                    >
                      {categories.map((category) => (
                        <option key={category}>{category}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      setEntries((old) =>
                        old.filter((row) => row.id !== entry.id),
                      )
                    }
                  >
                    목록에서 제외
                  </button>
                </div>
                <small>
                  {entry.reason} · {(entry.file.size / 1024).toFixed(1)} KB
                </small>
                <p role="status">
                  {
                    {
                      pending: "등록 대기",
                      uploading: "업로드 중…",
                      done: "등록 완료",
                      duplicate: "동일 원본 · 기존 자료 유지",
                      failed: "등록 실패",
                    }[entry.status]
                  }
                </p>
                {(entry.error || issue) && (
                  <p className="error">{entry.error || issue}</p>
                )}
              </fieldset>
            );
          })}
        </div>
        <ErrorBox message={error} />
        <p role="status">
          선택 {entries.length}개 · 처리 완료 {completed}개
        </p>
        <div className="form-footer">
          <button
            className="primary"
            disabled={busy || !entries.length || completed === entries.length}
          >
            {busy
              ? "업로드 중…"
              : entries.some((entry) => entry.status === "failed")
                ? "미완료 파일 재시도"
                : "업로드 시작"}
          </button>
          {completed > 0 && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => onDone(summary(entries))}
            >
              완료한 자료 확인
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
