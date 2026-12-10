import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import App from "../App";
import { setToken } from "../api";
import {
  DataChart,
  MetricCards,
  WorkspaceFilters,
} from "../components/workspace";
import { useWorkspaceFilters, workspaceRequest } from "./api";
import { navigation, visibleNavigation } from "../navigation";

it("preserves the business-plan group order with Summary and 44 business destinations", () => {
  expect(navigation.map((group) => group.id)).toEqual([
    "H",
    "D",
    "Q",
    "P",
    "F",
    "O",
    "S",
    "M",
    "T",
    "A",
    "K",
  ]);
  const screens = navigation.flatMap((group) => group.items);
  expect(screens).toHaveLength(45);
  expect(new Set(screens.map((screen) => screen.path)).size).toBe(45);
  expect(screens[0].label).toBe("Summary");
  expect(screens.at(-1)?.label).toBe("KPI 관리");
  expect(visibleNavigation("admin").flatMap((group) => group.items)).toEqual(
    screens,
  );
});

it("keeps restricted settings and quote screens out of viewer navigation", () => {
  const paths = visibleNavigation("viewer").flatMap((group) =>
    group.items.map((screen) => screen.path),
  );
  expect(paths).toContain("/dashboard/projects");
  expect(paths).not.toContain("/system/users");
  expect(paths).not.toContain("/estimating/profitability");
  expect(paths).not.toContain("/data/training");
  expect(visibleNavigation("invalid")).toEqual([]);
});

afterEach(() => {
  cleanup();
  setToken("");
  vi.unstubAllGlobals();
});

const account = {
  display_name: "테스트 사용자",
  role: "admin",
  role_label: "관리자",
};

