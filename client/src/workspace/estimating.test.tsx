import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import {
  PredictionWorkspace,
  QuoteAutomation,
  SimilarProjects,
} from "../pages/estimating";
import { difference } from "../pages/estimating/similar";
import { relativeResult } from "../pages/estimating/prediction-results";
import { setToken } from "../api";

const user = { role: "manager", username: "manager" };
const project = {
  name: "모터 라인",
  customer: "고객사",
  industry: "자동차",
  project_code: "P-MOTOR",
};
const items = [
  {
    name: "컨베이어",
    equipment_type: "컨베이어",
    quantity: 1,
    lines: [
      { category: "material", name: "모터", quantity: 1, unit_price: 100 },
    ],
  },
];
const totals = {
  total_amount: 110,
  formula_cost: 100,
  items_total: 110,
  nego_amount: 0,
  items: [],
};
const quote = {
  id: 77,
  version: 1,
  project_id: 9,
  status: "draft",
  project,
  items,
  totals,
  bom: { rows: 0, sheets: [] },
};
const choices = [quote, { ...quote, id: 102, version: 2 }].map((item) => ({
  ...item,
  ...project,
}));
const calls: Array<{ path: string; method: string; body?: any }> = [];
const replies: Record<string, any> = {};

beforeEach(() => {
  calls.length = 0;
  for (const key in replies) delete replies[key];
  setToken("test");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init: RequestInit = {}) => {
      const path = String(input);
      const method = init.method || "GET";
      const body =
        typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ path, method, body });
      const entry = replies[`${method} ${path}`];
      if (entry?.http)
        return {
          ok: false,
          status: entry.http,
          json: async () => ({ error: { message: entry.message } }),
        };
      let result = entry;
      if (
        result === undefined &&
        method === "GET" &&
        path.startsWith("/api/quotes?page=")
      )
        result = { items: choices, total: 202, page: 1, page_size: 5 };
      if (
        result === undefined &&
        method === "GET" &&
        /^\/api\/quotes\/\d+$/.test(path)
      )
        result = { ...quote, id: Number(path.split("/").at(-1)) };
      return {
        ok: true,
        status: 200,
        json: async () => result ?? null,
        blob: async () => new Blob(),
      };
    }),
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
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
  setToken("");
});

it("loads feature comparisons again when the saved baseline changes and searches beyond its first page", async () => {
  replies["GET /api/quotes/77/similar?include_synthetic=false"] = [
    {
      project_id: 8,
      quote_id: 80,
      project_code: "P-A",
      name: "후보 A",
      equipment_type: "컨베이어",
      similarity: 0.8,
      total_units: 5,
      avg_area_m2: 24,
      bom_rows: 12,
      actual_cost: 0,
      actual_days: null,
      closest: ["장비"],
      farthest: ["규모"],
      comparison: [
        {
          label: "장비",
          baseline: "컨베이어",
          candidate: "컨베이어",
          distance: 0,
        },
      ],
    },
  ];
  replies["GET /api/quotes/102/similar?include_synthetic=false"] = [
    {
      project_id: 17,
      quote_id: 81,
      project_code: "P-B",
      name: "후보 B",
      closest: [],
      farthest: [],
    },
  ];
  render(
    <MemoryRouter initialEntries={["/estimating/similar?quote_id=77"]}>
      <SimilarProjects />
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: /후보 A/ });
  expect(screen.getByText("0원")).toBeTruthy();
  expect(screen.queryByLabelText("견적 검색")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "견적 변경" }));
  await userEvent.click(
    within(screen.getByRole("navigation", { name: "결과 페이지" })).getByRole(
      "button",
      { name: "다음" },
    ),
  );
  await waitFor(() =>
    expect(calls.some((x) => x.path === "/api/quotes?page=2&page_size=5")).toBe(
      true,
    ),
  );
  await userEvent.type(screen.getByLabelText("견적 검색"), "motor");
  await waitFor(() =>
    expect(
      calls.some((x) => x.path.includes("page=1&page_size=5&q=motor")),
    ).toBe(true),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "견적 #102 선택" }),
  );
  await screen.findByRole("link", { name: /후보 B/ });
  expect(screen.queryByRole("link", { name: /후보 A/ })).toBeNull();
});

