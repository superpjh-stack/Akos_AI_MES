import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { hasToken, setToken } from "../api";
import App from "../App";
import { navigation } from "../navigation";

const ws = "/api/workspace";
const planDate = "2026-12-01";
const asOf = "2026-12-05T09:00:00+09:00";
const emptyPage = { items: [], total: 0, page: 1, page_size: 25 };
const emptyReport = {
  as_of: asOf,
  cutoff: planDate,
  summary: {
    active: 0,
    done: 0,
    running: 0,
    idle: 0,
    stopped: 0,
    unknown: 0,
    total: 0,
    failed: 0,
    passed: 0,
    overdue: 0,
    due: 0,
    open: 0,
    recorded_results: 0,
    actual_hours: null,
    registered_plans: 0,
    registered_results: 0,
  },
  tasks: emptyPage,
  activity: emptyPage,
  process_choices: [],
  selected_task: null,
  linked_activity: [],
  linked_total: 0,
  filters: { include_synthetic: false },
  metrics: [],
  groups: [],
  series: {
    actual_hours: [],
    planned_hours: [],
    first_pass_rate: [],
    final_pass_rate: [],
    final_failures: [],
    rework_rate: [],
    lead_time_hours: [],
  },
  missing_counts: {},
  evidence: [],
  evidence_total: 0,
  actions: {},
  test_count: 0,
  failure_count: 0,
  synthetic_count: 0,
  history: emptyPage,
  rows: emptyPage,
  equipment: emptyPage,
  comparisons: [],
  trends: [],
  target_trend: [],
};
const project = {
  id: 7,
  name: "통합 검증 프로젝트",
  project_code: "ROUTE-7",
  status: "active",
};
const quote = {
  id: 7,
  version: 1,
  status: "draft",
  name: project.name,
  project_id: project.id,
  project_code: project.project_code,
  project,
  items: [],
  totals: { formula_cost: 0 },
  revisions: [],
};
const settings = {
  version: 1,
  values: {
    default_page_size: 25,
    equipment_stale_minutes: 30,
    notification_retention_days: 90,
  },
};

