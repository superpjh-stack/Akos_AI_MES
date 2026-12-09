import {
  render,
  act,
  screen,
  fireEvent,
  cleanup,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, test, vi, afterEach, beforeAll } from "vitest";
import { DataWorkspace } from "../pages/data";

import { Models } from "../pages/business";
import { TrainingReview } from "../pages/data/training";
import { WorkspacePageSize } from "./api";

beforeAll(() => {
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
  vi.restoreAllMocks();
});
test("visualization changes the metric and requests a new monthly aggregation", async () => {
  const paths: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      paths.push(input);
      return {
        ok: true,
        json: async () =>
          input.includes("/series")
            ? {
                items: [
                  {
                    id: 1,
                    project_id: 1,
                    reference: "PO-1",
                    material: "M",
                    quantity: "1",
                    unit: "EA",
                    ordered_on: "2026-01-01",
                    promised_on: "2026-01-01",
                    source_href: "/procurement/orders",
                  },
                  {
                    id: 2,
                    project_id: 1,
                    reference: "PO-2",
                    material: "M",
                    quantity: "1",
                    unit: "EA",
                    ordered_on: "2026-01-01",
                    promised_on: null,
                    source_href: "/procurement/orders",
                  },
                ],
                page: 1,
                page_size: 25,
                total: 1,
                missing_count: 0,
                synthetic_count: 0,
                points: [{ label: "2026-01-01", value: 3 }],
              }
            : { items: [], total: 0, page: 1, page_size: 25 },
      };
    }),
  );
  render(
    <MemoryRouter>
      <DataWorkspace screen="T03" user={{ role: "viewer" }} />
    </MemoryRouter>,
  );
  await screen.findByText("PO-1");
  fireEvent.change(screen.getByLabelText("지표"), {
    target: { value: "promise_days" },
  });
  fireEvent.change(screen.getByLabelText("집계 단위"), {
    target: { value: "month" },
  });
  await screen.findByText("PO-1");
  expect(
    await screen.findByRole("columnheader", { name: "약속일" }),
  ).toBeTruthy();
  expect(
    within(screen.getByText("PO-2").closest("tr")!).getByText("미수집"),
  ).toBeTruthy();
  expect(
    within(screen.getByText("PO-1").closest("tr")!).getAllByText("2026-01-01"),
  ).toHaveLength(2);
  expect(
    paths.some(
      (p) =>
        p.includes("metric=promise_days") && p.includes("aggregation=month"),
    ),
  ).toBe(true);
});

const page = (items: unknown[]) => ({
  items,
  total: items.length,
  page: 1,
  page_size: 25,
});
test("opens the selected project library, batch creation and upload controls", async () => {
  const project = {
    id: 11,
    project_code: "ORDER-11",
    is_synthetic: false,
    batches: 0,
    versions: 0,
    awaiting_review: 0,
    failed: 0,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => ({
      ok: true,
      json: async () => {
        if (path.includes("/sources")) return page([project]);
        if (path.includes("/documents"))
          return {
            versions: [],
            categories: ["기타"],
            summary: {
              documents: 0,
              versions: 0,
              approved_current: 0,
              pending_review: 0,
            },
          };
        if (path.includes("/batches")) return { batches: [], total: 0 };
        return page([{ id: 11, label: "ORDER-11" }]);
      },
    })),
  );
  render(
    <MemoryRouter>
      <DataWorkspace screen="T01" user={{ role: "manager" }} />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "ORDER-11" }));
  expect(
    await screen.findByRole("button", { name: "자료 업로드" }),
  ).toBeTruthy();
  fireEvent.click(
    await screen.findByRole("button", { name: "일괄 수집 시작" }),
  );
  expect(await screen.findByText("수집 작업명")).toBeTruthy();
});