it("requires a saved quote for prediction and displays the unavailable model error", async () => {
  replies["GET /api/quotes/77/predictions"] = {
    items: [],
    saved_inputs: [{ key: "total_units", label: "대수", value: 1 }],
  };
  replies["POST /api/quotes/77/predict"] = {
    http: 409,
    message: "활성 모델을 먼저 학습하세요.",
  };
  render(
    <MemoryRouter>
      <PredictionWorkspace user={user} />
    </MemoryRouter>,
  );
  expect(
    (screen.getByRole("button", { name: "AI 예측 실행" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await userEvent.click(
    await screen.findByRole("button", { name: "견적 #77 선택" }),
  );
  await screen.findByText(/활성 모델이 없습니다. 모델 관리 담당자/);
  expect(
    (screen.getByRole("button", { name: "AI 예측 실행" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(calls.filter((x) => x.method === "POST")).toEqual([]);
});

it("previews the calculation, blocks unsaved approval and exports the confirmed saved quote", async () => {
  replies["GET /api/codes"] = {
    industry: ["자동차"],
    equipment_type: ["기타"],
  };
  replies["POST /api/quotes/calculate"] = totals;
  replies["POST /api/quotes"] = quote;
  replies["POST /api/quotes/77/confirm"] = {
    ...quote,
    status: "confirmed",
    confirmed_by: "manager",
  };
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:quote"),
      revokeObjectURL: vi.fn(),
    }),
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  render(
    <MemoryRouter>
      <QuoteAutomation user={user} />
    </MemoryRouter>,
  );
  await userEvent.type(screen.getByLabelText("프로젝트명"), project.name);
  await userEvent.type(screen.getByLabelText("고객사"), project.customer);
  await userEvent.selectOptions(screen.getByLabelText("산업군"), "자동차");
  await userEvent.click(screen.getByRole("button", { name: "품목 입력" }));
  await userEvent.click(screen.getByRole("button", { name: "품목 추가" }));
  await userEvent.click(screen.getByRole("button", { name: "내역 추가" }));
  await userEvent.type(screen.getByLabelText(/내역 1 품명/), "모터");
  await userEvent.click(screen.getByRole("button", { name: "자동 산출" }));
  await screen.findByText("견적 합계 110원");
  await userEvent.click(screen.getByRole("button", { name: "산출 검토" }));
  for (const name of ["견적 확정", "AI 예측 실행", "견적서 Excel"])
    expect(
      (screen.getByRole("button", { name }) as HTMLButtonElement).disabled,
    ).toBe(true);
  expect(calls.filter((x) => x.method === "POST").map((x) => x.path)).toEqual([
    "/api/quotes/calculate",
  ]);
  await userEvent.click(screen.getByRole("button", { name: "저장" }));
  await screen.findByRole("link", { name: "저장된 견적 #77" });
  expect(
    calls.find((x) => x.method === "POST" && x.path === "/api/quotes")?.body
      .items[0].lines[0].name,
  ).toBe("모터");
  await userEvent.click(screen.getByRole("button", { name: "견적 확정" }));
  await userEvent.click(
    screen.getByRole("button", { name: "이 금액으로 확정" }),
  );
  await screen.findByText("견적을 확정했습니다.");
  await userEvent.click(screen.getByRole("button", { name: "견적서 Excel" }));
  await waitFor(() =>
    expect(calls.some((x) => x.path === "/api/quotes/77/export")).toBe(true),
  );
});

it("compares at most three candidates, shows evidence and preserves the baseline for prediction", async () => {
  replies["GET /api/quotes/77/similar?include_synthetic=false"] = [
    1, 2, 3, 4,
  ].map((n) => ({
    project_id: n,
    quote_id: 200 + n,
    project_code: `C-${n}`,
    name: `사례 ${n}`,
    similarity: 0.8,
    closest: ["장비"],
    farthest: ["대수"],
    actual_cost: n === 1 ? 0 : null,
    is_synthetic: n === 3,
    comparison: [
      {
        key: "units",
        label: "대수",
        baseline: 1,
        candidate: n,
        distance: n === 4 ? null : n / 4,
      },
    ],
  }));
  render(
    <MemoryRouter initialEntries={["/estimating/similar?quote_id=77"]}>
      <SimilarProjects />
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: /사례 1/ });
  for (const n of [1, 2, 3, 4])
    await userEvent.click(
      screen.getByRole("button", { name: `사례 ${n} 비교 선택` }),
    );
  expect(screen.getByRole("status").textContent).toContain("최대 3개");
  const matrix = screen.getByRole("table", {
    name: "기준 견적과 선택 후보 비교",
  });
  expect(within(matrix).getAllByRole("columnheader")).toHaveLength(5);
  await userEvent.click(
    screen.getByRole("button", { name: "선택한 3개 비교하기" }),
  );
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "3. 기준 견적과 나란히 비교" }),
  );
  expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
  expect(within(matrix).getByText("0원")).toBeTruthy();
  expect(within(matrix).queryByText("사례 4")).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "사례 2 비교 해제" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "사례 4 비교 선택" }),
  );
  expect(
    within(
      screen.getByRole("table", { name: "기준 견적과 선택 후보 비교" }),
    ).getByText("산정 제외"),
  ).toBeTruthy();
  await userEvent.click(
    screen.getAllByRole("button", { name: "차이·근거 보기" })[0],
  );
  const dialog = within(screen.getByRole("dialog"));
  expect(
    dialog.getByRole("link", { name: "근거 견적 열기" }).getAttribute("href"),
  ).toBe("/quotes/201");
  expect(
    dialog.getByRole("link", { name: "관련 자료실" }).getAttribute("href"),
  ).toBe("/projects/1?tab=documents");
  await userEvent.click(screen.getByRole("button", { name: "작업 상세 닫기" }));
  expect(
    screen
      .getByRole("link", { name: "기준 견적으로 원가·납기 예측" })
      .getAttribute("href"),
  ).toBe("/estimating/predictions?quote_id=77");
  await userEvent.click(screen.getByRole("button", { name: "견적 변경" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "견적 #102 선택" }),
  );
  await screen.findByText("비교할 과거 사례가 없습니다");
  expect(
    screen.queryByRole("table", { name: "기준 견적과 선택 후보 비교" }),
  ).toBeNull();
});

