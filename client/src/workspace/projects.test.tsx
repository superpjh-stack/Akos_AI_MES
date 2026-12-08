import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Dashboard } from "../pages/dashboard";
const empty = { items: [], total: 0, page: 1, page_size: 25 };
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function setup(costs = true) {
  const row = {
    id: 7,
    project_id: 7,
    project_code: "P7",
    name: "자동화 설비",
    customer: "고객 A",
    status: "active",
    risk: "overdue",
    due_on: "2026-01-02",
    delivered_date: null,
    is_synthetic: true,
    chains: 1,
    final_pass_rate: 0,
    progress: [
      {
        project_id: 7,
        process_code: "CUT",
        unit: "EA",
        planned: 5,
        completed: null,
        progress_percent: 0,
        delayed_plans: 1,
      },
      {
        project_id: 7,
        process_code: "CUT",
        unit: "kg",
        planned: null,
        completed: 3,
        progress_percent: null,
        delayed_plans: 0,
      },
    ],
    ...(costs ? { budget_cost: 0, actual_cost: null } : {}),
  };
  const fetcher = vi.fn(async (path: string) => ({
    ok: true,
    json: async () =>
      path.includes("/projects/workbench")
        ? {
            as_of: "2026-01-10T09:00:00Z",
            cutoff: "2026-01-10",
            summary: { active: 1, done: 0, overdue: 1, unknown: 0 },
            series: {},
            rows: { ...empty, items: [row], total: 30 },
            metrics: [],
          }
        : empty,
  }));
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter
      initialEntries={[
        "/dashboard/projects?start=2026-01-01&end=2026-01-10&customer=고객+A&include_synthetic=true",
      ]}
    >
      <Dashboard domain="projects" canCreate={costs} />
    </MemoryRouter>,
  );
  return fetcher;
}
it("opens project details with separate units, true zero costs and scoped workflow links", async () => {
  setup();
  await userEvent.click(
    await screen.findByRole("button", { name: "상세 보기" }),
  );
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("0원")).toBeTruthy();
  expect(dialog.getByText("CUT · EA")).toBeTruthy();
  expect(dialog.getByText("CUT · kg")).toBeTruthy();
  expect(
    dialog
      .getByRole("progressbar", { name: "CUT EA 진척률" })
      .getAttribute("value"),
  ).toBe("0");
  expect(
    dialog.queryByRole("progressbar", { name: "CUT kg 진척률" }),
  ).toBeNull();
  const link = new URL(
    dialog.getByRole("link", { name: "생산현황" }).getAttribute("href")!,
    "http://test",
  );
  expect(link.searchParams.get("project_id")).toBe("7");
  expect(link.searchParams.get("start")).toBe("2026-01-01");
  expect(link.searchParams.get("include_synthetic")).toBe("true");
  expect(
    dialog.getByRole("link", { name: "자료실" }).getAttribute("href"),
  ).toBe("/projects/7?tab=documents");
});
it("keeps filters when paging, resets competing summary filters and hides protected costs", async () => {
  const fetcher = setup(false);
  await screen.findByRole("button", { name: "상세 보기" });
  await userEvent.click(screen.getByRole("button", { name: "다음" }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) => url.includes("page=2") && url.includes("customer="),
      ),
    ).toBe(true),
  );
  await userEvent.click(screen.getByRole("button", { name: /^완료 0건/ }));
  await userEvent.click(screen.getByRole("button", { name: /^납기 초과 1건/ }));
  await waitFor(() => {
    const url = fetcher.mock.calls.at(-1)![0];
    expect(url).toContain("risk=overdue");
    expect(url).not.toContain("status=done");
    expect(url).toContain("page=1");
  });
  await userEvent.click(screen.getByRole("button", { name: "상세 보기" }));
  expect(
    within(screen.getByRole("dialog")).queryByRole("heading", { name: "원가" }),
  ).toBeNull();
  expect(screen.queryByRole("link", { name: "프로젝트 등록" })).toBeNull();
});
