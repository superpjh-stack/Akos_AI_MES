import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Dashboard } from "../pages/dashboard";
const page = { items: [], total: 0, page: 1, page_size: 25 };
const task = {
  id: 10,
  project_id: 1,
  project_code: "P-01",
  project_name: "조립 설비",
  process_code: "ASSEMBLY",
  operator: "김담당",
  equipment_code: null,
  part_code: null,
  due_on: "2026-01-01",
  planned_quantity: 5,
  planned_hours: 0,
  completed: 2,
  remaining: 3,
  unit: "EA",
  status: "overdue",
  late_days: 9,
  is_synthetic: false,
};
function Location() {
  return <output aria-label="현재 URL">{useLocation().search}</output>;
}
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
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
function setup(
  writable = true,
  entry = "/dashboard/production?start=2026-01-10&end=2026-01-10",
  failSave = false,
) {
  let saved = false,
    failed = failSave;
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const url = new URL(path, "http://test");
    let body: unknown = page;
    if (init?.method === "POST") {
      if (failed) {
        failed = false;
        return {
          ok: false,
          status: 422,
          json: async () => ({ error: { message: "입력 내용을 확인하세요" } }),
        };
      }
      saved = true;
      body = { id: 20 };
    } else if (url.pathname.includes("/analytics/production/workbench")) {
      const updated = {
        ...task,
        ...(saved ? { completed: 5, remaining: 0, status: "complete" } : {}),
      };
      body = {
        as_of: "2026-01-10T12:00:00+09:00",
        cutoff: "2026-01-10",
        summary: {
          overdue: saved ? 0 : 1,
          due: 0,
          open: saved ? 0 : 1,
          recorded_results: saved ? 1 : 0,
          actual_hours: saved ? 0 : null,
          registered_plans: 1,
          registered_results: saved ? 2 : 1,
        },
        tasks: { ...page, items: saved ? [] : [updated], total: saved ? 0 : 1 },
        activity: page,
        groups: [
          {
            project_id: 1,
            project_code: "P-01",
            project_name: "조립 설비",
            process_code: "ASSEMBLY",
            unit: "EA",
            planned: 5,
            completed: saved ? 3 : null,
            progress_percent: saved ? 100 : 40,
            delayed_plans: 0,
            actual_hours: saved ? 0 : null,
            synthetic_count: 0,
          },
        ],
        process_choices: ["ASSEMBLY", "CUT"],
        selected_task: url.searchParams.has("task_id") ? updated : null,
        linked_activity: [],
        linked_total: saved ? 2 : 1,
      };
    } else if (url.pathname === "/api/platform/projects")
      body = [
        { id: 1, project_code: "P-01", name: "조립 설비", is_synthetic: false },
      ];
    else if (url.pathname.endsWith("/references/plans"))
      body = {
        ...page,
        total: 1,
        items: [
          { id: 10, label: "계획 #10", process_code: "ASSEMBLY", unit: "EA" },
        ],
      };
    return { ok: true, json: async () => body };
  });
  vi.stubGlobal("fetch", fetch);
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Dashboard domain="production" canCreate={writable} />
      <Location />
    </MemoryRouter>,
  );
  return fetch;
}
it("opens delayed work, preserves a rejected draft, saves a linked result and refreshes its remaining quantity", async () => {
  const fetch = setup(true, undefined, true);
  await userEvent.click(
    await screen.findByRole("button", { name: /기한 경과 9일/ }),
  );
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("남은 수량 3 EA")).toBeTruthy();
  await userEvent.click(
    within(dialog).getByRole("button", { name: "이 계획에 실적 입력" }),
  );
  const form = screen.getByRole("form", { name: "작업 실적 편집" });
  expect(
    (within(form).getByLabelText("공정 코드") as HTMLInputElement).value,
  ).toBe("ASSEMBLY");
  expect((within(form).getByLabelText("단위") as HTMLInputElement).value).toBe(
    "EA",
  );
  for (const [label, value] of [
    ["완료 수량", "3"],
    ["실적 공수 (h)", "0"],
    ["시작 시각 (서울)", "2026-01-10T09:00:00"],
    ["종료 시각 (서울)", "2026-01-10T10:00:00"],
  ])
    fireEvent.change(within(form).getByLabelText(label), { target: { value } });
  await userEvent.click(within(form).getByRole("button", { name: "저장" }));
  await screen.findByText("입력 내용을 확인하세요");
  expect(
    (within(form).getByLabelText("완료 수량") as HTMLInputElement).value,
  ).toBe("3");
  await userEvent.click(within(form).getByRole("button", { name: "저장" }));
  await screen.findByText("남은 수량 0 EA");
  const posts = fetch.mock.calls.filter(([, init]) => init?.method === "POST");
  expect(posts).toHaveLength(2);
  expect(JSON.parse(posts[1][1]!.body as string)).toMatchObject({
    project_id: 1,
    plan_id: 10,
    quantity: "3",
    unit: "EA",
    hours: "0",
  });
  expect(screen.getByText("100 %")).toBeTruthy();
});
it("restores URL scope, filters via a real process choice, and keeps read-only actions unavailable", async () => {
  const fetch = setup(
    false,
    "/dashboard/production?start=2026-01-10&end=2026-01-10&project_id=1&page=2",
  );
  await screen.findByText("김담당");
  fireEvent.change(screen.getByLabelText("공정"), { target: { value: "CUT" } });
  await waitFor(() =>
    expect(
      fetch.mock.calls.some(
        ([u]) =>
          u.includes("process_code=CUT") &&
          u.includes("project_id=1") &&
          u.includes("page=1"),
      ),
    ).toBe(true),
  );
  await userEvent.click(screen.getByRole("button", { name: /기한 경과 9일/ }));
  const dialog = await screen.findByRole("dialog");
  expect(
    within(dialog).queryByRole("button", { name: "이 계획에 실적 입력" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "계획 등록" })).toBeNull();
  expect(screen.queryByRole("button", { name: "실적 입력" })).toBeNull();
  expect(screen.getByLabelText("현재 URL").textContent).toContain("task_id=10");
});
it("uses Seoul today defaults and lets summary cards open activity while preserving filters", async () => {
  const fetch = setup(true, "/dashboard/production");
  await screen.findByRole("button", { name: /기간 내 기록 공수/ });
  const query = new URL(
    fetch.mock.calls.find(([u]) => u.includes("/workbench"))![0],
    "http://test",
  ).searchParams;
  expect(query.get("start")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(query.get("end")).toBe(query.get("start"));
  await userEvent.click(
    screen.getByRole("button", { name: /기간 내 기록 공수/ }),
  );
  await screen.findByText("이 기간에 완료한 실적이 없습니다");
  expect(screen.getByLabelText("현재 URL").textContent).toContain(
    "view=activity",
  );
});