it("guides initial selection and retries a failed candidate query without substituting an empty result", async () => {
  const first = render(
    <MemoryRouter>
      <SimilarProjects />
    </MemoryRouter>,
  );
  expect(screen.getByText("비교할 견적을 먼저 선택하세요")).toBeTruthy();
  expect(calls.some((c) => c.path.includes("/similar?"))).toBe(false);
  first.unmount();
  replies["GET /api/quotes/77/similar?include_synthetic=false"] = {
    http: 503,
    message: "일시적인 조회 오류",
  };
  render(
    <MemoryRouter initialEntries={["/estimating/similar?quote_id=77"]}>
      <SimilarProjects />
    </MemoryRouter>,
  );
  await screen.findByText("일시적인 조회 오류");
  expect(screen.queryByText("비교할 과거 사례가 없습니다")).toBeNull();
  replies["GET /api/quotes/77/similar?include_synthetic=false"] = [];
  await userEvent.click(
    screen.getByRole("button", { name: "비교 자료 다시 불러오기" }),
  );
  await screen.findByText("비교할 과거 사례가 없습니다");
  expect(screen.queryByText("일시적인 조회 오류")).toBeNull();
});

const predictionRun = (id: number, cost = 120) => ({
  id,
  created_at: "2026-01-10T09:00:00Z",
  model: { version: id, data_stage: "real" },
  formula: { cost: 100, quote_amount: 200 },
  cost: { pred: cost, low: 90, high: 150 },
  days: { pred: 12, low: 10, high: 15, requested: 10 },
  margin: { expected: 0.4, conservative: 0.25, target: 0.3 },
  risk: {
    overall: "주의",
    delivery: "주의",
    profit: "정상",
    gap: "주의",
    reasons: {
      delivery: "요청 소요일보다 2일 깁니다.",
      profit: "목표 이상입니다.",
      gap: "원가 차이를 확인하세요.",
    },
  },
  factors: {
    cost: [{ label: "대수", value: 1, effect: 0.1, unit: "ratio" }],
    days: [],
  },
  inputs: [],
  bom_used: true,
});
it("executes after readiness, recovers from failure and displays the saved run first", async () => {
  replies["GET /api/models/active"] = { version: 3, data_stage: "real" };
  replies["GET /api/quotes/77/predictions"] = { items: [], saved_inputs: [] };
  replies["POST /api/quotes/77/predict"] = {
    http: 503,
    message: "일시적인 예측 오류",
  };
  render(
    <MemoryRouter initialEntries={["/estimating/predictions?quote_id=77"]}>
      <PredictionWorkspace user={user} />
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "AI 예측 실행",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  expect(
    screen.queryByRole("checkbox", { name: "가상 데이터 포함" }),
  ).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "AI 예측 실행" }));
  await screen.findByText("일시적인 예측 오류");
  replies["POST /api/quotes/77/predict"] = { id: 3 };
  replies["GET /api/quotes/77/predictions"] = {
    items: [predictionRun(3)],
    saved_inputs: [],
  };
  await userEvent.click(screen.getByRole("button", { name: "AI 예측 실행" }));
  await screen.findByText("최근 실행 #3");
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "예측 결과" }),
    ),
  );
  expect(screen.getByText("요청보다 2일 더 필요")).toBeTruthy();
  expect(screen.getByText("목표보다 10.0%p 높음")).toBeTruthy();
  const factorToggle = screen.getByText("예측에 영향을 준 요인");
  expect(factorToggle.closest("details")?.open).toBe(false);
  await userEvent.click(factorToggle);
  expect(factorToggle.closest("details")?.open).toBe(true);
  expect(screen.queryByText("일시적인 예측 오류")).toBeNull();
  expect(screen.getByText("120원")).toBeTruthy();
  expect(
    screen.getByRole("img", { name: /소요일 예측 범위:.*요청 소요일 10일/ }),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: /유사 사례 비교/ }).getAttribute("href"),
  ).toBe("/estimating/similar?quote_id=77");
});
it("labels historical runs, compares two runs, warns about changed inputs and clears runs when changing quotes", async () => {
  replies["GET /api/models/active"] = { version: 3, data_stage: "real" };
  replies["GET /api/quotes/77"] = {
    ...quote,
    prediction_stale: true,
    project: { ...project, requested_days: 14 },
    delivery_days: 30,
  };
  replies["GET /api/quotes/77/predictions"] = {
    items: [predictionRun(3, 120), predictionRun(2, 100)],
    saved_inputs: [],
  };
  render(
    <MemoryRouter
      initialEntries={["/estimating/predictions?quote_id=77&run=2"]}
    >
      <PredictionWorkspace user={user} />
    </MemoryRouter>,
  );
  await screen.findByText("이전 실행 #2");
  expect(
    screen.getByText(/최근 예측은 현재 저장된 견적과 입력이 다르거나/),
  ).toBeTruthy();
  expect(screen.getByText("14일")).toBeTruthy();
  await userEvent.click(screen.getByText("이전 실행 선택·비교 (2건)"));
  await userEvent.selectOptions(screen.getByLabelText("비교할 이전 실행"), "3");
  const table = screen.getByRole("table", { name: "선택한 두 실행 비교" });
  expect(within(table).getByText("-20원")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "다른 견적 선택" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "견적 #102 선택" }),
  );
  await screen.findByText("아직 예측 결과가 없습니다");
  expect(screen.queryByText("이전 실행 #2")).toBeNull();
});
it("does not silently substitute a different run and marks missing decision inputs", async () => {
  replies["GET /api/models/active"] = { version: 3, data_stage: "real" };
  const run = predictionRun(3);
  run.days.requested = null as unknown as number;
  run.risk.overall = "정상";
  replies["GET /api/quotes/77/predictions"] = {
    items: [run],
    saved_inputs: [],
  };
  render(
    <MemoryRouter
      initialEntries={["/estimating/predictions?quote_id=77&run=999"]}
    >
      <PredictionWorkspace user={user} />
    </MemoryRouter>,
  );
  await screen.findByText("선택한 실행을 찾을 수 없습니다");
  expect(screen.queryByText("최근 실행 #3")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "최근 실행 보기" }));
  await screen.findByText("최근 실행 #3");
  expect(
    screen.getByText("판단 자료 부족", { selector: "strong" }),
  ).toBeTruthy();
});