test("LOT filters and explicit document category resolve source links", async () => {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      urls.push(path);
      return {
        ok: true,
        json: async () =>
          page(
            path.includes("/data/search")
              ? [
                  {
                    kind: "document",
                    id: 3,
                    day: "2026-01-01",
                    project_code: "P",
                    label: "승인 도면 2",
                    description: "LOT-01",
                    href: "/projects/2?tab=documents&version_id=4",
                  },
                ]
              : [],
          ),
      };
    }),
  );
  render(
    <WorkspacePageSize.Provider value={50}>
      <MemoryRouter>
        <DataWorkspace screen="T02" user={{ role: "viewer" }} />
      </MemoryRouter>
    </WorkspacePageSize.Provider>,
  );
  fireEvent.change(screen.getByLabelText("LOT"), {
    target: { value: "LOT-01" },
  });
  fireEvent.change(screen.getByLabelText("문서 분류"), {
    target: { value: "설계·BOM" },
  });
  expect(urls.some((u) => u.includes("lot=LOT-01"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "자료 조회" }));
  expect(
    (await screen.findByRole("link", { name: "승인 도면 2" })).getAttribute(
      "href",
    ),
  ).toContain("version_id=4");
  expect(
    urls.some(
      (u) =>
        u.includes("/data/search") &&
        u.includes("lot=LOT-01") &&
        u.includes("page_size=50") &&
        u.includes("category="),
    ),
  ).toBe(true);
  expect(screen.queryByRole("checkbox", { name: /가상/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "내용·연결 근거 확인" }));
  const dialog = screen.getByRole("complementary", {
    name: "검색 결과 내용·근거",
  });
  expect(
    within(dialog)
      .getByRole("link", { name: "원본 기록 열기" })
      .getAttribute("href"),
  ).toContain("version_id=4");
  expect(within(dialog).getByText(/검수된 본문에서 찾은/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "미리보기 닫기" }));
  fireEvent.change(screen.getByLabelText("원자료 유형"), {
    target: { value: "process" },
  });
  await waitFor(() =>
    expect(
      urls.some((u) => u.includes("kind=process") && !u.includes("category=")),
    ).toBe(true),
  );
});

