import { SampleScope } from "./components/sample-scope";
import { sampleMenuHref } from "./workspace/sample-scope";
import { RelatedWork } from "./components/related-work";
import { MenuFinder } from "./components/menu-finder";
import { DataWorkspace } from "./pages/data";
import {
  PredictionWorkspace,
  QuoteAutomation,
  SimilarProjects,
} from "./pages/estimating";
import { SystemLogs, NotificationRules, SystemSettings } from "./pages/system";
import {
  defaultFilters,
  WorkspacePageSize,
  workspaceRequest,
} from "./workspace/api";
import {
  AgentDecisions,
  AgentHistory,
  AgentQuery,
  AgentRecommendations,
} from "./pages/agents";
import { KpiReport, KpiSettings } from "./pages/kpi";
import { Dashboard } from "./pages/dashboard";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import {
  LayoutDashboard,
  ShieldCheck,
  LogOut,
  Menu,
  Command,
  ChevronRight,
  ChevronDown,
  X,
  Factory,
  BookOpen,
  Calculator,
  ShoppingCart,
  ClipboardCheck,
  Workflow,
  Settings2,
  Database,
  Bot,
  ChartNoAxesCombined,
  SlidersHorizontal,
} from "lucide-react";
import { can, request, setToken, hasToken, type Row } from "./api";
import { ErrorBox, Loading } from "./components/common";
import {
  Overview,
  Projects,
  ProjectDetail,
  OperationsList,
} from "./pages/operations";
import {
  Quotes,
  QuoteDetail,
  Models,
  Accounts,
  Audit,
  Profitability,
} from "./pages/business";
import { MasterCodes, QualityStandards, WorkStandards } from "./pages/master";
import {
  ProcessAnalytics,
  ProcessConditions,
  ProcessHistory,
  ProcessResults,
} from "./pages/process";
import {
  EquipmentMonitoring,
  FatAlarms,
  FatFailures,
  FatPrechecks,
  FatResults,
} from "./pages/fat";
import {
  ProcurementOrders,
  ProcurementMaterials,
  ProcurementRisks,
  ProcurementSubstitutes,
} from "./pages/procurement";
import { Summary } from "./pages/summary";
import { navigation, visibleNavigation, type ScreenId } from "./navigation";

const groupIcons: Record<string, typeof Factory> = {D:LayoutDashboard,Q:Calculator,P:ShoppingCart,F:ClipboardCheck,O:Workflow,S:Settings2,M:SlidersHorizontal,T:Database,A:Bot,K:ChartNoAxesCombined};

const legacyScreenIds: Record<string, string> = {
  "/projects": "D04",
  "/quotes": "Q03",
  "/profitability": "Q04",
  "/purchases": "P01",
  "/fat": "F01",
  "/users": "S01",
  "/audit": "S02",
  "/models": "T05",
};

const screensWithShellHeading = new Set<ScreenId>([
  "P01",
  "P02",
  "P03",
  "P04",
  "F01",
  "F02",
  "F03",
  "F04",
  "O01",
  "O02",
  "O03",
  "O04",
  "O05",
]);

