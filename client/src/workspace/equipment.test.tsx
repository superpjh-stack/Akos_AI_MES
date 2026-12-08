import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Dashboard } from "../pages/dashboard";
const page = { items: [], total: 0, page: 1, page_size: 25 };
const device = {
  equipment_code: "CNC",
  equipment_name: "절단기",
  project_id: 7,
  project_name: "설비 프로젝트",
  project_count: 1,
  observed_at: "2026-01-10T09:00:00Z",
  state: "running",
  current_state: "unknown",
  stale: true,
  source: "manual",
  is_synthetic: false,
};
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup(writable = true) {
  let saved = false,
    fail = true;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    const url = new URL(path, "http://test");
    if (init?.method === "POST") {
      if (fail) {
        fail = false;
        return {
          ok: false,
          status: 422,
          json: async () => ({ error: { message: "관측 시각을 확인하세요" } }),
        };
      }
      saved = true;
      return { ok: true, json: async () => ({ id: 3 }) };
    }
    let body: unknown = page;
    if (url.pathname.endsWith("/equipment/workbench"))
      body = {
        as_of: "2026-01-12T09:00:00Z",
        summary: {
          running: saved ? 1 : 0,
          stopped: 0,
          idle: 0,
          unknown: saved ? 0 : 1,
        },
        stale_minutes: 15,
        equipment: {
          ...page,
          total: 30,
          items: [
            {
              ...device,
              ...(saved ? { current_state: "running", stale: false } : {}),
            },
          ],
        },
        rows: page,
        evidence: [],
      };
    if (url.pathname.endsWith("/references/projects"))
      body = { ...page, total: 1, items: [{ id: 7, label: "설비 프로젝트" }] };
    if (url.pathname.endsWith("/references/equipment"))
      body = { ...page, total: 1, items: [{ id: "CNC", label: "절단기" }] };
    return { ok: true, json: async () => body };
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter
      initialEntries={[
        "/dashboard/equipment?project_id=7&start=2026-01-01&include_synthetic=true",
      ]}
    >
      <Dashboard domain="equipment" canCreate={writable} />
    </MemoryRouter>,
  );
  return fetcher;
}
it("prefills the selected equipment, preserves input after failure and refreshes after saving", async () => {
  const fetcher = setup();
  await userEvent.click(
    await screen.findByRole("button", { name: /절단기.*미확인/ }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "이 설비 상태 기록" }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText("대상 설비")).toHaveProperty("value", "CNC"),
  );
  fireEvent.change(screen.getByLabelText("관측 작업시간 (h)"), {
    target: { value: "0" },
  });
  await userEvent.click(screen.getByRole("button", { name: "저장" }));
  await screen.findByText("관측 시각을 확인하세요");
  expect(screen.getByLabelText("관측 작업시간 (h)")).toHaveProperty(
    "value",
    "0",
  );
  await userEvent.click(screen.getByRole("button", { name: "저장" }));
  await screen.findByText(/관측을 저장했습니다/);
  expect(screen.queryByRole("dialog")).toBeNull();
  await screen.findByRole("button", { name: /절단기.*가동/ });
  const post = fetcher.mock.calls.find(([, init]) => init?.method === "POST")!;
  expect(post[0]).toBe("/api/workspace/equipment/observations");
  expect(JSON.parse(post[1]!.body as string)).toMatchObject({
    project_id: 7,
    equipment_code: "CNC",
    state: "running",
    work_hours: 0,
    source: "manual",
  });
});
it("keeps scope while paging and resets device pages when choosing a state", async () => {
  const fetcher = setup(false);
  await screen.findByRole("button", { name: /절단기.*미확인/ });
  const nextButtons = screen.getAllByRole("button", { name: "다음" });
  await userEvent.click(nextButtons[0]);
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) =>
          url.includes("equipment_page=2") && url.includes("project_id=7"),
      ),
    ).toBe(true),
  );
  await userEvent.click(screen.getByRole("button", { name: /^정지 0대/ }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) =>
          url.includes("state=stopped") &&
          url.includes("equipment_page=1") &&
          url.includes("start=2026-01-01"),
      ),
    ).toBe(true),
  );
  expect(screen.queryByRole("button", { name: "상태 기록" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /절단기.*미확인/ }));
  await screen.findByRole("dialog");
  expect(
    within(screen.getByRole("dialog")).queryByRole("button", {
      name: "이 설비 상태 기록",
    }),
  ).toBeNull();
});
it("refreshes every thirty seconds and can pause automatic queries", async () => {
  const interval = vi.spyOn(window, "setInterval");
  const clear = vi.spyOn(window, "clearInterval");
  const fetcher = setup(false);
  await screen.findByRole("button", { name: /절단기.*미확인/ });
  const index = interval.mock.calls.findIndex(([, delay]) => delay === 30000);
  expect(index).toBeGreaterThanOrEqual(0);
  const before = fetcher.mock.calls.filter(([url]) =>
    url.includes("/equipment/workbench"),
  ).length;
  act(() => {
    (interval.mock.calls[index][0] as () => void)();
  });
  await waitFor(() =>
    expect(
      fetcher.mock.calls.filter(([url]) => url.includes("/equipment/workbench"))
        .length,
    ).toBeGreaterThan(before),
  );
  await userEvent.click(
    screen.getByRole("checkbox", { name: "30초 자동 조회" }),
  );
  expect(clear).toHaveBeenCalledWith(interval.mock.results[index].value);
});