test("downloads selected operational fields with the preview snapshot", async () => {
  const posts: unknown[] = [];
  const snapshot = "a".repeat(32);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        return { ok: true, blob: async () => new Blob(["workbook"]) };
      }
      return {
        ok: true,
        json: async () =>
          url.includes("/preview")
            ? {
                ...page([]),
                fields: [
                  "id",
                  "material",
                  "quantity",
                  "reference",
                  "unit",
                  "ordered_on",
                ],
                snapshot,
                as_of: "2026-01-01T00:00:00Z",
                total: 2,
              }
            : page([]),
      };
    }),
  );
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL() {
        return "blob:sample";
      }
      static revokeObjectURL() {}
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  render(
    <MemoryRouter
      initialEntries={["/data/exports?project_id=2&start=2026-01-01"]}
    >
      <DataWorkspace screen="T04" user={{ role: "viewer" }} />
    </MemoryRouter>,
  );
  await screen.findByText(/출력 대상 2건/);
  expect(
    screen.queryByRole("link", { name: "견적별 Excel 다운로드" }),
  ).toBeNull();
  expect(
    screen.queryByRole("checkbox", { name: /가상데이터 포함/ }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "선택 해제" }));
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "CSV 다운로드",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true),
  );
  fireEvent.click(screen.getByRole("button", { name: "전체 선택" }));
  await waitFor(() =>
    expect(
      (screen.getByRole("checkbox", { name: "기록 ID" }) as HTMLInputElement)
        .checked,
    ).toBe(true),
  );
  fireEvent.click(screen.getByRole("button", { name: "기본 항목" }));
  await waitFor(() =>
    expect(
      (screen.getByRole("checkbox", { name: "기록 ID" }) as HTMLInputElement)
        .checked,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "수량" }));
  fireEvent.change(screen.getByLabelText("파일 형식"), {
    target: { value: "xlsx" },
  });
  fireEvent.click(await screen.findByRole("button", { name: "XLSX 다운로드" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toMatchObject({
    area: "purchases",
    project_id: 2,
    start: "2026-01-01",
    include_synthetic: false,
    snapshot,
    format: "xlsx",
  });
  expect((posts[0] as { fields: string[] }).fields).not.toContain("quantity");
});

test("reviews training readiness and starts training only after explicit confirmation", async () => {
  const posts: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit) => {
      if (init.method === "POST") posts.push(JSON.parse(String(init.body)));
      return {
        ok: true,
        json: async () => {
          if (path.includes("/data/training"))
            return {
              ...page([
                {
                  id: 1,
                  project_code: "R1",
                  status: "active",
                  is_synthetic: false,
                  has_actual_cost: false,
                  has_actual_days: false,
                  cost_usable: false,
                  days_usable: false,
                  has_confirmed_quote: false,
                  learnable: false,
                },
              ]),
              as_of: "2026-01-01T00:00:00Z",
              cost_missing: 1,
              days_missing: 1,
              learnable_count: 0,
              paired_truth: 0,
            };
          if (path.endsWith("/models/active"))
            return {
              eval_data: "mixed",
              judgement: {
                cost_mape: {
                  label: "원가 MAPE",
                  value: 3,
                  goal: "≤10",
                  verdict: "혼합 기준",
                },
              },
            };
          if (path.endsWith("/models"))
            return [
              {
                version: 1,
                eval_data: "mixed",
                data_stage: "synthetic",
                n_real: 1,
                n_synthetic: 39,
                is_active: true,
              },
            ];
          if (path.endsWith("/models/dataset"))
            return {
              learnable_real: 0,
              learnable_synthetic: 0,
              real_excluded: 1,
              stage: "synthetic",
            };
          return page([]);
        },
      };
    }),
  );
  render(
    <MemoryRouter>
      <Models />
    </MemoryRouter>,
  );
  expect(await screen.findByRole("link", { name: "R1" })).toBeTruthy();
  expect(await screen.findByText("실제·가상 혼합 평가")).toBeTruthy();
  expect(await screen.findByText("혼합 기준")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "모델 재학습" }));
  expect(posts).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "학습 시작" }));
  await waitFor(() => expect(posts).toEqual([{ include_synthetic: false }]));
});

test("upload updates the selected project's summary without reselecting the project", async () => {
  let versions = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit) => ({
      ok: true,
      json: async () => {
        if (path.includes("/sources"))
          return page([
            {
              id: 11,
              project_code: "ORDER-11",
              is_synthetic: false,
              batches: 0,
              versions,
              awaiting_review: 0,
              failed: 0,
            },
          ]);
        if (path.includes("/documents") && init.method === "POST") {
          versions = 1;
          return { duplicate: false };
        }
        if (path.includes("/documents"))
          return {
            versions: [],
            categories: ["기타"],
            summary: {
              documents: versions,
              versions,
              approved_current: 0,
              pending_review: 0,
            },
          };
        if (path.includes("/batches")) return { batches: [], total: 0 };
        return page([{ id: 11, label: "ORDER-11" }]);
      },
    })),
  );
  render(
    <MemoryRouter initialEntries={["/data/integration?project_id=11"]}>
      <DataWorkspace screen="T01" user={{ role: "manager" }} />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "자료 업로드" }));
  fireEvent.change(screen.getByLabelText(/파일 \(각 20MB/), {
    target: { files: [new File(["data"], "일지.txt", { type: "text/plain" })] },
  });
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: "ORDER-11" })
        .closest("article")
        ?.querySelector('dd[aria-label^="등록 개정"]')
        ?.textContent?.replace(" 건", ""),
    ).toBe("1"),
  );
  expect(await screen.findByText(/업로드 1개 완료/)).toBeTruthy();
});

