// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  ProcurementOrders,
  ProcurementMaterials,
  ProcurementRisks,
  ProcurementSubstitutes,
} from "../pages/procurement";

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

it("edits the selected order with its observed version and exact quantity", async () => {
  const row = {
    id: 8,
    project_id: 2,
    project_code: "P",
    reference: "PO-8",
    quantity: "10.500",
    remaining: "5.750",
    received: "4.750",
    supplier: "구매처",
    material: "모터",
    unit: "EA",
    status: "active",
    version: 3,
    ordered_on: "2026-01-01",
    needed_on: "2026-01-10",
    promised_on: null,
  };
  const fetcher = vi.fn(async (url: string, init: RequestInit) => ({
    ok: true,
    json: async () =>
      init.method === "PUT"
        ? {}
        : {
            items: url.includes("/orders")
              ? [{ ...row, id: 7, reference: "PO-7" }, row]
              : [],
            total: 1,
            page: 1,
            page_size: 25,
          },
  }));
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter>
      <ProcurementOrders writable />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "PO-8 상세 보기" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "상세 닫기" }));
  expect(screen.queryByRole("button", { name: "발주 수정" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "PO-8 상세 보기" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "발주 수정" }),
  );
  const input = screen.getByLabelText("발주량");
  await userEvent.clear(input);
  await userEvent.type(input, "5.005");
  await userEvent.click(screen.getByRole("button", { name: "수정 저장" }));
  await screen.findByRole("status", { name: "저장 결과" });
  expect(
    screen
      .getByRole("button", { name: "PO-8 상세 보기" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  const call = fetcher.mock.calls.find(([, init]) => init.method === "PUT");
  expect(call?.[0]).toBe("/api/workspace/procurement/orders/8");
  expect(JSON.parse(String(call?.[1].body))).toMatchObject({
    quantity: "5.005",
    version: 3,
  });
});

it("shows evidence and limits review actions to reviewers", async () => {
  const row = {
    id: 1,
    project_id: 3,
    status: "proposed",
    version: 1,
    original_code: "A",
    candidate_code: "B",
    spec_comparison: "직경 차이",
    evidence_document_version_id: 9,
    document_label: "도면 v1",
    recorded_by: "구매자",
  };
  vi.stubGlobal("fetch", async (url: string) => ({
    ok: true,
    json: async () => ({
      items: url.includes("/substitutes") ? [row] : [],
      total: 1,
      page: 1,
      page_size: 25,
    }),
  }));
  render(
    <MemoryRouter>
      <ProcurementSubstitutes writable reviewer={false} />
    </MemoryRouter>,
  );
  expect(
    (await screen.findByRole("link", { name: "도면 v1" })).getAttribute("href"),
  ).toContain("version_id=9");
  expect(screen.queryByRole("button", { name: "검토" })).toBeNull();
});

it("preserves completed orders as read-only", async () => {
  const row = {
    id: 5,
    project_id: 2,
    reference: "PO-DONE",
    status: "active",
    remaining: "0.000",
  };
  vi.stubGlobal("fetch", async (url: string) => ({
    ok: true,
    json: async () => ({
      items: url.includes("/orders") ? [row] : [],
      total: 1,
      page: 1,
      page_size: 25,
    }),
  }));
  render(
    <MemoryRouter>
      <ProcurementOrders writable />
    </MemoryRouter>,
  );
  expect(await screen.findByText(/전량 입고.*실적 보존/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "발주 수정" })).toBeNull();
});

