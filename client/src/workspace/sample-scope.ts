/** Carry only the selected sample scope between menus, never record/date filters. */
export function sampleMenuHref(path: string, search: string): string {
  const source = new URLSearchParams(search);
  if (source.get("include_synthetic") !== "true") return path;
  const query = new URLSearchParams({ include_synthetic: "true", range: "all" });
  const project = source.get("project_id");
  if (project && /^[1-9]\d*$/.test(project)) query.set("project_id", project);
  if (path === "/dashboard/production") query.set("task_status", "all");
  return `${path}?${query}`;
}
