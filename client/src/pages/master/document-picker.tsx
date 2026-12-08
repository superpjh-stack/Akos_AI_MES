import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../../api";
import { ErrorBox } from "../../components/common";
import type { Evidence } from "../../workspace/types";

export type Document = Evidence & { revision: number };
type LibraryVersion = {
  id: number;
  revision: number;
  filename: string;
  is_synthetic: boolean;
};

export function DocumentPicker({
  row,
}: {
  row:
    | {
        document: Document | null;
        document_version_id: number | null;
        is_synthetic: boolean;
      }
    | null
    | undefined;
}) {
  const [project, setProject] = useState(
    row?.document?.project_id?.toString() ?? "",
  );
  const [version, setVersion] = useState(
    row?.document_version_id?.toString() ?? "",
  );
  const [versions, setVersions] = useState<LibraryVersion[]>([]);
  const [error, setError] = useState("");
  const [includeSynthetic, setIncludeSynthetic] = useState(
    row?.is_synthetic ?? false,
  );

  useEffect(() => {
    if (!/^[1-9]\d*$/.test(project)) return;
    let live = true;
    request<{ versions: LibraryVersion[] }>(
      `/library/projects/${project}/documents`,
    )
      .then((data) => {
        if (live) setVersions(data.versions);
      })
      .catch((reason: Error) => {
        if (live) setError(reason.message);
      });
    return () => {
      live = false;
    };
  }, [project]);
  const visible = versions.filter(
    (item) => includeSynthetic || !item.is_synthetic,
  );

  return (
    <div className="master-evidence">
      <div className="master-fields">
        <label className="field">
          근거 프로젝트 ID
          <input
            type="number"
            min="1"
            step="1"
            value={project}
            onChange={(event) => {
              setProject(event.target.value);
              setVersion("");
              setVersions([]);
              setError("");
            }}
          />
        </label>
        <label className="field">
          첨부 문서 버전
          <select
            name="document_version_id"
            value={version}
            onChange={(event) => setVersion(event.target.value)}
          >
            <option value="">첨부 없음</option>
            {row?.document &&
              version === String(row.document.id) &&
              !visible.some(({ id }) => id === row.document?.id) && (
                <option value={row.document.id}>
                  {row.document.label} · 개정 {row.document.revision}
                </option>
              )}
            {visible.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.filename} · 개정 {doc.revision}
                {doc.is_synthetic ? " · 가상 데이터" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      {project && (
        <Link to={`/projects/${project}?tab=documents`}>프로젝트 자료실</Link>
      )}
      <label className="workspace-synthetic">
        <input
          type="checkbox"
          checked={includeSynthetic}
          onChange={(event) => {
            setIncludeSynthetic(event.target.checked);
            if (
              !event.target.checked &&
              versions.some(
                (doc) => doc.is_synthetic && String(doc.id) === version,
              )
            )
              setVersion("");
          }}
        />
        가상 첨부 포함
      </label>
      <ErrorBox message={error} />
    </div>
  );
}
