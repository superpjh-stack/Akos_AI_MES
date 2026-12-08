import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Quotes } from "../pages/business";
const page = { items: [], total: 0, page: 1, page_size: 25 };
const row = {
  id: 7,
  project_id: 1,
  project_code: "P1",
  name: "조립 라인",
  customer: "고객",
  version: 1,
  status: "confirmed",
  total_amount: 0,
  quote_date: "2026-01-10",
  prediction_stale: true,
  cost_pred: 100,
};
function Location() {
  return (
    <output aria-label="현재 위치">
      {useLocation().pathname + useLocation().search}
    </output>
  );
}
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
  let fail = true;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      if (fail) {
        fail = false;
        return {
          ok: false,
          status: 409,
          json: async () => ({ error: { message: "개정본 생성 실패" } }),
        };
      }
      return { ok: true, json: async () => ({ id: 8 }) };
    }
    const url = new URL(path, "http://test");
    let body: unknown = page;
    if (url.pathname === "/api/quotes")
      body = {
        ...page,
        items: [row],
        total: 30,
        summary: { total: 30, draft: 10, confirmed: 20 },
      };
    if (url.pathname === "/api/quotes/7")
      body = {
        ...row,
        project: {
          name: row.name,
          project_code: row.project_code,
          customer: row.customer,
          requested_days: 20,
        },
        totals: { total_amount: 0, formula_cost: 0 },
        delivery_days: 25,
        items: [],
        revisions: [row],
        prediction: {
          created_at: "2026-01-10T09:00:00Z",
          cost: { pred: 100 },
          days: { pred: 30 },
        },
      };
    return { ok: true, json: async () => body, blob: async () => new Blob() };
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter initialEntries={["/estimating/quotes?q=조립"]}>
      <Quotes writable={writable} />
      <Location />
    </MemoryRouter>,
  );
  return fetcher;
}
it("preserves search across status and page changes, and reviews stale predictions without confirming", async () => {
  const fetcher = setup();
  await screen.findByText("재예측 필요");
  expect(
    screen.queryByRole("checkbox", { name: "가상 데이터 포함" }),
  ).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /작성 중 10건/ }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) => url.includes("status=draft") && url.includes("q="),
      ),
    ).toBe(true),
  );
  await userEvent.click(screen.getByRole("button", { name: "다음" }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) => url.includes("page=2") && url.includes("status=draft"),
      ),
    ).toBe(true),
  );
  await userEvent.click(screen.getByRole("button", { name: "빠른 검토" }));
  const dialog = within(await screen.findByRole("dialog"));
  await dialog.findByText(/현재 저장된 견적과 이전 예측 입력이 다르거나/);
  expect(
    dialog.getByRole("link", { name: "다시 예측하기" }).getAttribute("href"),
  ).toBe("/estimating/predictions?quote_id=7");
  expect(dialog.queryByRole("button", { name: "견적 확정" })).toBeNull();
  await userEvent.click(dialog.getByRole("button", { name: "새 버전 작성" }));
  await dialog.findByText("개정본 생성 실패");
  await userEvent.click(dialog.getByRole("button", { name: "새 버전 작성" }));
  await waitFor(() =>
    expect(screen.getByLabelText("현재 위치").textContent).toBe("/quotes/8"),
  );
});
it("exports confirmed quotes and hides creation actions for read-only users", async () => {
  const createObjectURL = vi.fn(() => "blob:quote"),
    revokeObjectURL = vi.fn();
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL, revokeObjectURL }),
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const fetcher = setup(false);
  await userEvent.click(
    await screen.findByRole("button", { name: "Excel 출력" }),
  );
  await screen.findByText("확정된 견적서를 내려받았습니다.");
  expect(
    fetcher.mock.calls.some(([url]) => url === "/api/quotes/7/export"),
  ).toBe(true);
  expect(screen.queryByRole("link", { name: "새 견적 작성" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "빠른 검토" }));
  await within(screen.getByRole("dialog")).findByText("조립 라인 · v1");
  expect(screen.queryByRole("button", { name: "새 버전 작성" })).toBeNull();
});
