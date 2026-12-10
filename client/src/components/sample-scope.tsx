import { useEffect, useState } from "react";
import { useSearchParams, useLocation, useNavigate } from "react-router-dom";
import { request } from "../api";

type Project = { id: number; project_code: string; name: string; is_synthetic: boolean };

export function SampleScope() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const enabled = params.get("include_synthetic") === "true";
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    setError("");
    request<Project[]>("/platform/projects?include_synthetic=true")
      .then((rows) => {
        if (active) setProjects(rows.filter((p) => p.is_synthetic && /^SAMPLE-FLOW-\d{2}$/.test(p.project_code)).sort((a, b) => a.project_code.localeCompare(b.project_code)));
      })
      .catch((reason: Error) => { if (active) setError(reason.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [enabled]);
  function selectSample(on: boolean, project = "") {
    // Switching sample scope clears stale dates, record IDs, and status filters.
    const next = new URLSearchParams();
    const tab = params.get("tab");
    if (tab) next.set("tab", tab);
    if (on) {
      next.set("include_synthetic", "true");
      next.set("range", "all");
      next.set("task_status", "all");
      if (project) next.set("project_id", project);
    }
    if (on && project && pathname === "/") navigate(`/dashboard/projects?${next}`);
    else setParams(next);
  }
  const selected = params.get("project_id") || "";
  return (
    <section className="sample-scope" aria-label="샘플 데이터 조회">
      <label className="sample-scope-toggle">
        <input type="checkbox" checked={enabled} onChange={(e) => selectSample(e.target.checked)} />
        샘플 데이터 포함
      </label>
      {enabled ? <>
        <label className="sample-scope-project">
          <span>연계 샘플 프로젝트</span>
          <select value={selected} disabled={loading || !!error} onChange={(e) => selectSample(true, e.target.value)}>
            <option value="">전체 프로젝트 (샘플 포함)</option>
            {selected && !projects.some((p) => String(p.id) === selected) && <option value={selected}>현재 프로젝트 #{selected}</option>}
            {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} · {p.name}</option>)}
          </select>
        </label>
        <small>{loading ? "샘플 프로젝트 확인 중…" : "가상 업무 자료입니다. 메뉴 이동 시 선택한 조회 범위를 유지합니다."}</small>
        {!loading && !error && projects.length === 0 && <small>조회 가능한 연계 샘플 프로젝트가 없습니다.</small>}
        {error && <span role="alert">샘플 프로젝트 조회 실패: {error}</span>}
      </> : <small>견적·구매·생산·품질이 연결된 프로젝트 샘플을 보려면 켜세요.</small>}
    </section>
  );
}
