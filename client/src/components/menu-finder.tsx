import { useEffect, useState } from "react";
import { sampleMenuHref } from "../workspace/sample-scope";
import { Link, useLocation } from "react-router-dom";
import { Search, ArrowUpRight } from "lucide-react";
import { Modal } from "./common";
import { visibleNavigation } from "../navigation";

export function MenuFinder({ role }: { role: string }) {
  const { search } = useLocation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        // Do not open a second dialog over an active editing form.
        if (document.querySelector("dialog[open]")) return;
        event.preventDefault();
        setQuery("");
        setOpen(true);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const groups = visibleNavigation(role)
    .map((g) => ({
      ...g,
      items: g.items.filter((s) =>
        (g.label + s.label).toLowerCase().includes(query.trim().toLowerCase()),
      ),
    }))
    .filter((g) => g.items.length);
  return (
    <>
      <button
        type="button"
        className="shell-menu-search"
        onClick={() => {
          setQuery("");
          setOpen(true);
        }}
        aria-label="메뉴 검색"
        aria-keyshortcuts="Meta+K Control+K"
      >
        <Search size={16} />
        <span>메뉴 검색</span>
        <kbd aria-hidden="true">⌘ / Ctrl K</kbd>
      </button>
      {open && (
        <Modal title="메뉴 검색" onClose={() => setOpen(false)}>
          <div className="menu-finder">
            <label className="field">
              <span>이동할 메뉴</span>
              <input
                autoFocus
                type="search"
                placeholder="예: 견적, 자료, 납기, 작업표준"
                maxLength={100}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <p className="menu-finder-count" role="status">
              접근 가능한 메뉴 {groups.reduce((n, g) => n + g.items.length, 0)}
              개 · Tab으로 이동하고 Enter로 열기
            </p>
            <div className="menu-finder-results">
              {groups.map((g) => (
                <section key={g.id}>
                  <h3>{g.label}</h3>
                  {g.items.map((s) => (
                    <Link key={s.id} to={sampleMenuHref(s.path, search)} onClick={() => setOpen(false)}>
                      <span>{s.label}</span>
                      <ArrowUpRight size={15} aria-hidden="true" />
                    </Link>
                  ))}
                </section>
              ))}
              {!groups.length && (
                <p className="empty">
                  일치하는 메뉴가 없습니다. 다른 이름으로 검색해보세요.
                </p>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