it("follows a cancelled order's incoming LOT to its actual process result", async () => {
  const row = {
    id: 7,
    order_id: 2,
    project_id: 1,
    project_code: "R",
    order_reference: "PO-7",
    order_status: "cancelled",
    receipt_reference: "GR-3",
    material: "모터",
    lot: "LOT-A",
    quantity: "4.750",
    used: "1.125",
    remaining: "3.625",
    unit: "EA",
    usages: [
      {
        id: 3,
        result_id: 77,
        process_code: "ASSEMBLY",
        quantity: "1.125",
        started_at: "2026-01-11T05:00:00Z",
      },
    ],
  };
  vi.stubGlobal("fetch", async (url: string) => ({
    ok: true,
    json: async () => ({
      items: url.includes("material-history") ? [row] : [],
      total: 1,
      page: 1,
      page_size: 25,
    }),
  }));
  render(
    <MemoryRouter>
      <ProcurementMaterials />
    </MemoryRouter>,
  );
  expect(
    (await screen.findByRole("link", { name: /실적 #77/ })).getAttribute(
      "href",
    ),
  ).toContain("record_id=77");
  expect(screen.getByText(/4.750 \/ 1.125 \/ 3.625/)).toBeDefined();
});

it("shows an off-page synthetic contribution alongside a real risk evidence row", async () => {
  const row = {
    id: 4,
    project_id: 2,
    project_code: "K",
    reference: "PO-K",
    is_synthetic: false,
    risk: "납기 초과",
    delay_days: 2,
    promised_on: null,
  };
  vi.stubGlobal("fetch", async (url: string) => ({
    ok: true,
    json: async () => ({
      items: url.includes("/risks") ? [row] : [],
      total: url.includes("/risks") ? 2 : 0,
      page: 1,
      page_size: 1,
      suppliers: [
        {
          supplier: "테스트상사",
          orders: 2,
          synthetic_orders: 1,
          orders_with_synthetic_receipts: 0,
          overdue: 1,
          missing_promises: 1,
          completed: 0,
          late_completed: 0,
        },
      ],
      as_of: "2026-01-15",
    }),
  }));
  render(
    <MemoryRouter
      initialEntries={["/procurement/risks?include_synthetic=true&page_size=1"]}
    >
      <ProcurementRisks />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole("button", { name: "테스트상사" }),
  ).toBeDefined();
  expect(
    screen.getByText("가상 발주 1건 · 가상 입고 반영 발주 0건"),
  ).toBeDefined();
  expect(screen.getByText("약속일 미수집", { selector: "dd" })).toBeDefined();
  expect(
    screen.getByRole("link", { name: "발주 상세" }).getAttribute("href"),
  ).toContain("record_id=4");
});

it("passes the exact receipt ID from a T02 material evidence link to the history API", async () => {
  const paths: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      paths.push(path);
      return {
        ok: true,
        json: async () => ({ items: [], total: 0, page: 1, page_size: 25 }),
      };
    }),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/procurement/materials?project_id=7&record_id=12&receipt_id=95",
      ]}
    >
      <ProcurementMaterials />
    </MemoryRouter>,
  );
  await screen.findByText("조건에 해당하는 입고 LOT가 없습니다.");
  const url = new URL(
    paths.find((p) => p.includes("/material-history"))!,
    "https://example.test",
  );
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    project_id: "7",
    record_id: "12",
    receipt_id: "95",
  });
});

