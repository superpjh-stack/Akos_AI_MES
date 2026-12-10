import {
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
const first = {
  id: 1,
  project_id: 7,
  project_code: "P7",
  item_code: "IO",
  standard: "기준 1",
  product_code: null,
  tested_on: "2026-01-10",
  result: "FAIL",
  issue: "간섭",
  action: "",
  recorded_by: "품질 담당",
  previous_id: null,
  retest_count: 0,
  is_latest: false,
  is_synthetic: true,
};
const latest = {
  ...first,
  id: 2,
  tested_on: "2026-01-11",
  previous_id: 1,
  retest_count: 1,
  is_latest: true,
  action: "보정",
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
  vi.unstubAllGlobals();
});
function setup(writable = true, historical = false) {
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
          json: async () => ({ error: { message: "조치를 확인하세요" } }),
        };
      }
      saved = true;
      return { ok: true, json: async () => ({ id: 3 }) };
    }
    const row = {
      ...latest,
      root_id: 1,
      project_name: "자동화 설비",
      first_day: first.tested_on,
      first_result: "FAIL",
      final_result: "FAIL",
      retests: 1,
      history: [first, { ...latest, is_latest: !historical }],
    };
    const body = url.pathname.endsWith("/quality/workbench")
      ? {
          as_of: "2026-01-12T09:00:00Z",
          cutoff: "2026-01-12",
          summary: { total: 1, failed: saved ? 0 : 1, passed: saved ? 1 : 0 },
          metrics: [
            {
              key: "first_pass_rate",
              label: "초회 합격률",
              value: 0,
              numerator: 0,
              denominator: 1,
            },
            {
              key: "final_pass_rate",
              label: "최종 합격률",
              value: saved ? 100 : 0,
              numerator: saved ? 1 : 0,
              denominator: 1,
            },
          ],
          series: {},
          rows: { ...page, items: saved ? [] : [row], total: saved ? 0 : 30 },
        }
      : page;
    return { ok: true, json: async () => body };
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter
      initialEntries={[
        "/dashboard/quality?include_synthetic=true&project_id=7",
      ]}
    >
      <Dashboard domain="quality" canCreate={writable} />
    </MemoryRouter>,
  );
  return fetcher;
}
it("opens exact evidence, keeps failed input, retries and refreshes the quality summary", async () => {
  const fetcher = setup();
  await userEvent.click(
    await screen.findByRole("button", { name: /자동화 설비/ }),
  );
  const dialog = screen.getByRole("dialog");
  expect(
    within(dialog)
      .getByRole("link", { name: "원본 시험 #1" })
      .getAttribute("href"),
  ).toContain("record_id=1");
  expect(
    within(dialog)
      .getByRole("link", { name: "원본 시험 #2" })
      .getAttribute("href"),
  ).toContain("include_synthetic=true");
  await userEvent.click(
    within(dialog).getByRole("button", { name: "조치·재시험 결과 입력" }),
  );
  expect(
    screen.getByLabelText("시험 항목 코드", { selector: 'input[name="item"]' }),
  ).toHaveProperty("value", "IO");
  fireEvent.change(screen.getByLabelText("조치 내용"), {
    target: { value: "간섭 해소" },
  });
  await userEvent.click(screen.getByRole("button", { name: "시험 저장" }));
  await screen.findByText("조치를 확인하세요");
  expect(screen.getByLabelText("조치 내용")).toHaveProperty(
    "value",
    "간섭 해소",
  );
  await userEvent.click(screen.getByRole("button", { name: "시험 저장" }));
  await screen.findByText("100%");
  expect(screen.queryByRole("dialog")).toBeNull();
  const post = fetcher.mock.calls.find(([, init]) => init?.method === "POST")!;
  expect(post[0]).toBe("/api/platform/projects/7/fat");
  expect(JSON.parse(post[1]!.body as string)).toMatchObject({
    previous_id: 2,
    action: "간섭 해소",
    result: "PASS",
  });
});
it("hides writes for readers and preserves scope when switching result tabs", async () => {
  const fetcher = setup(false);
  await userEvent.click(
    await screen.findByRole("button", { name: /자동화 설비/ }),
  );
  expect(
    screen.queryByRole("button", { name: "조치·재시험 결과 입력" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "시험 기록 등록" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "작업 상세 닫기" }));
  await userEvent.click(screen.getByRole("button", { name: "전체 검사" }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) =>
          url.includes("result=all") &&
          url.includes("project_id=7") &&
          url.includes("include_synthetic=true"),
      ),
    ).toBe(true),
  );
});
it("does not offer another retest from a historical result with a newer successor", async () => {
  setup(true, true);
  await userEvent.click(
    await screen.findByRole("button", { name: /자동화 설비/ }),
  );
  expect(
    screen.queryByRole("button", { name: "조치·재시험 결과 입력" }),
  ).toBeNull();
  expect(screen.getByText(/이 검사 이후에 추가 시험/)).toBeTruthy();
});

it("pages the queue without dropping project and synthetic scope", async () => {
  const fetcher = setup(false);
  await screen.findByRole("button", { name: /자동화 설비/ });
  await userEvent.click(screen.getByRole("button", { name: "다음" }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) =>
          url.includes("page=2") &&
          url.includes("project_id=7") &&
          url.includes("include_synthetic=true"),
      ),
    ).toBe(true),
  );
});

it("preserves project, dates and test item when opening failure analysis", async () => {
  setup(false);
  fireEvent.change(await screen.findByLabelText("시작일"), { target: { value: "2026-01-01" } });
  fireEvent.change(screen.getByLabelText("종료일"), { target: { value: "2026-01-31" } });
  fireEvent.change(screen.getByLabelText("시험 항목 코드"), { target: { value: "IO" } });
  const link = await screen.findByRole("link", { name: "실패 원인 분석" });
  const url = new URL(link.getAttribute("href")!, "http://test");
  expect(url.pathname).toBe("/fat/failures");
  expect(Object.fromEntries(url.searchParams)).toEqual({ project_id: "7", start: "2026-01-01", end: "2026-01-31", include_synthetic: "true", item: "IO" });
});
