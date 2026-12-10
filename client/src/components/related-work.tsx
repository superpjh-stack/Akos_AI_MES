import { Link, useLocation } from "react-router-dom";
import { relatedWork, relationshipContext } from "../workspace/relationships";

export function RelatedWork({
  role,
  scope,
}: {
  role: string;
  scope?: { project_id: number; quote_id?: number; include_synthetic: boolean };
}) {
  const { pathname, search } = useLocation();
  const context = relationshipContext(
    pathname.replace(/\/+$/, "") || "/",
    search,
  );
  if (!context) return null;
  if (scope) {
    context.params.set("project_id", String(scope.project_id));
    if (scope.quote_id) context.params.set("quote_id", String(scope.quote_id));
    if (scope.include_synthetic)
      context.params.set("include_synthetic", "true");
    else context.params.delete("include_synthetic");
  }
  const links = relatedWork(context.id, role, context.params);
  if (!links.length) return null;
  return (
    <aside className="related-work" aria-label="관련 업무 안내">
      <div>
        <h2>관련 업무</h2>
        <p>
          현재 조회 조건을 지원하는 화면으로 이어집니다. 이동 후 기간과 대상을
          확인하세요.
        </p>
      </div>
      <nav aria-label="관련 업무">
        {links.map((screen) => (
          <Link
            key={screen.id}
            to={screen.href}
            aria-label={`관련 업무: ${screen.label}`}
          >
            {screen.label}
            <span aria-hidden="true"> →</span>
          </Link>
        ))}
      </nav>
    </aside>
  );
}
