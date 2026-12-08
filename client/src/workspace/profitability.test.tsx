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
import { Profitability } from "../pages/estimating/profitability";
const base = {
  project_id: 1,
  quote_id: 11,
  project_code: "P1",
  name: "적자 프로젝트",
  prediction_id: 9,
  prediction_state: "current",
  model_version: 3,
  model_stage: "real",
  cost_pred: 80,
  actual_cost: 120,
  cost_error: -1 / 3,
  days_pred: 8,
  actual_days: 10,
  requested_days: 9,
  actual_over_days: 1,
  actual_margin: -0.2,
  expected_margin: 0.2,
  target_margin: 0.1,
  revenue: 100,
  revenue_basis: "계약금액",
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
  vi.unstubAllGlobals();
});
function setup(fail = false) {
  let broken = fail;
  const fetcher = vi.fn(async (path: string) => {
    if (path.includes("prediction-vs-actual") && broken)
      return {
        ok: false,
        status: 503,
        json: async () => ({ error: { message: "정산 자료 조회 오류" } }),
      };
    let body: unknown = {};
    if (path.includes("/codes")) body = { industry: ["자동차"] };
    if (path.includes("/profitability?"))
      body = {
        target_margin: 0.1,
        rows: [
          {
            group: "자동차",
            quotes: 3,
            predicted: 2,
            amount: 1000,
            avg_margin: 0.05,
          },
        ],
      };
    if (path.includes("risky-quotes"))
      body = [
        {
          quote_id: 11,
          project_id: 1,
          project_code: "P1",
          name: "적자 프로젝트",
          risk: "위험",
          margin: -0.2,
          delivery_over_days: 1,
          reasons: ["예상 적자"],
          model_stage: "real",
          model_version: 3,
        },
      ];
    if (path.includes("prediction-vs-actual"))
      body = [
        base,
        {
          ...base,
          project_id: 2,
          quote_id: 12,
          project_code: "P2",
          name: "정산 원가 영",
          actual_cost: 0,
          actual_margin: 1,
          cost_error: null,
        },
        {
          ...base,
          project_id: 3,
          quote_id: 13,
          project_code: "P3",
          name: "자료 부족",
          prediction_state: "stale",
          cost_pred: null,
          days_pred: null,
          actual_cost: null,
          actual_days: null,
          actual_margin: null,
          revenue: null,
          requested_days: null,
        },
      ];
    return { ok: true, json: async () => body };
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter
      initialEntries={["/estimating/profitability?start=2026-01-01"]}
    >
      <Profitability />
    </MemoryRouter>,
  );
  return {
    fetcher,
    recover: () => {
      broken = false;
    },
  };
}
it("drills from summary cards into actual comparisons without treating zero as missing", async () => {
  setup();
  await screen.findByRole("button", { name: /^판단 자료 부족 1건/ });
  expect(
    screen.queryByRole("checkbox", { name: "가상 데이터 포함" }),
  ).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /^원가 초과 1건/ }));
  expect(screen.getByText("+40원")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "정산 원가 영" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "차이 분석하기" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getAllByRole("img")).toHaveLength(3);
  expect(dialog.getByRole("cell", {name: "-20 %"})).toBeTruthy();
  expect(
    dialog.getByRole("link", { name: "근거 예측 확인" }).getAttribute("href"),
  ).toBe("/estimating/predictions?quote_id=11&run=9");
  await userEvent.click(screen.getByRole("button", { name: "작업 상세 닫기" }));
  await userEvent.click(
    screen.getByRole("button", { name: /^판단 자료 부족 1건/ }),
  );
  expect(screen.getByRole("button", { name: "자료 부족" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "정산 원가 영" })).toBeNull();
});
it("opens industry groups with the current date scope and separates risk evidence", async () => {
  const { fetcher } = setup();
  await userEvent.click(
    await screen.findByRole("button", { name: "위험 근거 확인" }),
  );
  expect(
    within(screen.getByRole("dialog")).getByText("예상 적자"),
  ).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "작업 상세 닫기" }));
  await userEvent.click(
    screen.getByRole("button", { name: "수익 구조 살펴보기" }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "이 산업군 프로젝트 분석" }),
  );
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) =>
          url.includes("prediction-vs-actual") &&
          url.includes("start=2026-01-01") &&
          url.includes("industry="),
      ),
    ).toBe(true),
  );
  expect(
    screen
      .getByRole("button", { name: "예상과 실제 비교" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
});
it("shows a load failure instead of zero risk and recovers on retry", async () => {
  const { recover } = setup(true);
  await screen.findByText("정산 자료 조회 오류");
  expect(screen.queryByRole("button", { name: /^원가 초과 0건/ })).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "예상과 실제 비교" }),
  );
  expect(screen.getByText(/분석 자료를 불러오지 못했습니다/)).toBeTruthy();
  recover();
  await userEvent.click(
    screen.getByRole("button", { name: "분석 자료 다시 불러오기" }),
  );
  await screen.findByRole("button", { name: /^원가 초과 1건/ });
  expect(screen.queryByText("정산 자료 조회 오류")).toBeNull();
});
