import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ProjectChoice } from "../system/shared";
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
  const [loading,setLoading]=useState(false);
  const [includeSynthetic, setIncludeSynthetic] = useState(
    row?.is_synthetic ?? false,
  );

  useEffect(() => {
    if (!/^[1-9]\d*$/.test(project)) return;
    let live = true;
    setLoading(true);
    request<{ versions: LibraryVersion[] }>(
      `/library/projects/${project}/documents`,
    )
      .then((data) => {
        if (live) setVersions(data.versions ?? []);
      })
      .catch((reason: Error) => {
        if (live) setError(reason.message);
      }).finally(()=>{if(live)setLoading(false);});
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
        <ProjectChoice
          label="근거 프로젝트"
          value={project ? Number(project) : null}
          synthetic={includeSynthetic}
          emptyLabel="프로젝트를 검색해 선택"
          onChange={(id) => {
            setProject(id ? String(id) : "");
            setVersion("");
            setVersions([]);
            setError("");
          }}
        />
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
      <label className="field">
        문서 검색 범위
        <select
          value={includeSynthetic ? "all" : "real"}
          onChange={(e) => {
            const include = e.target.value === "all";
            setIncludeSynthetic(include);
            if (
              !include &&
              versions.some(
                (doc) => doc.is_synthetic && String(doc.id) === version,
              )
            )
              setVersion("");
          }}
        >
          <option value="real">실제 프로젝트·문서</option>
          <option value="all">전체 · 테스트 자료 포함</option>
        </select>
      </label>
      {project && !error && (loading ? <p role="status">문서 버전을 불러오는 중…</p> : !visible.length && <p className="muted">현재 범위에 등록된 문서가 없습니다. 프로젝트 자료실에 문서를 등록하거나 검색 범위를 확인하세요.</p>)}
      <ErrorBox message={error} />
    </div>
  );
}