it("keeps a real order's mixed receipt balance when following both evidence links", async () => {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, "http://test");
    calls.push(url);
    const augmented = url.searchParams.get("include_synthetic") === "true";
    const order = {
      id: 12,
      project_id: 3,
      project_code: "R",
      reference: "PO-12",
      quantity: "10.500",
      received: augmented ? "10.500" : "2.500",
      remaining: augmented ? "0.000" : "8.000",
      risk: augmented ? "입고 완료" : "납기 초과",
      synthetic_receipts: augmented ? 1 : 0,
      unit: "EA",
      is_synthetic: false,
    };
    const receipts = [
      { ...order, order_id: 12, lot: "REAL", order_reference: order.reference },
      {
        ...order,
        id: 13,
        order_id: 12,
        lot: "SIM",
        order_reference: order.reference,
        is_synthetic: true,
      },
    ];
    const items = url.pathname.endsWith("/material-history")
      ? receipts.slice(0, augmented ? 2 : 1)
      : /\/(risks|orders)$/.test(url.pathname)
        ? [order]
        : [];
    return {
      ok: true,
      json: async () => ({
        items,
        total: items.length,
        page: 1,
        page_size: 25,
      }),
    };
  });
  render(
    <MemoryRouter
      initialEntries={["/procurement/risks?include_synthetic=true"]}
    >
      <Routes>
        <Route path="/procurement/risks" element={<ProcurementRisks />} />
        <Route
          path="/procurement/orders"
          element={<ProcurementOrders writable={false} />}
        />
        <Route
          path="/procurement/materials"
          element={<ProcurementMaterials />}
        />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByText(/가상 입고 1건 반영/);
  await userEvent.click(screen.getByRole("link", { name: "발주 상세" }));
  await userEvent.click(
    await screen.findByRole("link", { name: "입고·사용 이력" }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "SIM 전체 이력 보기" }),
  );
  const lotDetail = within(
    screen.getByRole("complementary", { name: "선택한 LOT 상세" }),
  );
  expect(
    lotDetail.getByRole("heading", { name: "SIM · 자재 이력" }),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "REAL 전체 이력 보기" })
      .getAttribute("aria-pressed"),
  ).toBe("false");
  await userEvent.click(screen.getByRole("button", { name: "새로고침" }));
  expect(
    lotDetail.getByRole("heading", { name: "SIM · 자재 이력" }),
  ).toBeTruthy();
  for (const endpoint of ["orders", "material-history"]) {
    const query = calls.find((url) =>
      url.pathname.endsWith("/" + endpoint),
    )?.searchParams;
    expect(query?.get("include_synthetic")).toBe("true");
    expect(query?.get("record_id")).toBe("12");
  }
  expect(
    screen.getAllByRole("link", { name: "PO-12" })[0].getAttribute("href"),
  ).toContain("include_synthetic=true");
});

const activeOrder = {
  id: 81,
  project_id: 2,
  project_code: "P-2",
  reference: "PO-81",
  quantity: "10.500",
  received: "4.750",
  remaining: "5.750",
  unit: "EA",
  supplier: "공급사 A",
  material: "구동 모터",
  status: "active",
  version: 3,
  ordered_on: "2026-01-01",
  needed_on: "2026-01-10",
  promised_on: null,
  risk: "납기 초과",
  delay_days: 2,
  synthetic_receipts: 0,
};

it("filters priority orders on the server and resets pagination while retaining project scope", async () => {
  const paths: string[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    paths.push(path);
    return {
      ok: true,
      json: async () => ({
        items: path.includes("/orders") ? [activeOrder] : [],
        total: 51,
        page: 1,
        page_size: 25,
      }),
    };
  });
  render(
    <MemoryRouter initialEntries={["/procurement/orders?project_id=2&page=3"]}>
      <ProcurementOrders writable />
    </MemoryRouter>,
  );
  await screen.findByRole("progressbar", { name: "PO-81 입고 진행률" });
  expect(
    screen.queryByRole("checkbox", { name: "가상 데이터 포함" }),
  ).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: /지연 예상.*필요일보다/ }),
  );
  await screen.findByRole("progressbar", { name: "PO-81 입고 진행률" });
  const query = new URL(
    paths.filter((p) => p.includes("/orders")).at(-1)!,
    "http://test",
  ).searchParams;
  expect(query.get("risk")).toBe("지연 예상");
  expect(query.get("page")).toBe("1");
  expect(query.get("project_id")).toBe("2");
});