it("previews AI suggestions without replacing lines until explicitly applied and invalidates old totals", async () => {
  replies["POST /api/quotes/77/suggest-lines?include_synthetic=false"] = {
    lines: [
      { category: "material", name: "추천 모터", quantity: 2, unit_price: 150 },
    ],
    basis: {
      project_id: 8,
      project_code: "P-REF",
      item_name: "참고 컨베이어",
      material_factor: 1.2,
      md_factor: 1,
    },
  };
  render(
    <MemoryRouter initialEntries={["/estimating/automation?quote_id=77"]}>
      <QuoteAutomation user={user} />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "품목 입력" }),
  );
  expect(
    screen.queryByRole("checkbox", { name: "가상 데이터 포함" }),
  ).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "유사 품목 내역 제안" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("추천 모터")).toBeTruthy();
  expect(dialog.getByRole("link", { name: /P-REF/ }).getAttribute("href")).toBe(
    "/projects/8",
  );
  expect((screen.getByLabelText(/내역 1 품명/) as HTMLInputElement).value).toBe(
    "모터",
  );
  await userEvent.click(dialog.getByRole("button", { name: "기존 입력 유지" }));
  expect((screen.getByLabelText(/내역 1 품명/) as HTMLInputElement).value).toBe(
    "모터",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "유사 품목 내역 제안" }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "검토한 제안 적용" }),
  );
  expect((screen.getByLabelText(/내역 1 품명/) as HTMLInputElement).value).toBe(
    "추천 모터",
  );
  expect(screen.getByText("산출 필요")).toBeTruthy();
  expect(
    calls.filter((c) => c.method === "PUT" || c.path === "/api/quotes"),
  ).toHaveLength(0);
});