test("failed worker poll recovers with the same open batch dialog and unsaved input", async () => {
  let failed = 0;
  let sourcesStatus = 200;
  const intervals = vi.spyOn(window, "setInterval");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => ({
      ok: !path.includes("/sources") || sourcesStatus === 200,
      status: path.includes("/sources") ? sourcesStatus : 200,
      json: async () => {
        if (path.includes("/sources") && sourcesStatus !== 200)
          return {
            error: {
              message:
                sourcesStatus === 503
                  ? "수집 상태 일시 오류"
                  : "접근 권한 없음",
            },
          };
        if (path.includes("/sources"))
          return page([
            {
              id: 12,
              project_code: "POLL",
              is_synthetic: false,
              batches: 0,
              versions: 1,
              awaiting_review: 0,
              failed,
            },
          ]);
        if (path.includes("/documents"))
          return {
            versions: [],
            categories: ["기타"],
            summary: {
              documents: 1,
              versions: 1,
              approved_current: 0,
              pending_review: 0,
            },
          };
        if (path.includes("/batches")) return { batches: [], total: 0 };
        return page([{ id: 12, label: "POLL" }]);
      },
    })),
  );
  render(
    <MemoryRouter initialEntries={["/data/integration?project_id=12"]}>
      <DataWorkspace screen="T01" user={{ role: "manager" }} />
    </MemoryRouter>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "일괄 수집 시작" }),
  );
  fireEvent.change(screen.getByLabelText("수집 작업명"), {
    target: { value: "계속 편집 중" },
  });
  const draft = screen.getByLabelText("수집 작업명");
  failed = 1;
  sourcesStatus = 503;
  const poll = intervals.mock.calls.find(([, ms]) => ms === 5000)?.[0];
  expect(typeof poll).toBe("function");
  await act(async () => {
    (poll as () => void)();
  });
  expect((await screen.findByRole("alert")).textContent).toContain(
    "수집 상태 일시 오류",
  );
  expect(screen.getByLabelText("수집 작업명")).toBe(draft);
  expect(
    screen
      .getByRole("button", { name: "POLL" })
      .closest("article")
      ?.querySelector('dd[aria-label^="추출 실패"]')
      ?.textContent?.replace(" 건", ""),
  ).toBe("0");
  sourcesStatus = 200;
  await act(async () => {
    (poll as () => void)();
  });
  await waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: "POLL" })
        .closest("article")
        ?.querySelector('dd[aria-label^="추출 실패"]')
        ?.textContent?.replace(" 건", ""),
    ).toBe("1"),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByLabelText("수집 작업명")).toBe(draft);
  expect((screen.getByLabelText("수집 작업명") as HTMLInputElement).value).toBe(
    "계속 편집 중",
  );
  sourcesStatus = 403;
  await act(async () => {
    (poll as () => void)();
  });
  expect((await screen.findByRole("alert")).textContent).toContain(
    "접근 권한 없음",
  );
  expect(screen.queryByLabelText("수집 작업명")).toBeNull();
});

test("search highlights literal text and clears only the chosen condition while retaining sample scope", async () => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url);
    return {
      ok: true,
      json: async () =>
        page(
          url.includes("/data/search")
            ? [
                {
                  id: 77,
                  kind: "process",
                  project_code: "P77",
                  day: "2026-12-01",
                  label: "A+B 작업 기록",
                  description: "A+B <script> 문자는 원문입니다.",
                  is_synthetic: true,
                  href: "/process/results?record_id=77&include_synthetic=true",
                },
              ]
            : [],
        ),
    };
  });
  render(
    <MemoryRouter
      initialEntries={[
        "/data/search?q=A%2BB&lot=LOT-7&start=2026-12-01&project_id=2&include_synthetic=true&page=3",
      ]}
    >
      <DataWorkspace screen="T02" user={{ role: "viewer" }} />
    </MemoryRouter>,
  );
  const link = await screen.findByRole("link", { name: "A+B 작업 기록" });
  expect(link.querySelector("mark")?.textContent).toBe("A+B");
  const card = link.closest("article")!;
  expect(card.querySelector("script")).toBeNull();
  expect(card.textContent).toContain("<script>");
  const count = urls.length;
  fireEvent.click(screen.getByRole("button", { name: "간결한 목록" }));
  expect(card.parentElement?.classList.contains("compact")).toBe(true);
  expect(urls.length).toBe(count);
  fireEvent.click(
    screen.getByRole("button", { name: "시작일 2026-12-01 조건 해제" }),
  );
  await waitFor(() =>
    expect(
      urls.some((raw) => {
        const u = new URL(raw, "http://test");
        return (
          u.pathname.endsWith("/data/search") &&
          !u.searchParams.has("start") &&
          u.searchParams.get("q") === "A+B" &&
          u.searchParams.get("lot") === "LOT-7" &&
          u.searchParams.get("project_id") === "2" &&
          u.searchParams.get("include_synthetic") === "true" &&
          u.searchParams.get("page") !== "3"
        );
      }),
    ).toBe(true),
  );
});