it("preserves receipt input after a failed save and submits exact partial quantities on retry", async () => {
  let fail = true;
  const submissions: any[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    if (init.method === "POST") {
      submissions.push(JSON.parse(String(init.body)));
      return fail
        ? {
            ok: false,
            status: 409,
            json: async () => ({
              error: { message: "잔량을 다시 확인하세요." },
            }),
          }
        : { ok: true, json: async () => ({}) };
    }
    return {
      ok: true,
      json: async () => ({
        items: path.includes("/orders") ? [activeOrder] : [],
        total: 1,
        page: 1,
        page_size: 25,
      }),
    };
  });
  render(
    <MemoryRouter>
      <ProcurementOrders writable />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "입고 등록" }),
  );
  expect(screen.getByRole("dialog", { name: "입고 등록" })).toBeTruthy();
  await userEvent.type(screen.getByLabelText("입고번호"), "GR-81");
  await userEvent.type(screen.getByLabelText("입고 LOT"), "LOT-81");
  await userEvent.type(screen.getByLabelText("입고량"), "2.125");
  expect(screen.getByText("이번 입고 후 잔량 3.625 EA")).toBeTruthy();
  expect(screen.getByLabelText("입고량").getAttribute("max")).toBe("5.750");
  await userEvent.click(screen.getByRole("button", { name: "입고 저장" }));
  await screen.findByText("잔량을 다시 확인하세요.");
  expect((screen.getByLabelText("입고 LOT") as HTMLInputElement).value).toBe(
    "LOT-81",
  );
  fail = false;
  await userEvent.click(screen.getByRole("button", { name: "입고 저장" }));
  await screen.findByRole("status", { name: "저장 결과" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(submissions[1]).toMatchObject({
    quantity: "2.125",
    lot: "LOT-81",
    reference: "GR-81",
  });
});

it("keeps cancellation explicit and hides write actions for read-only users", async () => {
  const posts: any[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    if (init.method === "POST") posts.push(JSON.parse(String(init.body)));
    return {
      ok: true,
      json: async () => ({
        items: path.includes("/orders") ? [activeOrder] : [],
        total: 1,
        page: 1,
        page_size: 25,
      }),
    };
  });
  const view = render(
    <MemoryRouter>
      <ProcurementOrders writable />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "잔량 취소" }),
  );
  expect(posts).toHaveLength(0);
  expect(screen.getByText(/기입고.*LOT와 사용 이력은 보존/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "잔량 취소 확정" }));
  await screen.findByRole("status", { name: "저장 결과" });
  expect(posts).toEqual([{ version: 3 }]);
  view.unmount();
  render(
    <MemoryRouter>
      <ProcurementOrders writable={false} />
    </MemoryRouter>,
  );
  await screen.findByText("조회 전용");
  expect(screen.queryByRole("button", { name: "입고 등록" })).toBeNull();
  expect(screen.queryByRole("button", { name: "발주 등록" })).toBeNull();
});