type Reply = { status: number; body: unknown };
type Resolver = (url: URL, init: RequestInit) => Reply | undefined;
function stubApi(role = "admin", override?: Resolver) {
  const fetch = vi.fn(async (path: string, init: RequestInit) => {
    const url = new URL(path, "http://localhost");
    const endpoint = url.pathname;
    const mock = override?.(url, init);
    let body: unknown = emptyPage;
    if (endpoint === "/api/auth/me")
      body = { id: 2, role, display_name: "검증 계정" };
    else if (endpoint === "/api/auth/status") body = { setup_required: false };
    else if (endpoint === `${ws}/ui-preferences`)
      body = { default_page_size: 25 };
    else if (endpoint.endsWith("/references/projects")) {
      body = {
        ...emptyPage,
        total: 1,
        items: [{ id: 7, label: project.name }],
      };
    } else if (endpoint === "/api/quotes")
      body = { ...emptyPage, total: 1, items: [quote] };
    else if (endpoint === "/api/quotes/7") body = quote;
    else if (endpoint === "/api/quotes/7/similar") body = [];
    else if (endpoint === "/api/quotes/7/predictions")
      body = { items: [], saved_inputs: [] };
    else if (endpoint === "/api/platform/projects/7") {
      body = { project, quotes: [], purchases: [], fat: [], audit: [] };
    } else if (
      endpoint.startsWith(`${ws}/analytics/`) ||
      /^\/api\/workspace\/kpi\/(quality|productivity)$/.test(endpoint)
    ) {
      body = emptyReport;
    } else if (endpoint === `${ws}/system/settings`) body = settings;
    else if (endpoint === `${ws}/data/series`)
      body = { ...emptyPage, points: [], as_of: asOf };
    else if (endpoint === `${ws}/data/preview`)
      body = { ...emptyPage, fields: [], snapshot: "snapshot", as_of: asOf };
    else if (endpoint === `${ws}/kpi/definitions`)
      body = { ...emptyPage, formulas: [] };
    else if (
      endpoint === `${ws}/agents/recommendations` ||
      endpoint === `${ws}/data/training`
    ) {
      body = { ...emptyPage, as_of: asOf };
    } else if (
      endpoint === `${ws}/agents/questions` &&
      init.method === "POST"
    ) {
      const question = JSON.parse(String(init.body));
      body = {
        ...question,
        as_of: asOf,
        id: 1,
        mode: "structured",
        metrics: [],
        evidence: [],
        evidence_total: 0,
        groups: [],
        series: {},
      };
    } else if (endpoint === "/api/models/active") body = null;
    else if (
      [
        "/api/security-audit",
        "/api/models",
        "/api/analytics/risky-quotes",
        "/api/analytics/prediction-vs-actual",
        `${ws}/system/connections`,
      ].includes(endpoint) ||
      (["/api/platform/purchases", "/api/platform/fat-results"].includes(
        endpoint,
      ) &&
        !url.searchParams.has("page"))
    ) {
      body = [];
    } else if (endpoint === "/api/codes") body = { industry: ["자동차"] };
    else if (
      [
        "/api/settings",
        "/api/models/dataset",
        "/api/analytics/profitability",
      ].includes(endpoint)
    )
      body = {};
    return {
      ok: !mock || mock.status < 400,
      status: mock?.status ?? 200,
      json: async () => (mock ? mock.body : body),
    };
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function Location() {
  const { pathname, search } = useLocation();
  return <output aria-label="테스트 주소">{pathname + search}</output>;
}
function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Location />
    </MemoryRouter>,
  );
}
const main = () => within(screen.getByRole("main"));
const currentUrl = () =>
  new URL(
    screen.getByLabelText("테스트 주소").textContent!,
    "http://localhost",
  );

afterEach(() => {
  cleanup();
  setToken("");
  vi.unstubAllGlobals();
});

type Action =
  | { control: string; value: string; key: string }
  | { button: string; key?: string; value?: string; result?: string }
  | { ask: string; area: string; query: string };
const filter = (control: string, key: string, value: string): Action => ({
  control,
  key,
  value,
});
const tab = (button: string, key: string, value: string): Action => ({
  button,
  key,
  value,
});
const date = filter("시작일", "start", planDate);
const ask = (area: string, query: string): Action => ({
  ask: area === "analysis" ? "지표 분석" : "질문 조회",
  area,
  query,
});
type RouteCase = [
  id: string,
  title: string,
  path: string,
  initialEndpoint: string | null,
  action: Action,
  actionEndpoint?: string,
];

const routes: RouteCase[] = [
  [
    "D01",
    "생산현황분석",
    "/dashboard/production",
    ws + "/analytics/production/workbench",
    date,
  ],
  [
    "D02",
    "품질현황분석",
    "/dashboard/quality",
    ws + "/analytics/quality/workbench",
    date,
  ],
  [
    "D03",
    "설비상태 모니터링",
    "/dashboard/equipment",
    ws + "/analytics/equipment/workbench",
    date,
  ],
  [
    "D04",
    "프로젝트현황분석",
    "/dashboard/projects",
    ws + "/analytics/projects/workbench",
    date,
  ],
  [
    "Q01",
    "유사프로젝트조회",
    "/estimating/similar",
    "/api/quotes",
    tab("견적 #7 선택", "quote_id", "7"),
    "/api/quotes/7/similar",
  ],
  [
    "Q02",
    "원가납기예측관리",
    "/estimating/predictions",
    "/api/quotes",
    tab("견적 #7 선택", "quote_id", "7"),
    "/api/quotes/7/predictions",
  ],
  [
    "Q03",
    "견적데이터관리",
    "/estimating/quotes",
    "/api/quotes",
    filter("상태", "status", "draft"),
  ],
  [
    "Q04",
    "수익성리스크분석",
    "/estimating/profitability",
    "/api/analytics/profitability",
    filter("견적일 시작", "start", planDate),
  ],
  [
    "Q05",
    "제품별 견적자동화AI",
    "/estimating/automation",
    "/api/codes",
    { button: "품목 입력", result: "품목 추가" },
  ],
  [
    "P01",
    "발주관리",
    "/procurement/orders",
    ws + "/procurement/orders",
    filter("필요일", "needed_on", planDate),
  ],
  [
    "P02",
    "자재이력조회",
    "/procurement/materials",
    ws + "/procurement/material-history",
    filter("입고 LOT", "lot", "LOT-7"),
  ],
  [
    "P03",
    "납기리스크분석",
    "/procurement/risks",
    ws + "/procurement/risks",
    filter("공급사 검색", "supplier", "공급사7"),
  ],
  [
    "P04",
    "대체품 추천",
    "/procurement/substitutes",
    ws + "/procurement/substitutes",
    filter("품목 코드·규격", "material", "MOTOR-7"),
  ],
  [
    "P05",
    "구매조달 AI Agent",
    "/procurement/assistant",
    null,
    ask("purchase", "purchase_delays"),
  ],
  [
    "F01",
    "FAT시험결과관리",
    "/fat/results",
    "/api/platform/fat-results",
    filter("결과", "result", "FAIL"),
  ],
  [
    "F02",
    "반복Fail 분석",
    "/fat/failures",
    ws + "/analytics/failures",
    filter("시험 항목", "item", "정렬"),
  ],
  [
    "F03",
    "PLC/알람로그분석",
    "/fat/alarms",
    ws + "/fat/alarms",
    filter("알람 코드", "code", "ALARM-7"),
  ],
  [
    "F04",
    "사전점검 추천",
    "/fat/prechecks",
    ws + "/fat/prechecks/candidates",
    tab("저장된 점검", "tab", "saved"),
    ws + "/fat/prechecks",
  ],
  ["F05", "FAT AI Agent", "/fat/assistant", null, ask("fat", "fat_failures")],
  [
    "O01",
    "공정실적관리",
    "/process/results",
    ws + "/process/results",
    tab("공정 계획", "tab", "plans"),
    ws + "/process/plans",
  ],
  [
    "O02",
    "공정 데이터 모니터링",
    "/process/monitoring",
    ws + "/equipment/observations",
    filter("설비 코드", "equipment_code", "EQ-7"),
  ],
  [
    "O03",
    "작업조건관리",
    "/process/conditions",
    ws + "/process/conditions",
    filter("공정 코드", "process_code", "WELD"),
  ],
  [
    "O04",
    "공정이력조회",
    "/process/history",
    ws + "/process/history",
    filter("LOT", "lot", "LOT-7"),
  ],
  [
    "O05",
    "공정데이터분석",
    "/process/analytics",
    ws + "/analytics/process",
    filter("공정 코드", "process_code", "WELD"),
  ],
  [
    "S01",
    "사용자 관리",
    "/system/users",
    "/api/users",
    filter("역할", "role", "buyer"),
  ],
  [
    "S02",
    "로그 관리",
    "/system/logs",
    ws + "/system/logs",
    tab("업무 로그", "kind", "operation"),
  ],
  [
    "S03",
    "알림 설정",
    "/system/notifications",
    ws + "/system/notifications",
    filter("활성 여부", "enabled", "true"),
  ],
  [
    "S04",
    "시스템 설정",
    "/system/settings",
    ws + "/system/settings",
    { button: "상태 새로고침" },
    ws + "/system/connections",
  ],
  [
    "M01",
    "품질기준 관리",
    "/master/quality",
    ws + "/master/quality",
    filter("시험 항목", "name", "판정"),
  ],
  [
    "M02",
    "작업표준 관리",
    "/master/standards",
    ws + "/master/standards",
    filter("승인 상태", "status", "approved"),
  ],
  [
    "M03",
    "코드 관리",
    "/master/codes",
    ws + "/master/codes",
    filter("코드 종류", "group", "item"),
  ],
  ["T01", "데이터 통합관리", "/data/integration", ws + "/data/sources", date],
  [
    "T02",
    "데이터 조회",
    "/data/search",
    ws + "/data/search",
    filter("LOT", "lot", "LOT-7"),
  ],
  [
    "T03",
    "데이터 시각화",
    "/data/visualization",
    ws + "/data/series",
    filter("집계 단위", "aggregation", "week"),
  ],
  [
    "T04",
    "데이터 다운로드",
    "/data/exports",
    ws + "/data/preview",
    tab(
      "FAT 시험 데이터 시험 항목·기준·판정 결과를 확인합니다. 이 데이터 선택",
      "area",
      "fat",
    ),
  ],
  [
    "T05",
    "AI 학습 데이터 관리",
    "/data/training",
    ws + "/data/training",
    filter("완료 여부", "status", "done"),
  ],
  ["A01", "통합 AI 질의", "/agents/query", null, ask("all", "purchase_delays")],
  [
    "A02",
    "생산/품질 분석",
    "/agents/analysis",
    null,
    ask("analysis", "quality_summary"),
  ],
  [
    "A03",
    "의사결정 지원",
    "/agents/decisions",
    ws + "/agents/decisions",
    filter("문제 유형 필터", "problem_type", "quality"),
  ],
  [
    "A04",
    "알림 및 추천",
    "/agents/recommendations",
    ws + "/agents/recommendations",
    filter("처리 상태", "status", "done"),
  ],
  [
    "A05",
    "사용자 질문이력",
    "/agents/history",
    ws + "/agents/questions",
    filter("질문 검색", "search", "납기"),
  ],
  [
    "K01",
    "생산성 KPI 조회",
    "/kpi/productivity",
    ws + "/kpi/productivity",
    filter("공정 코드", "process_code", "WELD"),
  ],
  [
    "K02",
    "품질 KPI 조회",
    "/kpi/quality",
    ws + "/kpi/quality",
    filter("품질 항목 코드", "item_code", "QC-7"),
  ],
  [
    "K03",
    "KPI 관리",
    "/kpi/settings",
    ws + "/kpi/targets",
    filter("공정 코드", "process_code", "WELD"),
  ],
];

it("matches the complete business-plan registry in order", () => {
  expect(
    navigation
      .flatMap((group) => group.items)
      .map(({ id, label, path }) => [id, label, path]),
  ).toEqual([["H01", "Summary", "/summary"], ...routes.map(([id, title, path]) => [id, title, path])]);
});

it.each(routes)(
  "%s %s opens %s and exercises its primary workflow after navigation",
  async (id, title, path, endpoint, action, actionEndpoint) => {
    setToken("session");
    const fetch = stubApi();
    const requested = (target: string, params: Record<string, string> = {}) =>
      waitFor(() =>
        expect(
          fetch.mock.calls.some(([url, init]) => {
            const { pathname, searchParams } = new URL(url, "http://localhost");
            return (
              pathname === target &&
              init.method === "GET" &&
              (init.headers as Record<string, string>).Authorization ===
                "Bearer session" &&
              Object.entries(params).every(
                ([name, value]) => searchParams.get(name) === value,
              )
            );
          }),
        ).toBe(true),
      );

    const group = navigation.find(({ items }) =>
      items.some((item) => item.id === id),
    )!;
    const browser = open("/__route_test_start");
    fireEvent.click(await screen.findByRole("button", { name: group.label }));
    const menu = within(screen.getByRole("navigation", { name: "업무 메뉴" }));
    const link = menu.getByRole("link", { name: title });
    expect(link.getAttribute("href")).toBe(path);
    fireEvent.click(link);
    expect(link.getAttribute("aria-current")).toBe("page");
    await main().findByRole("heading", { level: 1, name: title });
    if (endpoint) await requested(endpoint);
    fetch.mockClear();

    const filteredRequest =
      "control" in action
        ? { [action.key]: action.value }
        : actionEndpoint || !("key" in action) || !action.key || !action.value
          ? {}
          : { [action.key]: action.value };
    const updatedEndpoint = actionEndpoint ?? endpoint;

    async function submitQuestion() {
      if (!("ask" in action)) return;
      fireEvent.click(main().getByRole("button", { name: action.ask }));
      await main().findByText("조회 결과를 질문 이력에 저장했습니다.");
      const question = fetch.mock.calls.find(
        ([url, init]) =>
          url === ws + "/agents/questions" && init.method === "POST",
      );
      expect(JSON.parse(String(question?.[1].body))).toMatchObject({
        project_id: 7,
        area: action.area === "analysis" ? "all" : action.area,
        query_type: action.query,
      });
    }
    if ("control" in action) {
      fireEvent.change(main().getByLabelText(action.control, { exact: true }), {
        target: { value: action.value },
      });
      if (id === "O04")
        fireEvent.click(main().getByRole("button", { name: "LOT 추적" }));
      if (id === "T02")
        fireEvent.click(main().getByRole("button", { name: "자료 조회" }));
    } else if ("button" in action) {
      if (id === "Q05") {
        fireEvent.change(main().getByLabelText("프로젝트명"), {
          target: { value: project.name },
        });
        fireEvent.change(main().getByLabelText("고객사"), {
          target: { value: "테스트 고객" },
        });
        fireEvent.change(main().getByLabelText("산업군"), {
          target: { value: "자동차" },
        });
      }
      fireEvent.click(
        await main().findByRole("button", { name: action.button }),
      );
      if (action.result)
        await main().findByRole("button", { name: action.result });
    } else {
      await main().findByRole("option", { name: project.name });
      fireEvent.change(main().getByLabelText("프로젝트", { exact: true }), {
        target: { value: "7" },
      });
      fireEvent.change(
        main().getByLabelText(
          action.area === "analysis" ? "분석 지표" : "지원 질문",
          { exact: true },
        ),
        {
          target: { value: action.query },
        },
      );
      await submitQuestion();
    }
    if ("key" in action && action.key)
      expect(currentUrl().searchParams.get(action.key)).toBe(action.value);
    if (updatedEndpoint && !("button" in action && action.result)) {
      await requested(updatedEndpoint, filteredRequest);
    }

    const reloadUrl = currentUrl();
    browser.unmount();
    fetch.mockClear();
    open(reloadUrl.pathname + reloadUrl.search);
    await screen.findByRole("main");
    await main().findByRole("heading", { level: 1, name: title });
    if (updatedEndpoint) await requested(updatedEndpoint, filteredRequest);
    if ("ask" in action) {
      expect(
        (
          main().getByLabelText(
            action.area === "analysis" ? "분석 지표" : "지원 질문",
            { exact: true },
          ) as HTMLSelectElement
        ).value,
      ).toBe(action.query);
      await submitQuestion();
    }
    expect(main().queryByRole("alert")).toBeNull();
  },
);

it.each([
  ["/projects/7", project.name, "/api/platform/projects/7", "구매 · 입고"],
  ["/quotes/7", "견적 v1 · " + project.name, "/api/quotes/7", "저장"],
  ["/models", "AI 학습 데이터 관리", "/api/models/dataset", "모델 재학습"],
  [
    "/purchases?needed_on=2026-12-01",
    "구매 · 입고",
    "/api/platform/purchases?needed_on=2026-12-01",
    "새로고침",
  ],
  [
    "/fat?result=FAIL",
    "FAT · 품질",
    "/api/platform/fat-results?result=FAIL",
    "새로고침",
  ],
  ["/users", "계정 · 권한", "/api/users", "계정 등록"],
  ["/audit", "보안 이력", "/api/security-audit", "새로고침"],
])(
  "preserves the %s legacy deep link",
  async (path, title, endpoint, action) => {
    setToken("session");
    const fetch = stubApi();
    open(path);
    await screen.findByRole("main");
    await main().findByRole("heading", { level: 1, name: title });
    await main().findByRole(path.startsWith("/projects/") ? "tab" : "button", {
      name: action,
    });
    expect(
      fetch.mock.calls.some(
        ([url]) => url === endpoint || url.startsWith(endpoint + "?"),
      ),
    ).toBe(true);
  },
);

it.each([
  "/system/users",
  "/system/logs",
  "/system/notifications",
  "/system/settings",
  "/estimating/predictions",
  "/data/training",
  "/kpi/settings",
])(
  "blocks a viewer from opening the restricted URL %s before the screen contacts its API",
  async (path) => {
    setToken("session");
    const fetch = stubApi("viewer");
    open(path);
    await screen.findByRole("main");
    expect((await main().findByRole("alert")).textContent).toContain(
      "접근할 권한이 없습니다",
    );
    expect(
      fetch.mock.calls
        .map(([url]) => url)
        .filter((url) => !url.startsWith("/api/auth/")),
    ).toEqual([ws + "/ui-preferences"]);
  },
);

it("returns to login and clears the token after a business API returns 401", async () => {
  setToken("expired");
  const fetch = stubApi("admin", (url) =>
    url.pathname === ws + "/analytics/production/workbench"
      ? { status: 401, body: { error: { message: "만료된 토큰" } } }
      : undefined,
  );
  open("/dashboard/production?start=" + planDate);
  await screen.findByRole("button", { name: "로그인" });
  expect(
    screen.getByText("세션이 만료되었습니다. 다시 로그인하세요."),
  ).toBeTruthy();
  expect(hasToken()).toBe(false);
  expect(sessionStorage.getItem("acos.session")).toBeNull();
  expect(currentUrl().searchParams.get("start")).toBe(planDate);
  expect(
    fetch.mock.calls.find(([url]) =>
      url.startsWith(ws + "/analytics/production/workbench"),
    )?.[1].headers,
  ).toEqual({ Authorization: "Bearer expired" });
});

it("keeps a rejected settings submission and retries with its original version", async () => {
  setToken("session");
  let saves = 0;
  const fetch = stubApi("admin", (url, init) => {
    if (url.pathname !== ws + "/system/settings" || init.method !== "PUT")
      return;
    saves++;
    return saves === 1
      ? { status: 422, body: { error: { message: "검증 실패" } } }
      : { status: 200, body: { ...settings, version: 2 } };
  });
  open("/system/settings");
  await screen.findByRole("main");
  const input = (await main().findByLabelText(
    "설비 미확인 기준 (분)",
  )) as HTMLInputElement;
  fireEvent.change(input, { target: { value: "45" } });
  fireEvent.click(main().getByRole("button", { name: "저장" }));
  expect((await main().findByRole("alert")).textContent).toBe("검증 실패");
  expect(input.value).toBe("45");
  fireEvent.click(main().getByRole("button", { name: "저장" }));
  await main().findByText("설정을 저장했습니다.");
  const submissions = fetch.mock.calls
    .filter(([, init]) => init.method === "PUT")
    .map(([, init]) => JSON.parse(String(init.body)));
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toMatchObject({
    version: 1,
    values: { equipment_stale_minutes: 45 },
  });
  expect(submissions[1]).toEqual(submissions[0]);
});

it("reloads a conflicted KPI definition and preserves the draft when applying the latest version", async () => {
  setToken("session");
  let version = 1;
  const definition = {
    id: 2,
    key: "hours",
    name: "작업 공수",
    formula_key: "actual_hours",
    direction: "lower",
    unit: "h",
    active: true,
  };
  const catalogUrl = ws + "/kpi/definitions";
  const fetch = stubApi("admin", (url, init) => {
    if (url.pathname === catalogUrl) {
      return {
        status: 200,
        body: {
          items: [
            {
              ...definition,
              version,
              name: version > 1 ? "동료의 명칭" : definition.name,
            },
          ],
          formulas: [
            {
              key: "actual_hours",
              unit: "h",
              label: "실적 공수",
              domain: "productivity",
            },
          ],
        },
      };
    }
    if (url.pathname !== catalogUrl + "/2" || init.method !== "PUT") return;
    const draft = JSON.parse(String(init.body));
    if (draft.version === 1) {
      version = 2;
      return {
        status: 409,
        body: { error: { message: "지표가 변경되었습니다." } },
      };
    }
    return { status: 200, body: draft };
  });
  open("/kpi/settings");
  await screen.findByRole("main");
  fireEvent.click(await main().findByRole("button", { name: "지표 수정" }));
  const input = main().getByLabelText("지표명") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "내 입력 명칭" } });
  fetch.mockClear();
  fireEvent.click(main().getByRole("button", { name: "지표 저장" }));
  expect((await main().findByRole("alert")).textContent).toBe(
    "지표가 변경되었습니다.",
  );
  const applyLatest = await main().findByRole("button", {
    name: "입력 유지하고 최신 버전 2 적용",
  });
  expect(
    fetch.mock.calls.some(
      ([url, init]) => url === catalogUrl && init.method === "GET",
    ),
  ).toBe(true);
  expect(input.value).toBe("내 입력 명칭");
  fireEvent.click(applyLatest);
  fireEvent.click(main().getByRole("button", { name: "지표 저장" }));
  await waitFor(() => expect(main().queryByLabelText("지표명")).toBeNull());
  const edits = fetch.mock.calls.filter(
    ([url, init]) => url === catalogUrl + "/2" && init.method === "PUT",
  );
  expect(edits.map(([, init]) => JSON.parse(String(init.body)))).toEqual([
    expect.objectContaining({ name: "내 입력 명칭", version: 1 }),
    expect.objectContaining({ name: "내 입력 명칭", version: 2 }),
  ]);
});