function mockWorkspace(user = account) {
  const fetch = vi.fn(async (url: string) => ({
    ok: true,
    json: async () => {
      if (url === "/api/auth/me") return user;
      if (url === "/api/auth/login") return { token: "authenticated", user };
      if (url.startsWith("/api/workspace/analytics/projects"))
        return {
          as_of: "2026-12-05T09:00:00+09:00",
          summary: { active: 0, done: 0, overdue: 0, unknown: 0 },
          cutoff: "2026-01-10",
          metrics: [],
          series: {},
          rows: { items: [], total: 0, page: 1, page_size: 25 },
        };
      if (url.startsWith("/api/workspace/procurement/") || url.startsWith("/api/workspace/process/"))
        return { items: [], total: 0, page: 1, page_size: 25 };
      return [];
    },
  }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

it("expands and highlights an implemented direct route and contains drawer keyboard focus", async () => {
  setToken("session");
  mockWorkspace();
  render(
    <MemoryRouter initialEntries={["/dashboard/projects"]}>
      <App />
    </MemoryRouter>,
  );
  const group = await screen.findByRole("button", { name: "AI 대시보드" });
  const menu = screen.getByRole("navigation", { name: "업무 메뉴" });
  const selected = within(menu).getByRole("link", { name: "프로젝트현황분석" });
  expect(group.getAttribute("aria-expanded")).toBe("true");
  expect(selected.getAttribute("aria-current")).toBe("page");
  await userEvent.click(group);
  expect(group.getAttribute("aria-expanded")).toBe("false");
  expect(
    within(menu).queryByRole("link", { name: "프로젝트현황분석" }),
  ).toBeNull();
  const trigger = screen.getByRole("button", { name: "메뉴 열기" });
  await userEvent.click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  const drawer = screen.getByRole("dialog", { name: "업무 메뉴" });
  const brand = within(drawer).getByRole("link", { name: "AKOS AI" });
  expect(document.activeElement).toBe(brand);
  const last = within(drawer).getAllByRole("button").at(-1);
  await userEvent.tab({ shift: true });
  expect(document.activeElement).toBe(last);
  await userEvent.tab();
  expect(document.activeElement).toBe(brand);
  await userEvent.tab();
  expect(document.activeElement).toBe(
    within(drawer).getByRole("button", { name: "메뉴 닫기" }),
  );
  expect(trigger.closest("[inert]")).toBeTruthy();
  await userEvent.keyboard("{Escape}");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger);
  expect(trigger.closest("[inert]")).toBeNull();

  await userEvent.click(trigger);
  await userEvent.click(
    within(screen.getByRole("dialog", { name: "업무 메뉴" })).getByRole(
      "button",
      { name: "메뉴 닫기" },
    ),
  );
  expect(document.activeElement).toBe(trigger);
});

it("refuses a canonical restricted route without loading its API", async () => {
  setToken("session");
  const fetch = mockWorkspace({ ...account, role: "viewer" });
  render(
    <MemoryRouter initialEntries={["/system/users"]}>
      <App />
    </MemoryRouter>,
  );
  expect((await screen.findByRole("alert")).textContent).toContain(
    "권한이 없습니다",
  );
  expect(fetch.mock.calls.every(([url]) => url.startsWith("/api/auth/"))).toBe(
    true,
  );
});

it("opens the requested canonical route with its search after login", async () => {
  const fetch = mockWorkspace();
  render(
    <MemoryRouter initialEntries={["/procurement/orders?needed_on=2026-12-19"]}>
      <App />
    </MemoryRouter>,
  );
  await userEvent.type(await screen.findByLabelText("아이디"), "admin");
  await userEvent.type(screen.getByLabelText("비밀번호"), "example-password");
  await userEvent.click(screen.getByRole("button", { name: "로그인" }));
  expect(
    (await screen.findByRole("link", { name: "발주관리" })).getAttribute(
      "aria-current",
    ),
  ).toBe("page");
  expect(
    ((await screen.findByLabelText("필요일")) as HTMLInputElement).value,
  ).toBe("2026-12-19");
  expect(
    fetch.mock.calls.some(
      ([url]) =>
        url.startsWith("/api/workspace/procurement/orders?") &&
        new URL(url, "http://local").searchParams.get("needed_on") ===
          "2026-12-19",
    ),
  ).toBe(true);
});

it("uses the workspace query for date, project and pagination while preserving domain filters", async () => {
  function FiltersPage() {
    const filters = useWorkspaceFilters();
    const { search } = useLocation();
    return (
      <>
        <WorkspaceFilters {...filters} />
        <output>{search}</output>
      </>
    );
  }

  render(
    <MemoryRouter
      initialEntries={[
        "/dashboard/production?project_id=7&page=3&start=2026-12-01&stage=조립",
      ]}
    >
      <FiltersPage />
    </MemoryRouter>,
  );
  const query = () =>
    new URLSearchParams(screen.getByRole("status").textContent ?? "");
  expect((screen.getByLabelText("프로젝트 ID") as HTMLInputElement).value).toBe(
    "7",
  );
  expect((screen.getByLabelText("시작일") as HTMLInputElement).value).toBe(
    "2026-12-01",
  );
  fireEvent.change(screen.getByLabelText("종료일"), {
    target: { value: "2026-12-31" },
  });
  expect(query().get("end")).toBe("2026-12-31");
  expect(query().get("page")).toBe("1");
  expect(query().get("stage")).toBe("조립");
  await userEvent.click(screen.getByLabelText("가상 데이터 포함"));
  expect(query().get("include_synthetic")).toBe("true");
  await userEvent.click(screen.getByRole("button", { name: "초기화" }));
  expect([...query().entries()]).toEqual([["stage", "조립"]]);
  expect(
    (screen.getByLabelText("가상 데이터 포함") as HTMLInputElement).checked,
  ).toBe(false);
});

it("sends the encoded workspace query through the bearer-authenticated request", async () => {
  setToken("session");
  const fetch = mockWorkspace();
  await workspaceRequest("/example", {
    project_id: 7,
    page: 3,
    start: "2026-12-01",
    stage: "조립 & 가공",
    end: null,
  });
  expect(fetch).toHaveBeenCalledWith(
    "/api/workspace/example?project_id=7&page=3&start=2026-12-01&stage=%EC%A1%B0%EB%A6%BD+%26+%EA%B0%80%EA%B3%B5",
    expect.objectContaining({ headers: { Authorization: "Bearer session" } }),
  );
});

it("keeps actual zero visible and shows missing values and metric reasons", () => {
  render(
    <>
      <MetricCards
        metrics={[
          {
            key: "count",
            label: "완료",
            value: 0,
            unit: "건",
            formula: "완료 건수",
          },
          {
            key: "ratio",
            label: "진척률",
            value: null,
            unit: "%",
            formula: "실적 / 계획",
            unavailable_reason: "계획 수량 없음",
          },
        ]}
      />
      <DataChart
        points={[
          { label: "조립", value: 0 },
          { label: "가공", value: null },
        ]}
        unit="건"
      />
    </>,
  );
  expect(screen.getByText("계획 수량 없음")).toBeTruthy();
  expect(
    screen
      .getByRole("img", { name: /막대 차트/ })
      .querySelectorAll('rect[fill="currentColor"]'),
  ).toHaveLength(1);
  expect(
    screen.getByRole("img", { name: /막대 차트/ }).querySelector("g > title")
      ?.textContent,
  ).toBe("조립 · 0 건");
  const table = screen.getByRole("table", { name: "차트 원자료" });
  expect(
    within(within(table).getByRole("row", { name: "조립 0 건" })).getByText(
      "0 건",
    ),
  ).toBeTruthy();
  expect(
    within(within(table).getByRole("row", { name: "가공 미수집" })).getByText(
      "미수집",
    ),
  ).toBeTruthy();
});

it("places Summary first and provides searchable role-aware workflow links", async () => {
 setToken('session');
 mockWorkspace({...account,role:'viewer',role_label:'조회자'});
 render(<MemoryRouter initialEntries={['/summary']}><App /></MemoryRouter>);
 await screen.findByRole('heading',{level:1,name:'Summary'});
 const menu=screen.getByRole('navigation',{name:'업무 메뉴'});
 expect(within(menu).getAllByRole('link')[0].textContent).toBe('Summary');
 expect(within(menu).getByRole('link',{name:'Summary'}).getAttribute('aria-current')).toBe('page');
 const content=within(screen.getByRole('main'));
 expect(content.queryByRole('link',{name:'견적데이터관리'})).toBeNull();
 expect(content.queryByRole('link',{name:'사용자 관리'})).toBeNull();
 fireEvent.click(content.getByRole('button',{name:'발주·입고·납기 문제 확인'}));
 expect(content.getAllByRole('link',{name:'납기리스크분석'})[0].getAttribute('href')).toBe('/procurement/risks');
 fireEvent.change(content.getByLabelText('메뉴·업무 검색'),{target:{value:'LOT'}});
 expect(content.getAllByRole('link',{name:'자재이력조회'}).some(a=>a.getAttribute('href')==='/procurement/materials')).toBe(true);
 expect(content.getByText('입고 LOT와 공정 투입 이력을 연결해 자재의 사용처를 찾습니다.')).toBeTruthy();
});

it("keeps sample scope when moving from work plans through the sidebar", async () => {
  setToken("session");
  const fetch = mockWorkspace();
  render(<MemoryRouter initialEntries={["/process/results?project_id=415&include_synthetic=true&tab=plans&record_id=7"]}><App /></MemoryRouter>);
  const toggle = await screen.findByRole("checkbox", { name: "샘플 데이터 포함" });
  expect((toggle as HTMLInputElement).checked).toBe(true);
  const label = navigation.flatMap((g) => g.items).find((s) => s.path === "/process/conditions")!.label;
  const menu = screen.getByRole("navigation", { name: "업무 메뉴" });
  const link = within(menu).getByRole("link", { name: label });
  expect(link.getAttribute("href")).toBe("/process/conditions?include_synthetic=true&range=all&project_id=415");
  await userEvent.click(link);
  await screen.findByRole("heading", { name: "작업 대상과 적용기간 찾기" });
  expect((screen.getByRole("checkbox", { name: "샘플 데이터 포함" }) as HTMLInputElement).checked).toBe(true);
  expect(fetch.mock.calls.some(([url]) => url.includes("/process/conditions?") && url.includes("project_id=415") && url.includes("include_synthetic=true") && !url.includes("record_id="))).toBe(true);
});