it("traces all LOT events in date order and retains synthetic scope in process evidence", async () => {
  const stock = {
    id: 41,
    order_id: 8,
    project_id: 2,
    project_code: "P-2",
    is_synthetic: false,
    order_reference: "PO-8",
    order_status: "cancelled",
    ordered_on: "2026-01-01",
    receipt_reference: "GR-41",
    received_on: "2026-01-02",
    recorded_by: "구매담당",
    lot: "LOT-41",
    supplier: "공급사",
    material: "모터",
    quantity: "10.000",
    used: "3.000",
    remaining: "7.000",
    unit: "EA",
    usages: [
      {
        id: 2,
        result_id: 22,
        process_code: "조립",
        quantity: "2.000",
        started_at: "2026-01-04T01:00:00Z",
        result_lot: "OUT-2",
        cancelled_at: "2026-01-05T01:00:00Z",
      },
      {
        id: 1,
        result_id: 21,
        process_code: "가공",
        quantity: "3.000",
        started_at: "2026-01-03T01:00:00Z",
        result_lot: "OUT-1",
        cancelled_at: null,
      },
      {
        id: 3,
        result_id: 23,
        process_code: "검사",
        quantity: "1.000",
        started_at: "2026-01-06T01:00:00Z",
        result_lot: null,
        cancelled_at: "2026-01-07T01:00:00Z",
      },
    ],
  };
  vi.stubGlobal("fetch", async (path: string) => ({
    ok: true,
    json: async () => ({
      items: path.includes("material-history") ? [stock] : [],
      total: 1,
      page: 1,
      page_size: 25,
    }),
  }));
  render(
    <MemoryRouter
      initialEntries={[
        "/procurement/materials?include_synthetic=true&record_id=8",
      ]}
    >
      <ProcurementMaterials />
    </MemoryRouter>,
  );
  expect(
    (
      await screen.findByRole("progressbar", { name: "LOT-41 사용률" })
    ).getAttribute("value"),
  ).toBe("30");
  expect(
    screen.queryByRole("checkbox", { name: "가상 데이터 포함" }),
  ).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "LOT-41 전체 이력 보기" }),
  );
  const dialog = within(
    screen.getByRole("complementary", { name: "선택한 LOT 상세" }),
  );
  const events = dialog.getAllByRole("listitem");
  expect(events.map((e) => e.querySelector("strong")?.textContent)).toEqual([
    "발주",
    "LOT 입고",
    "공정 투입",
    "공정 투입",
    "투입 취소",
    "공정 투입",
    "투입 취소",
  ]);
  expect(events[2].textContent).toContain("가공");
  expect(dialog.getByText(/이미 입고된 LOT의 사용/)).toBeTruthy();
  const evidence = dialog
    .getByRole("link", { name: /검사.*생산 LOT 미수집/ })
    .getAttribute("href")!;
  const query = new URL(evidence, "http://test").searchParams;
  expect(query.get("record_id")).toBe("23");
  expect(query.get("include_synthetic")).toBe("true");
  expect(
    dialog
      .getByRole("link", { name: "LOT 공정 이력 열기" })
      .getAttribute("href"),
  ).toContain("include_synthetic=true");
  expect(
    screen
      .getByRole("button", { name: "LOT-41 전체 이력 보기" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
});

it("retries failed material history queries and clears only the selected evidence scope", async () => {
  let fail = true;
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, "http://test");
    calls.push(url);
    if (url.pathname.includes("material-history") && fail)
      return {
        ok: false,
        status: 503,
        json: async () => ({ error: { message: "이력 조회 실패" } }),
      };
    return {
      ok: true,
      json: async () => ({ items: [], total: 0, page: 1, page_size: 25 }),
    };
  });
  render(
    <MemoryRouter
      initialEntries={[
        "/procurement/materials?project_id=2&record_id=8&receipt_id=41&material=모터",
      ]}
    >
      <ProcurementMaterials />
    </MemoryRouter>,
  );
  await screen.findByText("이력 조회 실패");
  expect(screen.queryByText("조건에 해당하는 입고 LOT가 없습니다.")).toBeNull();
  fail = false;
  await userEvent.click(
    screen.getByRole("button", { name: "자재 이력 다시 불러오기" }),
  );
  await screen.findByText("조건에 해당하는 입고 LOT가 없습니다.");
  await userEvent.click(screen.getByRole("button", { name: "입고 범위 해제" }));
  await screen.findByText("조건에 해당하는 입고 LOT가 없습니다.");
  const query = calls
    .filter((url) => url.pathname.includes("material-history"))
    .at(-1)!.searchParams;
  expect(query.has("receipt_id")).toBe(false);
  expect(query.get("record_id")).toBe("8");
  expect(query.get("project_id")).toBe("2");
  expect(query.get("material")).toBe("모터");
});