export default function App() {
  const [user, setUser] = useState<Row | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [open, setOpen] = useState(false),
    [setup, setSetup] = useState(false);
  const [pageSize, setPageSize] = useState(defaultFilters.page_size);
  const userId = user?.id;
  useEffect(() => {
    if (userId == null) return;
    let active = true;
    workspaceRequest<{ default_page_size: number }>("/ui-preferences")
      .then(({ default_page_size }) => {
        if (active && [10, 25, 50, 100].includes(default_page_size))
          setPageSize(default_page_size);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userId]);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(
    {},
  );
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const sidebarBrand = useRef<HTMLAnchorElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const restoreMenuFocus = useRef(false);
  const { pathname, search } = useLocation();
  const path = pathname.replace(/\/+$/, "") || "/";
  const legacyRoute = path.replace(/^\/(projects|quotes)\/\d+$/, "/$1");
  const activeGroup = navigation.find((group) =>
    group.items.some(
      (screen) =>
        screen.path === path || screen.id === legacyScreenIds[legacyRoute],
    ),
  );
  useEffect(() => {
    request("/auth/status")
      .then((d) => setSetup(d.setup_required))
      .catch(() => {});
    if (hasToken()) {
      request("/auth/me")
        .then(setUser)
        .catch(() => setUser(null))
        .finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
    const expired = () => {
      setOpen(false);
      setUser(null);
      setError("세션이 만료되었습니다. 다시 로그인하세요.");
    };
    window.addEventListener("acos:expired", expired);
    return () => window.removeEventListener("acos:expired", expired);
  }, []);
  useEffect(() => {
    setOpen(false);
    if (activeGroup) {
      setExpandedGroups((groups) => ({ ...groups, [activeGroup.id]: true }));
    }
  }, [pathname, activeGroup]);

  useEffect(() => {
    const drawer = sidebar.current;
    if (!open || !drawer) {
      if (restoreMenuFocus.current) {
        menuTrigger.current?.focus();
        restoreMenuFocus.current = false;
      }
      return;
    }
    restoreMenuFocus.current = true;
    sidebarBrand.current?.focus();

    function handleDrawerKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.key !== "Tab" || !drawer) return;

      const controls = [
        ...drawer.querySelectorAll<HTMLElement>(
          "a[href], button:not(:disabled)",
        ),
      ].filter(
        (control) => control.tabIndex >= 0 && !control.closest("[hidden]"),
      );
      const first = controls[0];
      const last = controls.at(-1);
      const active = document.activeElement;
      if (
        !drawer.contains(active) ||
        active === (event.shiftKey ? first : last)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }

    const desktop = window.matchMedia?.("(min-width: 761px)");
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) setOpen(false);
    };
    desktop?.addEventListener("change", closeOnDesktop);
    window.addEventListener("keydown", handleDrawerKey);
    return () => {
      desktop?.removeEventListener("change", closeOnDesktop);
      window.removeEventListener("keydown", handleDrawerKey);
    };
  }, [open, user]);
  if (loading) return <Loading />;
  if (!user)
    return (
      <div className="login-page">
        <section className="login-story">
          <Link to={sampleMenuHref("/", search)} className="brand">
            <span className="brand-mark">
              <Command />
            </span>
            AKOS<span className="brand-ai">AI</span>
          </Link>
          <div>
            <p className="eyebrow">MANUFACTURING INTELLIGENCE</p>
            <h1>
              제조의 모든 판단,
              <br />
              하나의 흐름으로.
            </h1>
            <p>
              프로젝트의 시작부터 견적, 구매, 품질까지.
              <br />
              아코스의 제조 데이터를 연결합니다.
            </p>
            <div className="process-line">
              <span>견적</span>
              <ChevronRight />
              <span>구매</span>
              <ChevronRight />
              <span>FAT</span>
            </div>
          </div>
          <small>AKOS · 아코스 제조 AI 플랫폼</small>
        </section>
        <section className="login-side">
          <form
            className="login-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              setBusy(true);
              setError("");
              try {
                const d = await request(
                  setup ? "/auth/bootstrap" : "/auth/login",
                  "POST",
                  Object.fromEntries(f),
                );
                setToken(d.token);
                setUser(d.user);
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <span className="login-symbol">
              <Factory size={28} />
            </span>
            <h2>{setup ? "최초 관리자 등록" : "워크스페이스 로그인"}</h2>
            <p>계정으로 로그인하여 업무를 시작하세요.</p>
            <label className="field">
              <span>아이디</span>
              <input
                autoFocus
                name="username"
                autoComplete="username"
                required
                placeholder="아이디 입력"
              />
            </label>
            {setup && (
              <label className="field">
                <span>관리자 이름</span>
                <input name="display_name" required autoComplete="name" />
              </label>
            )}
            <label className="field">
              <span>비밀번호{setup ? " (12자 이상)" : ""}</span>
              <input
                name="password"
                type="password"
                autoComplete={setup ? "new-password" : "current-password"}
                minLength={setup ? 12 : 1}
                required
                placeholder="비밀번호 입력"
              />
            </label>
            <ErrorBox message={error} />
            <button className="primary" disabled={busy}>
              {busy ? "처리 중…" : setup ? "관리자 등록" : "로그인"}
            </button>
            <small>배정된 프로젝트와 역할에 따라 업무 권한이 적용됩니다.</small>
          </form>
        </section>
      </div>
    );
  const estimator = ["admin", "manager", "estimator"].includes(user.role);
  const processWritable = ["admin", "manager"].includes(user.role);
  const purchaseWritable = ["admin", "manager", "buyer"].includes(user.role);
  const fatWritable = ["admin", "manager", "quality"].includes(user.role);
  const workspaceScreens: Record<ScreenId, ReactElement> = {
    H01: <Summary role={user.role} />,
    A01: <AgentQuery screen="A01" />,
    A02: <AgentQuery screen="A02" />,
    A03: <AgentDecisions writable={processWritable} costs={estimator} />,
    A04: <AgentRecommendations writable={user.role !== "viewer"} />,
    A05: <AgentHistory admin={user.role === "admin"} />,
    P05: <AgentQuery screen="P05" />,
    F05: <AgentQuery screen="F05" />,
    O01: <ProcessResults writable={processWritable} />,
    O02: <EquipmentMonitoring writable={processWritable} />,
    O03: <ProcessConditions writable={processWritable} />,
    O04: <ProcessHistory />,
    O05: <ProcessAnalytics />,
    K01: <KpiReport domain="productivity" />,
    K02: <KpiReport domain="quality" />,
    K03: <KpiSettings />,
    D01: <Dashboard domain="production" canCreate={processWritable} />,
    D02: <Dashboard domain="quality" canCreate={fatWritable} />,
    D03: <Dashboard domain="equipment" canCreate={processWritable} />,
    D04: <Dashboard domain="projects" canCreate={processWritable} />,
    Q01: <SimilarProjects />,
    Q02: <PredictionWorkspace user={user} />,
    Q03: <Quotes writable={can(user, "quotes")} />,
    Q04: <Profitability />,
    Q05: <QuoteAutomation user={user} />,
    P01: <ProcurementOrders writable={purchaseWritable} />,
    P02: <ProcurementMaterials />,
    P03: <ProcurementRisks />,
    P04: (
      <ProcurementSubstitutes
        writable={purchaseWritable}
        reviewer={processWritable}
      />
    ),
    F01: <FatResults writable={fatWritable} />,
    F02: <FatFailures />,
    F03: <FatAlarms writable={fatWritable} />,
    F04: <FatPrechecks writable={fatWritable} />,
    S01: <Accounts title="사용자 관리" />,
    S02: <SystemLogs />,
    S03: <NotificationRules />,
    S04: <SystemSettings onPageSizeChange={setPageSize} />,
    T01: <DataWorkspace screen="T01" user={user} />,
    T02: <DataWorkspace screen="T02" user={user} />,
    T03: <DataWorkspace screen="T03" user={user} />,
    T04: <DataWorkspace screen="T04" user={user} />,
    T05: <Models />,
    M01: <QualityStandards admin={user.role === "admin"} />,
    M02: <WorkStandards admin={user.role === "admin"} />,
    M03: <MasterCodes admin={user.role === "admin"} />,
  };
  const groups = visibleNavigation(user.role);
  const activeScreen = groups
    .flatMap((group) => group.items)
    .find(
      (screen) =>
        screen.path === path || screen.id === legacyScreenIds[legacyRoute],
    );
  const title =
    activeScreen?.label ?? (path === "/" ? "운영 현황" : "워크스페이스");
  const groupLabel = activeScreen ? activeGroup?.label : "워크스페이스";
  return (
    <div className="app-shell">
      <a href="#main" className="skip-link" inert={open}>
        본문으로 이동
      </a>
      {open && (
        <button
          className="nav-scrim"
          aria-hidden="true"
          tabIndex={-1}
          onClick={() => setOpen(false)}
        />
      )}
      <aside
        id="workspace-sidebar"
        ref={sidebar}
        role={open ? "dialog" : undefined}
        aria-label={open ? "업무 메뉴" : undefined}
        aria-modal={open || undefined}
        className={`sidebar ${open ? "open" : ""}`}
      >
        <Link
          to={sampleMenuHref("/", search)}
          className="brand"
          ref={sidebarBrand}
          onClick={() => setOpen(false)}
        >
          <span className="brand-mark">
            <Command size={24} />
          </span>
          AKOS<span className="brand-ai">AI</span>
        </Link>
        {open && (
          <button
            type="button"
            className="icon-button drawer-close"
            aria-label="메뉴 닫기"
            onClick={() => setOpen(false)}
          >
            <X size={20} />
          </button>
        )}
        <div className="workspace-label">
          <Factory size={17} />
          <div>
            아코스 제조 플랫폼<small>Manufacturing Workspace</small>
          </div>
        </div>
        <nav aria-label="업무 메뉴">
          <Link to={sampleMenuHref("/summary", search)} className={path === "/summary" ? "active" : undefined} aria-current={path === "/summary" ? "page" : undefined}><BookOpen size={19}/><span>Summary</span></Link>
          <Link
            to={sampleMenuHref("/", search)}
            className={path === "/" ? "active" : undefined}
            aria-current={path === "/" ? "page" : undefined}
          >
            <LayoutDashboard size={19} />
            <span>운영 현황</span>
          </Link>
          {groups.filter(group=>group.id!=="H").map((group) => {
            const expanded =
              expandedGroups[group.id] ?? group.id === activeGroup?.id;
            const sectionId = `workspace-menu-${group.id}`;
            const GroupIcon = groupIcons[group.id] ?? Factory;
            return (
              <section key={group.id} className="workspace-menu-group">
                <h2>
                  <button
                    type="button"
                    className="workspace-menu-toggle"
                    aria-expanded={expanded}
                    aria-controls={sectionId}
                    onClick={() =>
                      setExpandedGroups((previous) => ({
                        ...previous,
                        [group.id]: !expanded,
                      }))
                    }
                  >
                    <span className="workspace-group-label"><GroupIcon size={17} aria-hidden="true"/>{group.label}</span>
                    <ChevronDown aria-hidden="true" size={16} />
                  </button>
                </h2>
                <div id={sectionId} hidden={!expanded}>
                  {group.items.map((screen) => {
                    const selected = screen.id === activeScreen?.id;
                    return (
                      <Link
                        key={screen.id}
                        to={sampleMenuHref(screen.path, search)}
                        className={selected ? "active" : undefined}
                        aria-current={selected ? "page" : undefined}
                        onClick={() => setOpen(false)}
                      >
                        {screen.label}
                      </Link>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <ShieldCheck size={18} />
          <span>
            프로젝트 기반 접근 제어<small>권한 · 변경 이력 관리</small>
          </span>
        </div>
      </aside>
      <div className="workspace" inert={open}>
        <header className="topbar">
          <div className="breadcrumbs">
            <button
              className="icon-button mobile-menu"
              aria-label={open ? "메뉴 닫기" : "메뉴 열기"}
              aria-expanded={open}
              aria-controls="workspace-sidebar"
              ref={menuTrigger}
              onClick={() => setOpen(!open)}
            >
              <Menu />
            </button>
            <span>{groupLabel}</span>
            <ChevronRight size={15} />
            <strong>{title}</strong>
          </div>
          <div className="shell-tools"><MenuFinder role={user.role}/><div className="account">
            <span className="avatar">{user.display_name.slice(0, 1)}</span>
            <div>
              {user.display_name}
              <small>{user.role_label}</small>
            </div>
            <button
              className="icon-button"
              aria-label="로그아웃"
              onClick={async () => {
                try {
                  await request("/auth/logout", "POST");
                  setToken("");
                  setUser(null);
                  setError("");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <LogOut size={18} />
            </button>
          </div></div>
        </header>
        <main id="main">
          <ErrorBox message={error} />
          <WorkspacePageSize.Provider value={pageSize}>
            <SampleScope key={userId} />
            <Routes>
              {navigation
                .flatMap((group) => group.items)
                .map((screen) => (
                  <Route
                    key={screen.id}
                    path={screen.path}
                    element={
                      screen.roles.includes(user.role) ? (
                        <>
                          {screensWithShellHeading.has(screen.id) && (
                            <h1>{screen.label}</h1>
                          )}
                          {workspaceScreens[screen.id]}
                        </>
                      ) : (
                        <div className="empty" role="alert">
                          이 업무 화면에 접근할 권한이 없습니다.
                        </div>
                      )
                    }
                  />
                ))}
              <Route path="/" element={<Overview />} />
              <Route path="/projects" element={<Projects user={user} />} />
              <Route
                path="/projects/:id"
                element={<ProjectDetail user={user} />}
              />
              <Route
                path="/purchases"
                element={<OperationsList kind="purchases" />}
              />
              <Route path="/fat" element={<OperationsList kind="fat" />} />
              {estimator && (
                <>
                  <Route path="/quotes" element={<Quotes />} />
                  <Route
                    path="/quotes/:id"
                    element={<QuoteDetail user={user} />}
                  />
                  <Route path="/profitability" element={<Profitability />} />
                </>
              )}
              {user.role === "admin" && (
                <>
                  <Route path="/models" element={<Models />} />
                  <Route path="/users" element={<Accounts />} />
                  <Route path="/audit" element={<Audit />} />
                </>
              )}
              <Route
                path="*"
                element={
                  <div className="empty">
                    <h1>페이지를 찾을 수 없습니다.</h1>
                    <Link to={sampleMenuHref("/", search)}>운영 현황으로 이동</Link>
                  </div>
                }
              />
            </Routes>
            {!/^\/(projects|quotes)\/\d+$/.test(path) && <RelatedWork role={user.role} />}
          </WorkspacePageSize.Provider>
        </main>
        <footer className="workspace-footer">
          AKOS Manufacturing AI{" "}
          <span>실제 업무 데이터 기반 · 가상 데이터 별도 표시</span>
        </footer>
      </div>
    </div>
  );
}