test("visualization drills into a clipped weekly bucket and distinguishes zero from missing values", async () => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url);
    return {
      ok: true,
      json: async () =>
        url.includes("/series")
          ? {
              items: [],
              total: 3,
              page: 1,
              page_size: 25,
              missing_count: 1,
              synthetic_count: 3,
              as_of: "2026-12-07T00:00:00Z",
              points: [
                { label: "2026-11-30", value: 0 },
                { label: "2026-12-07", value: null },
              ],
            }
          : page([]),
    };
  });
  render(
    <MemoryRouter
      initialEntries={[
        "/data/visualization?area=purchases&metric=promise_days&aggregation=week&start=2026-12-02&end=2026-12-10&include_synthetic=true&page=3",
      ]}
    >
      <DataWorkspace screen="T03" user={{ role: "viewer" }} />
    </MemoryRouter>,
  );
  const bucket = await screen.findByRole("button", {
    name: /2026-11-30.*0 일/,
  });
  expect(
    screen.getByRole("button", { name: /2026-12-07.*미수집/ }),
  ).toBeTruthy();
  expect(screen.queryByRole("checkbox", { name: /가상/ })).toBeNull();
  fireEvent.click(bucket);
  await waitFor(() =>
    expect(
      urls.some((raw) => {
        const u = new URL(raw, "http://test");
        return (
          u.pathname.endsWith("/series") &&
          u.searchParams.get("start") === "2026-12-02" &&
          u.searchParams.get("end") === "2026-12-06" &&
          u.searchParams.get("include_synthetic") === "true" &&
          u.searchParams.get("page") === "1"
        );
      }),
    ).toBe(true),
  );
  fireEvent.click(screen.getByRole("button", { name: "수치표 보기" }));
  expect(
    await screen.findByRole("button", { name: "2026-12-07 기록 보기" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "전체 조회 기간 기록" }));
  expect(
    screen.queryByRole("button", { name: "전체 조회 기간 기록" }),
  ).toBeNull();
});

test("training candidates explain zero versus missing and filter the full query", async () => {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      urls.push(path);
      return {
        ok: true,
        json: async () =>
          path.includes("/data/training")
            ? {
                ...page([
                  {
                    id: 21,
                    project_code: "ZERO-COST",
                    is_synthetic: true,
                    status: "done",
                    has_actual_cost: true,
                    has_actual_days: false,
                    cost_usable: false,
                    days_usable: false,
                    has_confirmed_quote: false,
                    learnable: false,
                  },
                ]),
                candidate_count: 12,
                learnable_count: 8,
                cost_missing: 2,
                days_missing: 3,
                paired_truth: 7,
                as_of: "2026-01-01T00:00:00Z",
              }
            : page([]),
      };
    }),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/data/training?project_id=21&include_synthetic=true&page=3",
      ]}
    >
      <TrainingReview />
    </MemoryRouter>,
  );
  expect(await screen.findByText("정산 원가가 0입니다")).toBeTruthy();
  expect(screen.getByText("실제 소요일수 미입력")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "견적 확인 →" }).getAttribute("href"),
  ).toContain("project_id=21&include_synthetic=true");
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "보완 필요" }));
  await waitFor(() =>
    expect(urls.some((url) => url.includes("readiness=needs_review"))).toBe(
      true,
    ),
  );
  const filtered = new URL(
    [...urls].reverse().find((url) => url.includes("readiness=needs_review"))!,
    "http://localhost",
  );
  expect(filtered.searchParams.get("project_id")).toBe("21");
  expect(filtered.searchParams.get("include_synthetic")).toBe("true");
  expect(filtered.searchParams.get("page")).toBe("1");
});

