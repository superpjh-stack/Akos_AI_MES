import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { Dashboard } from "../pages/dashboard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("keeps the period while paging the project evidence and retains the library route", async () => {
  const fetcher = vi.fn(async (url: string) => {
    const page =
      new URL(url, "http://test").searchParams.get("page") === "2" ? 2 : 1;
    const row = {
      id: page,
      project_code: "PR-" + page,
      name: "조립 설비",
      progress: [],
      is_synthetic: false,
    };
    const data = url.includes("/analytics/projects")
      ? {
          summary: { active: 2, done: 0, overdue: 0, unknown: 2 },
          cutoff: "2026-01-10",
          metrics: [],
          series: {},
          as_of: "2026-01-10T12:00:00Z",
          synthetic_count: 0,
          evidence: [],
          evidence_total: 2,
          rows: { items: [row], total: 2, page, page_size: 1 },
        }
      : { items: [], total: 0, page: 1, page_size: 25 };
    return { ok: true, json: async () => data };
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter
      initialEntries={["/dashboard/projects?start=2026-01-10&page_size=1"]}
    >
      <Dashboard domain="projects" canCreate />
    </MemoryRouter>,
  );
  expect(
    (await screen.findByRole("link", { name: "자료실" })).getAttribute("href"),
  ).toBe("/projects/1?tab=documents");
  await userEvent.click(screen.getByRole("button", { name: "다음" }));
  await screen.findByText(/PR-2/);
  expect(
    fetcher.mock.calls.some(
      ([url]) => url.includes("start=2026-01-10") && url.includes("page=2"),
    ),
  ).toBe(true);
  expect(screen.queryByRole("columnheader", { name: "실제 원가" })).toBeNull();
});

function mountReport(
  domain: "production" | "quality" | "equipment",
  extra: object,
) {
  const report = {
    as_of: "2026-01-10T16:00:00Z",
    filters: { include_synthetic: true },
    synthetic_count: 2,
    cutoff: "2026-01-10",
    summary: {
      total: 0,
      failed: 0,
      passed: 0,
      stopped: 0,
      unknown: 1,
      running: 0,
      idle: 0,
    },
    metrics: [],
    series: {},
    evidence_total: 1,
    ...extra,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url.includes("/analytics/")
          ? report
          : { items: [], total: 0, page: 1, page_size: 25 },
    })),
  );
  render(
    <MemoryRouter
      initialEntries={["/dashboard/" + domain + "?include_synthetic=true"]}
    >
      <Dashboard domain={domain} />
    </MemoryRouter>,
  );
}
it("shows unknown current equipment separately from its historical recorded state and hours", async () => {
  mountReport("equipment", {
    synthetic_equipment: 0,
    stale_minutes: 12,
    equipment: {
      items: [
        {
          equipment_code: "CUTTER",
          equipment_name: "절단기",
          project_id: 2,
          state: "running",
          current_state: "unknown",
          observed_at: "2026-01-10T15:00:00Z",
          stale: true,
        },
      ],
      total: 1,
      page: 1,
      page_size: 25,
    },
    rows: {
      page: 1,
      page_size: 25,
      total: 1,
      items: [
        {
          id: 7,
          project_id: 2,
          equipment_code: "CUTTER",
          state: "running",
          observed_at: "2026-01-10T15:00:00Z",
          source: "manual",
          recorded_by: "담당자",
          work_hours: 0,
        },
      ],
    },
    evidence: [{ id: 7, href: "/process/monitoring?view=history&record_id=7" }],
  });
  expect(
    await screen.findByText("미확인", { selector: "span.production-status" }),
  ).toBeTruthy();
  expect(screen.getByText("12분 초과 · 마지막 관측 가동")).toBeTruthy();
  expect(screen.getByText("0 h")).toBeTruthy();
  expect(screen.getByText("수동 관측 · 담당자")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "CUTTER · #7" }).getAttribute("href"),
  ).toContain("record_id=7");
});

it("plots first and final pass bars on the same percentage scale", async () => {
  mountReport("quality", {
    series: {
      first_pass_rate: [{ label: "2026-01-10", value: 10 }],
      final_pass_rate: [{ label: "2026-01-10", value: 100 }],
      final_failures: [],
    },
    rows: { items: [], total: 0, page: 1, page_size: 25 },
  });
  const charts = await screen.findAllByRole("img", { name: /막대 차트 \(%\)/ });
  const heights = charts.map((chart) =>
    Number(
      chart.querySelector('rect[fill="currentColor"]')?.getAttribute("height"),
    ),
  );
  expect(heights[1]).toBeGreaterThan(0);
  expect(heights[0] / heights[1]).toBeCloseTo(0.1);
});

const dashboardCases = [
  { domain: "quality", fields: [["시험 항목 코드", "item_code", "IO"]] },
  {
    domain: "equipment",
    fields: [
      ["설비 코드", "equipment_code", "CNC"],
      ["공정 코드", "process_code", "CUT"],
      ["설비 현재 상태", "state", "running"],
    ],
  },
  {
    domain: "projects",
    fields: [
      ["고객명", "customer", "고객 A"],
      ["프로젝트 상태", "status", "active"],
      ["납기 위험도", "risk", "overdue"],
    ],
  },
] as const;

function Location() {
  return <output aria-label="현재 URL">{useLocation().search}</output>;
}

it.each(dashboardCases)(
  "restores the $domain business filters and resets both page positions",
  async ({ domain, fields }) => {
    const calls: URL[] = [];
    vi.stubGlobal("fetch", async (path: string) => {
      calls.push(new URL(path, "http://test"));
      return { ok: true, json: async () => null };
    });
    const view = (entry: string) =>
      render(
        <MemoryRouter initialEntries={[entry]}>
          <Dashboard domain={domain} />
          <Location />
        </MemoryRouter>,
      );
    const initial = view("/?page=3&equipment_page=2&page_size=1");
    for (const [label, , value] of fields)
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.change(screen.getByLabelText("시작일"), {
      target: { value: "2026-01-01" },
    });
    const saved = screen.getByLabelText("현재 URL").textContent!;
    initial.unmount();
    calls.length = 0;
    view("/" + saved);
    await waitFor(() => {
      const url = calls.find((call) =>
        call.pathname.endsWith("/analytics/" + domain + "/workbench"),
      );
      expect(url?.searchParams.get("start")).toBe("2026-01-01");
      expect(url?.searchParams.get("page")).toBe("1");
      if (domain === "equipment")
        expect(url?.searchParams.get("equipment_page")).toBe("1");
      for (const [label, key, value] of fields) {
        expect(url?.searchParams.get(key)).toBe(value);
        expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe(
          value,
        );
      }
    });
  },
);
