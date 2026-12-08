import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import { Quotes, QuoteDetail } from "./pages/business";
import { setToken } from "./api";
import { OperationsList, ProjectDetail } from "./pages/operations";
import { Route, Routes } from "react-router-dom";
const admin = {
  id: 1,
  username: "admin",
  display_name: "관리자",
  role: "admin",
  role_label: "관리자",
};
const project = {
  id: 3,
  project_code: "P-003",
  name: "테스트 프로젝트",
  customer: "고객",
  industry: "기타",
  status: "active",
};
const overview = {
  as_of: "2026-12-03",
  project_count: 1,
  purchase_count: 0,
  open_fails: 0,
  delayed_purchases: [],
  fat_issues: [],
  kpis: [],
  unknown_delivery_count: 0,
};
let calls: { path: string; method: string; body: any; headers: any }[] = [];
let answers: Record<string, any> = {};
beforeEach(() => {
  calls = [];
  answers = {
    "/api/auth/me": admin,
    "/api/platform/overview": overview,
    "/api/platform/projects": [project],
  };
  setToken("test-session");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init = {}) => {
      const path = String(url),
        body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({
        path,
        method: init.method || "GET",
        body,
        headers: init.headers,
      });
      const answer = answers[path] ?? [];
      return {
        ok: !answer.__error,
        status: answer.__error || 200,
        json: async () => answer,
      };
    }),
  );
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
  setToken("");
});
describe("workspace behavior", () => {
  it("logs in and sends the returned bearer token on scoped API requests", async () => {
    answers["/api/auth/me"] = {
      __error: 401,
      error: { message: "로그인 필요" },
    };
    answers["/api/auth/login"] = { token: "new-session", user: admin };
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    await screen.findByText("워크스페이스 로그인");
    await userEvent.type(screen.getByLabelText("아이디"), "admin");
    await userEvent.type(screen.getByLabelText("비밀번호"), "test-password");
    await userEvent.click(screen.getByRole("button", { name: /^로그인$/ }));
    await screen.findByText("프로젝트 관리");
    expect(calls.find((c) => c.path === "/api/auth/login")?.body).toEqual({
      username: "admin",
      password: "test-password",
    });
    expect(
      calls.find((c) => c.path === "/api/platform/overview")?.headers
        .Authorization,
    ).toBe("Bearer new-session");
  });
  it("hides admin and estimate menus from a viewer", async () => {
    answers["/api/auth/me"] = {
      ...admin,
      role: "viewer",
      role_label: "조회자",
    };
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    await screen.findByText("프로젝트 관리");
    expect(screen.queryByRole("link", { name: "계정 · 권한" })).toBeNull();
    expect(screen.queryByRole("link", { name: "견적 관리" })).toBeNull();
  });
  it("clears expired sessions and returns to login", async () => {
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    await screen.findByText("프로젝트 관리");
    fireEvent(window, new Event("acos:expired"));
    await screen.findByText("워크스페이스 로그인");
    expect(screen.queryByRole("link", { name: "계정 · 권한" })).toBeNull();
  });
  it("applies and resets purchase date filters in the URL-backed query", async () => {
    render(
      <MemoryRouter initialEntries={["/purchases?needed_on=2026-12-19"]}>
        <OperationsList kind="purchases" />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(calls.some((c) => c.path.includes("needed_on=2026-12-19"))).toBe(
        true,
      ),
    );
    expect((screen.getByLabelText("필요일") as HTMLInputElement).value).toBe(
      "2026-12-19",
    );
    await userEvent.click(screen.getByRole("button", { name: "초기화" }));
    await waitFor(() =>
      expect((screen.getByLabelText("필요일") as HTMLInputElement).value).toBe(
        "",
      ),
    );
    expect(calls.at(-1)?.path).toBe("/api/platform/purchases?");
  });
  it("records partial receipts against the selected purchase and refreshes data", async () => {
    answers["/api/platform/projects/3"] = {
      project,
      purchases: [
        {
          id: 9,
          reference: "PO-1",
          material: "모터",
          supplier: "공급사",
          quantity: "10",
          received: "2",
          remaining: "8",
          unit: "EA",
          risk: "일정 내",
          receipts: [],
        },
      ],
      fat: [],
      quotes: [],
      audit: [],
    };
    render(
      <MemoryRouter initialEntries={["/projects/3"]}>
        <Routes>
          <Route
            path="/projects/:id"
            element={<ProjectDetail user={admin} />}
          />
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "입고 등록" }),
    );
    await userEvent.type(screen.getByLabelText(/입고번호/), "GR-001");
    await userEvent.type(screen.getByLabelText(/입고 수량/), "3.125");
    await userEvent.type(screen.getByLabelText(/LOT/), "LOT-003");
    await userEvent.click(screen.getByRole("button", { name: "저장" }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.path === "/api/platform/purchases/9/receipts"),
      ).toBe(true),
    );
    const write = calls.find((c) => c.method === "POST")!;
    expect(write.body.quantity).toBe("3.125");
    expect(write.body.lot).toBe("LOT-003");
    expect(
      calls.filter((c) => c.path === "/api/platform/projects/3").length,
    ).toBe(2);
  });
  it("shows backend validation errors without closing the entry form", async () => {
    answers["/api/platform/projects/3"] = {
      project,
      purchases: [],
      fat: [],
      quotes: [],
      audit: [],
    };
    answers["/api/platform/projects/3/fat"] = {
      __error: 422,
      error: { message: "FAIL에는 실패 내용을 입력해야 합니다" },
    };
    render(
      <MemoryRouter initialEntries={["/projects/3"]}>
        <Routes>
          <Route
            path="/projects/:id"
            element={<ProjectDetail user={admin} />}
          />
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.click(
      await screen.findByRole("tab", { name: "FAT · 품질" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "시험 기록" }));
    await userEvent.type(screen.getByLabelText(/시험항목 코드/), "FAT-01");
    await userEvent.type(screen.getByLabelText(/시험 기준/), "정지 확인");
    await userEvent.selectOptions(screen.getByLabelText(/결과/), "FAIL");
    await userEvent.click(screen.getByRole("button", { name: "저장" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

it("keeps saved quote totals until edits are saved and prevents confirming dirty data", async () => {
  const q = {
    id: 4,
    project_id: 3,
    version: 1,
    status: "draft",
    project,
    items: [],
    profit_rate: 0.1,
    overhead_rate: 0.03,
    nego_amount: 0,
    totals: { total_amount: 120000, formula_cost: 100000 },
    safety_applied: false,
  };
  answers["/api/quotes/4"] = q;
  render(
    <MemoryRouter initialEntries={["/quotes/4"]}>
      <Routes>
        <Route path="/quotes/:id" element={<QuoteDetail user={admin} />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByText("120,000원");
  await userEvent.click(screen.getByRole("button", { name: "품목 추가" }));
  expect(
    (screen.getByRole("button", { name: "견적 확정" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: "AI 예측 실행" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: /^저장$/ }));
  await screen.findByText("저장했습니다.");
  const save = calls.find((c) => c.method === "PUT");
  expect(save?.path).toBe("/api/quotes/4");
  expect(save?.body.items[0].quantity).toBe(1);
  expect(save?.body.project_id).toBe(3);
  expect(
    (screen.getByRole("button", { name: "견적 확정" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});
it("offers bootstrap only when the server reports an empty user database", async () => {
  setToken("");
  answers["/api/auth/status"] = { setup_required: true };
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
  await screen.findByText("최초 관리자 등록");
  expect(screen.getByLabelText("관리자 이름")).toBeTruthy();
  expect(
    (screen.getByLabelText("비밀번호 (12자 이상)") as HTMLInputElement)
      .minLength,
  ).toBe(12);
  expect(calls.some((c) => c.path === "/api/auth/me")).toBe(false);
});

it("hides the synthetic checkbox while labeling synthetic quotes opened by a scoped link", async () => {
  answers["/api/quotes?page=1&page_size=25&overview=true"] = {
    items: [],
    total: 0,
    page: 1,
    page_size: 25,
  };
  answers[
    "/api/quotes?page=1&page_size=25&overview=true&include_synthetic=true"
  ] = {
    items: [
      {
        id: 100,
        project_code: "ACOS-QA100-001",
        version: 1,
        name: "[샘플] 견적",
        customer: "가상 고객",
        is_synthetic: true,
        status: "draft",
        total_amount: 1000,
      },
    ],
    total: 1,
    page: 1,
    page_size: 25,
  };
  const view = render(
    <MemoryRouter>
      <Quotes />
    </MemoryRouter>,
  );
  await screen.findByText("등록된 견적이 없습니다");
  expect(screen.queryByLabelText("가상 데이터 포함")).toBeNull();
  view.unmount();
  render(
    <MemoryRouter
      initialEntries={["/estimating/quotes?include_synthetic=true"]}
    >
      <Quotes />
    </MemoryRouter>,
  );
  await screen.findByText("[샘플] 견적");
  expect(screen.getByText("가상")).toBeTruthy();
  expect(
    calls.some(
      (c) =>
        c.path ===
        "/api/quotes?page=1&page_size=25&overview=true&include_synthetic=true",
    ),
  ).toBe(true);
});