it("shows actionable risk evidence, copies supplier requests and retains scope in follow-up links", async () => {
  const copy = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: copy },
  });
  vi.stubGlobal("fetch", async (path: string) => ({
    ok: true,
    json: async () => ({
      items: path.includes("/risks") ? [activeOrder] : [],
      total: 1,
      page: 1,
      page_size: 25,
      as_of: "2026-01-12",
      summary: { total: 30, overdue: 10, expected: 8, unknown: 4 },
      suppliers: [
        {
          supplier: "공급사 A",
          orders: 10,
          completed: 5,
          late_completed: 1,
          overdue: 2,
          missing_promises: 3,
        },
      ],
    }),
  }));
  render(
    <MemoryRouter
      initialEntries={["/procurement/risks?include_synthetic=true"]}
    >
      <ProcurementRisks />
    </MemoryRouter>,
  );
  await screen.findByText("80%");
  expect(screen.getByText(/정시 4 \/ 완료 5건/)).toBeTruthy();
  await userEvent.click(
    screen.getByRole("button", { name: "PO-81 원인·조치 보기" }),
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "PO-81 · 납기 확인" }),
  );
  expect(dialog.getByText(/5.750 EA가 미입고/)).toBeTruthy();
  const target = dialog
    .getByRole("link", { name: "발주 수정·입고 등록" })
    .getAttribute("href")!;
  expect(target).toContain("record_id=81");
  expect(target).toContain("include_synthetic=true");
  expect(
    dialog
      .getByRole("link", { name: "프로젝트 대체품 검토" })
      .getAttribute("href"),
  ).toContain("project_id=2");
  await userEvent.click(dialog.getByRole("button", { name: "확인 문구 복사" }));
  await dialog.findByText(/확인 문구를 복사했습니다/);
  expect(copy.mock.calls[0][0]).toContain("미입고 잔량: 5.750 EA");
  copy.mockRejectedValueOnce(new Error("clipboard denied"));
  await userEvent.click(dialog.getByRole("button", { name: "확인 문구 복사" }));
  await dialog.findByText(/자동 복사가 지원되지 않습니다/);
  expect(
    (dialog.getByLabelText("공급사 확인 문구") as HTMLTextAreaElement).value,
  ).toContain("PO-81");
});

it("queries risk filters on the server and refreshes resolved delivery states", async () => {
  let resolved = false;
  const paths: URL[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    paths.push(new URL(path, "http://test"));
    return {
      ok: true,
      json: async () => ({
        items: path.includes("/risks")
          ? [
              {
                ...activeOrder,
                risk: resolved ? "입고 완료" : "납기 초과",
                remaining: resolved ? "0.000" : "5.750",
              },
            ]
          : [],
        total: 1,
        page: 1,
        page_size: 25,
        summary: {
          total: 1,
          overdue: resolved ? 0 : 1,
          expected: 0,
          unknown: 0,
        },
        suppliers: [],
      }),
    };
  });
  render(
    <MemoryRouter initialEntries={["/procurement/risks?project_id=2&page=3"]}>
      <ProcurementRisks />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "PO-81 원인·조치 보기" });
  await userEvent.click(
    screen.getByRole("button", { name: /지연 예상.*0 건/ }),
  );
  await screen.findByRole("button", { name: "PO-81 원인·조치 보기" });
  const query = paths
    .filter((p) => p.pathname.endsWith("/risks"))
    .at(-1)!.searchParams;
  expect(query.get("risk")).toBe("지연 예상");
  expect(query.get("page")).toBe("1");
  expect(query.get("project_id")).toBe("2");
  resolved = true;
  await userEvent.click(
    screen.getByRole("button", { name: "처리 결과 새로고침" }),
  );
  await screen.findByText("필요일 이내에 전량 입고했습니다.");
  await userEvent.click(
    screen.getByRole("button", { name: "PO-81 원인·조치 보기" }),
  );
  expect(screen.queryByRole("button", { name: "확인 문구 복사" })).toBeNull();
});

const substitute = {
  id: 72,
  version: 4,
  project_id: 2,
  project_code: "P-2",
  is_synthetic: false,
  original_code: "MOTOR-A",
  candidate_code: "MOTOR-B",
  original_spec: "750W / 축경 19mm",
  candidate_spec: "750W / 축경 20mm",
  supplier: "후보 공급사",
  spec_comparison: "축경 차이로 커플링 교체 필요",
  evidence_document_version_id: 19,
  document_label: "검증 도면 v2",
  document_status: "approved",
  status: "proposed",
  recorded_by: "구매 담당",
};