test("search preview changes without refetching and quote shortcuts retain project scope", async () => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url);
    return {
      ok: true,
      json: async () =>
        page(
          url.includes("/data/search")
            ? [
                {
                  id: 1,
                  kind: "document",
                  project_code: "P2",
                  label: "첫 자료",
                  description: "첫 근거",
                  day: "2026-12-01",
                  href: "/projects/2?tab=documents&version_id=1",
                },
                {
                  id: 2,
                  kind: "document",
                  project_code: "P2",
                  label: "두 번째 자료",
                  description: "다른 근거",
                  day: "2026-12-02",
                  href: "/projects/2?tab=documents&version_id=2",
                },
              ]
            : [],
        ),
    };
  });
  render(
    <MemoryRouter
      initialEntries={[
        "/data/search?project_id=2&include_synthetic=true&page=3&q=모터",
      ]}
    >
      <DataWorkspace screen="T02" user={{ role: "viewer" }} />
    </MemoryRouter>,
  );
  const source = await screen.findByRole("link", { name: "두 번째 자료" });
  const requests = urls.length;
  fireEvent.click(
    within(source.closest("article")!).getByRole("button", {
      name: "내용·연결 근거 확인",
    }),
  );
  const preview = within(
    screen.getByRole("complementary", { name: "검색 결과 내용·근거" }),
  );
  expect(preview.getByRole("heading", { name: "두 번째 자료" })).toBeTruthy();
  expect(
    preview.getByRole("link", { name: "원본 기록 열기" }).getAttribute("href"),
  ).toContain("version_id=2");
  expect(urls.length).toBe(requests);
  expect(
    screen
      .getByRole("link", { name: "프로젝트 자료실에서 AI 검색" })
      .getAttribute("href"),
  ).toBe("/projects/2?tab=documents&include_synthetic=true");
  fireEvent.click(screen.getByRole("button", { name: "견적·계약 찾기" }));
  await waitFor(() =>
    expect(
      urls.some((raw) => {
        const query = new URL(raw, "http://test").searchParams;
        return (
          query.get("category") === "견적·계약" &&
          query.get("kind") === "document" &&
          query.get("project_id") === "2" &&
          query.get("q") === "모터" &&
          query.get("include_synthetic") === "true" &&
          query.get("page") !== "3"
        );
      }),
    ).toBe(true),
  );
  await waitFor(() => expect(within(screen.getByRole("complementary", { name: "검색 결과 내용·근거" })).getByRole("heading", { name: "첫 자료" })).toBeTruthy());
});

test("demo question switches to semantic search and clears unrelated filters", async () => {
  const paths: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    paths.push(input);
    return {ok:true,json:async()=> input.includes("/demo-projects") ? {items:[{id:412,project_code:"SAMPLE-LIBRARY-CONVEYOR",name:"샘플 컨베이어",documents:5,versions:6,searchable:4,review:1}]} : page([])};
  }));
  render(<MemoryRouter initialEntries={["/data/search?project_id=2&lot=OLD&page=3"]}><DataWorkspace screen="T02" user={{role:"viewer"}} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button",{name:"500kg 정도의 자동차 부품을 운반하는 설비 사양을 찾아줘"}));
  await waitFor(()=> expect(paths.some(raw=>{
    const u=new URL(raw,"http://test");
    return u.pathname.endsWith("/data/search") && u.searchParams.get("mode")==="semantic" && u.searchParams.get("kind")==="document" && u.searchParams.get("sample_only")==="true" && u.searchParams.get("include_synthetic")==="true" && !u.searchParams.has("project_id") && !u.searchParams.has("lot");
  })).toBe(true));
});