it("keeps manual entry usable when no AI suggestion exists and blocks calculation for missing line names", async () => {
  replies["POST /api/quotes/77/suggest-lines?include_synthetic=false"] = {
    lines: [],
  };
  render(
    <MemoryRouter initialEntries={["/estimating/automation?quote_id=77"]}>
      <QuoteAutomation user={user} />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "품목 입력" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "유사 품목 내역 제안" }),
  );
  await screen.findByText("이 설비 유형의 확정 견적 내역이 없습니다.");
  expect(screen.queryByRole("dialog")).toBeNull();
  const input = screen.getByLabelText(/내역 1 품명/) as HTMLInputElement;
  expect(input.value).toBe("모터");
  await userEvent.clear(input);
  expect(
    (screen.getByRole("button", { name: "자동 산출" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await userEvent.type(input, "직접 입력 모터");
  expect(
    (screen.getByRole("button", { name: "자동 산출" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

it("starts an unsaved quote in the linked existing project and preserves its identity on save", async () => {
  replies["GET /api/projects/9"] = { ...project, id: 9, is_synthetic: true };
  replies["GET /api/codes"] = {
    industry: ["자동차"],
    equipment_type: ["기타"],
  };
  replies["POST /api/quotes/calculate"] = totals;
  replies["POST /api/quotes"] = { ...quote, is_synthetic: true };
  render(
    <MemoryRouter
      initialEntries={[
        "/estimating/automation?project_id=9&include_synthetic=true",
      ]}
    >
      <QuoteAutomation user={user} />
    </MemoryRouter>,
  );
  expect(await screen.findByLabelText("프로젝트명")).toHaveProperty(
    "value",
    project.name,
  );
  expect(calls.some((call) => call.method === "POST")).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "품목 입력" }));
  await userEvent.click(screen.getByRole("button", { name: "품목 추가" }));
  await userEvent.click(screen.getByRole("button", { name: "내역 추가" }));
  await userEvent.type(screen.getByLabelText(/내역 1 품명/), "모터");
  await userEvent.click(screen.getByRole("button", { name: "자동 산출" }));
  await screen.findByText("견적 합계 110원");
  await userEvent.click(screen.getByRole("button", { name: "산출 검토" }));
  await userEvent.click(screen.getByRole("button", { name: "저장" }));
  await screen.findByRole("link", { name: "저장된 견적 #77" });
  expect(
    calls.find((call) => call.method === "POST" && call.path === "/api/quotes")
      ?.body.project_id,
  ).toBe(9);
});

it("compares like-for-like quote values and preserves missing versus zero", () => {
  expect(difference(1200000, 1000000, "원")).toBe("기준보다 200,000원 높음");
  expect(difference(0, 1000000, "원")).toBe("기준보다 1,000,000원 낮음");
  expect(difference(20, 30, "일")).toBe("기준보다 10일 짧음");
  expect(difference(0, 0, "일")).toBe("기준 견적과 같음");
  expect(difference(null, 30, "일")).toBe("기준 대비 비교 자료 없음");
  expect(difference(10, undefined, "원")).toBe("기준 대비 비교 자료 없음");
});

it("explains prediction gaps without treating zero or missing data as a risk verdict", () => {
  expect(relativeResult(0, 100, "cost")).toBe("양식 원가보다 100원 낮음");
  expect(relativeResult(12, 10, "days")).toBe("요청보다 2일 더 필요");
  expect(relativeResult(8, 10, "days")).toBe("요청보다 2일 여유");
  expect(relativeResult(0.2, 0.3, "margin")).toBe("목표보다 10.0%p 낮음");
  expect(relativeResult(0, 0, "margin")).toBe("목표 마진과 같음");
  expect(relativeResult(null, 10, "days")).toBe("기준 대비 비교 자료 부족");
});

it("shows readiness blockers and prevents a read-only user from executing", async () => {
  replies["GET /api/models/active"] = { version: 3, data_stage: "real" };
  replies["GET /api/quotes/77/predictions"] = {
    items: [predictionRun(3)],
    saved_inputs: [],
  };
  render(
    <MemoryRouter initialEntries={["/estimating/predictions?quote_id=77"]}>
      <PredictionWorkspace user={{ role: "viewer", username: "viewer" }} />
    </MemoryRouter>,
  );
  await screen.findByText("조회만 가능");
  expect(
    screen.getByText("현재 계정에는 예측 실행 권한이 없습니다."),
  ).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "AI 예측 실행" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: "AI 예측 실행" }));
  expect(calls.filter((c) => c.method === "POST")).toEqual([]);
});