it("reviews a substitute alongside its evidence and preserves the review draft on failure", async () => {
  let fail = true;
  const bodies: any[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    if (init.method === "PUT") {
      bodies.push(JSON.parse(String(init.body)));
      return fail
        ? {
            ok: false,
            status: 503,
            json: async () => ({ error: { message: "검토 저장 일시 오류" } }),
          }
        : { ok: true, json: async () => ({}) };
    }
    return {
      ok: true,
      json: async () => ({
        items: path.includes("/substitutes") ? [substitute] : [],
        total: 1,
        page: 1,
        page_size: 25,
      }),
    };
  });
  render(
    <MemoryRouter>
      <ProcurementSubstitutes writable reviewer />
    </MemoryRouter>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "검토" }));
  const dialog = within(
    screen.getByRole("dialog", { name: "대체품 근거 확인·검토" }),
  );
  expect(dialog.getByText("750W / 축경 19mm")).toBeTruthy();
  expect(dialog.getByText("750W / 축경 20mm")).toBeTruthy();
  expect(
    dialog.getByRole("link", { name: "검증 도면 v2" }).getAttribute("href"),
  ).toBe("/projects/2?tab=documents&version_id=19");
  await userEvent.selectOptions(dialog.getByLabelText("검토 판정"), "approved");
  await userEvent.type(
    dialog.getByLabelText("검토 의견"),
    "커플링 교체 조건으로 승인",
  );
  await userEvent.click(dialog.getByRole("button", { name: "검토 저장" }));
  await dialog.findByText("검토 저장 일시 오류");
  expect(
    (dialog.getByLabelText("검토 의견") as HTMLTextAreaElement).value,
  ).toBe("커플링 교체 조건으로 승인");
  fail = false;
  await userEvent.click(dialog.getByRole("button", { name: "검토 저장" }));
  await screen.findByRole("status", { name: "저장 결과" });
  expect(bodies[1]).toEqual({
    status: "approved",
    review_note: "커플링 교체 조건으로 승인",
    version: 4,
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("blocks approval for withdrawn evidence but allows a reviewer to reject with reasons", async () => {
  const bodies: any[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    if (init.method === "PUT") bodies.push(JSON.parse(String(init.body)));
    return {
      ok: true,
      json: async () => ({
        items: path.includes("/substitutes")
          ? [{ ...substitute, document_status: "withdrawn" }]
          : [],
        total: 1,
        page: 1,
        page_size: 25,
      }),
    };
  });
  render(
    <MemoryRouter>
      <ProcurementSubstitutes writable={false} reviewer />
    </MemoryRouter>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "검토" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(
    (dialog.getByRole("option", { name: "승인" }) as HTMLOptionElement)
      .disabled,
  ).toBe(true);
  expect(
    dialog.getByText(/근거 문서가 현재 승인 상태가 아닙니다/),
  ).toBeTruthy();
  await userEvent.selectOptions(dialog.getByLabelText("검토 판정"), "rejected");
  await userEvent.type(
    dialog.getByLabelText("검토 의견"),
    "유효한 승인 문서 보완 필요",
  );
  await userEvent.click(dialog.getByRole("button", { name: "검토 저장" }));
  await screen.findByRole("status", { name: "저장 결과" });
  expect(bodies[0]).toMatchObject({ status: "rejected", version: 4 });
});

it("filters substitute status on the server while preserving sample and project scope", async () => {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    calls.push(new URL(path, "http://test"));
    return {
      ok: true,
      json: async () => ({ items: [], total: 0, page: 1, page_size: 25 }),
    };
  });
  render(
    <MemoryRouter
      initialEntries={[
        "/procurement/substitutes?project_id=2&include_synthetic=true&page=3",
      ]}
    >
      <ProcurementSubstitutes writable={false} reviewer={false} />
    </MemoryRouter>,
  );
  await screen.findByText("조건에 해당하는 대체 후보가 없습니다.");
  await userEvent.click(
    screen.getByRole("button", { name: /검토 대기.*근거를 확인/ }),
  );
  await screen.findByText("조건에 해당하는 대체 후보가 없습니다.");
  const query = calls
    .filter((url) => url.pathname.endsWith("/substitutes"))
    .at(-1)!.searchParams;
  expect(query.get("status")).toBe("proposed");
  expect(query.get("page")).toBe("1");
  expect(query.get("project_id")).toBe("2");
  expect(query.get("include_synthetic")).toBe("true");
  expect(
    screen.queryByRole("checkbox", { name: "가상 데이터 포함" }),
  ).toBeNull();
});
