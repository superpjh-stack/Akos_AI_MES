// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  ProcessAnalytics,
  ProcessResults,
  ProcessConditions,
} from "../pages/process";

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

test("records a LOT usage from the material tab and refreshes the list", async () => {
  const usages: object[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit) => {
      let data: object = { items: [], total: 0, page: 1, page_size: 25 };
      if (path.startsWith("/api/platform/projects"))
        data = [{ id: 2, project_code: "P02", name: "조립" }];
      if (path.includes("/references/receipts")) {
        const query = new URL(path, "http://localhost").searchParams;
        const page = Number(query.get("page"));
        data = {
          items:
            page === 2
              ? [{ id: 4, unit: "EA", label: "LOT-1 · GR1 · 잔량 5 EA" }]
              : [{ id: 6, unit: "EA", label: "LOT-2 · GR2 · 잔량 7 EA" }],
          page,
          total: 26,
          page_size: 25,
        };
      }
      if (path.includes("/references/results"))
        data = {
          items: [{ id: 3, process_code: "ASSEMBLY", label: "작업 3" }],
          total: 1,
          page: 1,
          page_size: 25,
        };
      if (path.includes("/material-usages")) {
        if (init.method === "POST") {
          const body = JSON.parse(String(init.body));
          expect(body).toMatchObject({
            project_id: 2,
            receipt_id: 4,
            result_id: 3,
            quantity: "2",
            unit: "EA",
          });
          data = {
            ...body,
            id: 5,
            version: 1,
            lot: "LOT-1",
            receipt_reference: "GR1",
          };
          usages.push(data);
        } else {
          data = {
            items: usages,
            total: usages.length,
            page: 1,
            page_size: 25,
          };
        }
      }
      return { ok: true, json: async () => data };
    }),
  );
  render(
    <MemoryRouter initialEntries={["/process/results?project_id=2"]}>
      <ProcessResults writable />
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "자재 투입" }));
  await user.click(screen.getByRole("button", { name: "자재 투입 등록" }));
  const stockPages = await screen.findByRole("group", {
    name: "입고 LOT 선택 항목",
  });
  await user.click(within(stockPages).getByRole("button", { name: "다음" }));
  await screen.findByRole("option", { name: /LOT-1/ });
  await user.selectOptions(screen.getByLabelText("입고 LOT"), "4");
  await user.selectOptions(screen.getByLabelText("작업 실적"), "3");
  await user.type(screen.getByLabelText("투입 수량"), "2");
  await user.click(screen.getByRole("button", { name: "저장" }));
  expect(await screen.findByRole("link", { name: "LOT-1" })).toBeTruthy();
});

test("reader sees the work lists without registration controls", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ items: [], total: 0, page: 1, page_size: 25 }),
    })),
  );
  render(
    <MemoryRouter>
      <ProcessResults writable={false} />
    </MemoryRouter>,
  );
  await screen.findByText("조회된 작업 실적이 없습니다");
  expect(screen.queryByRole("button", { name: "작업 실적 등록" })).toBeNull();
});

test("editing a quantity preserves exact timestamps unless each time is changed", async () => {
  const started = "2026-12-05T03:00:45.123456Z";
  const ended = "2026-12-05T04:14:03.987654Z";
  const result = {
    id: 3,
    version: 1,
    project_id: 2,
    process_code: "ASSEMBLY",
    quantity: "1",
    hours: "1",
    unit: "EA",
    started_at: started,
    ended_at: ended,
  };
  const sent: { started_at: string; ended_at: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit) => {
      let data: object = { items: [], total: 0, page: 1, page_size: 25 };
      if (path.startsWith("/api/platform/projects"))
        data = [{ id: 2, project_code: "P02", name: "조립" }];
      else if (init.method === "PUT") {
        sent.push(JSON.parse(String(init.body)));
        data = result;
      } else if (path.startsWith("/api/workspace/process/results")) {
        data = { items: [result], total: 1, page: 1, page_size: 25 };
      }
      return { ok: true, json: async () => data };
    }),
  );
  render(
    <MemoryRouter
      initialEntries={["/process/results?project_id=2&tab=results"]}
    >
      <ProcessResults writable />
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "수정" }));
  const quantity = screen.getByLabelText("완료 수량");
  await user.clear(quantity);
  await user.type(quantity, "2");
  await user.click(screen.getByRole("button", { name: "저장" }));
  expect(sent[0]).toMatchObject({ started_at: started, ended_at: ended });

  await user.click(await screen.findByRole("button", { name: "수정" }));
  const endTime = screen.getByLabelText("종료 시각 (서울)");
  await user.clear(endTime);
  await user.type(endTime, "2026-12-05T13:14:30.789123");
  await user.click(screen.getByRole("button", { name: "저장" }));
  expect(sent[1]).toMatchObject({
    started_at: started,
    ended_at: "2026-12-05T13:14:30.789123+09:00",
  });
});

test("analysis exposes the remaining evidence and explains an empty evidence page", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path.includes("/references/"))
        return {
          ok: true,
          json: async () => ({ items: [], total: 0, page: 1, page_size: 25 }),
        };
      const page = Number(
        new URL(path, "http://localhost").searchParams.get("page"),
      );
      return {
        ok: true,
        json: async () => ({
          as_of: "2026-12-05T12:00:00Z",
          filters: { page, page_size: 1 },
          series: {
            planned_hours: [],
            actual_hours: [],
            rework_rate: [],
            lead_time_hours: [],
          },
          metrics: [
            {
              key: "actual_hours",
              label: "실적 공수",
              value: 2,
              unit: "h",
              formula: "작업 공수 합계",
            },
          ],
          evidence_total: 2,
          evidence:
            page > 2
              ? []
              : [
                  {
                    kind: "process_result",
                    id: page,
                    project_id: 2,
                    label: `실적 #${page}`,
                    href: `/process/results?project_id=2&record_id=${page}&tab=results`,
                  },
                ],
        }),
      };
    }),
  );
  render(
    <MemoryRouter initialEntries={["/process/analytics?page=3&page_size=1"]}>
      <ProcessAnalytics />
    </MemoryRouter>,
  );
  expect(
    await screen.findByText("이 페이지에 표시할 근거가 없습니다."),
  ).toBeTruthy();
  expect(screen.getByText("실적 공수")).toBeTruthy();
  await userEvent.click(
    screen.getByText("집계 근거 펼치기 · 원본 계획과 실적"),
  );
  await userEvent.click(screen.getByRole("button", { name: "이전" }));
  expect(
    (await screen.findByRole("link", { name: "실적 #2" })).getAttribute("href"),
  ).toContain("record_id=2&tab=results");
  expect(screen.getByText("전체 근거 2건 중 이 페이지 1건")).toBeTruthy();
});

test("condition cards show zero bounds, exact standard evidence and prior revision navigation", async () => {
  const row = {
    id: 12,
    project_id: 2,
    version: 1,
    revision: 2,
    previous_id: 9,
    parameter: "압력",
    process_code: "CUT",
    value: 0,
    lower: 0,
    upper: 5,
    unit: "bar",
    standard_code: "S-CUT",
    standard_revision: 3,
    applied_on: "2026-12-01",
    is_synthetic: true,
    cancelled_at: null,
    superseded_at: null,
  };
  const fetcher = vi.fn(async (url: string) => ({
    ok: true,
    json: async () =>
      url.includes("/platform/projects")
        ? []
        : {
            items: url.includes("/conditions") ? [row] : [],
            total: 1,
            page: 1,
            page_size: 25,
            summary: { current: 25, outside: 5, missing: 3 },
          },
  }));
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter
      initialEntries={[
        "/process/conditions?project_id=2&include_synthetic=true",
      ]}
    >
      <ProcessConditions writable />
    </MemoryRouter>,
  );
  const standard = await screen.findByRole("link", { name: "S-CUT · 개정 3" });
  expect(standard.getAttribute("href")).toContain("revision=3");
  expect(standard.getAttribute("href")).toContain("include_synthetic=true");
  expect(screen.getByText("하한 0 ~ 상한 5 bar")).toBeTruthy();
  expect(screen.queryByRole("checkbox", { name: /가상/ })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "개정" }));
  expect(screen.getByRole("dialog", { name: "작업 조건 개정" })).toBeTruthy();
  expect(screen.getByText("개정 전 조건 · 2차")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "닫기" }));
  await userEvent.click(screen.getByRole("button", { name: "이전 개정 확인" }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) =>
          url.includes("record_id=9") &&
          !url.includes("condition_status=current"),
      ),
    ).toBe(true),
  );
});

test("process comparison distinguishes missing plans from zero and preserves scope in evidence links", async () => {
  vi.stubGlobal("fetch", async (url: string) => ({
    ok: true,
    json: async () =>
      url.includes("/references/")
        ? { items: [], total: 0 }
        : {
            as_of: "2026-12-06T00:00:00Z",
            filters: { page: 1, page_size: 25 },
            metrics: [],
            evidence: [],
            evidence_total: 0,
            synthetic_count: 0,
            series: {
              planned_hours: [
                { label: "CUT", value: 0 },
                { label: "PACK", value: null },
              ],
              actual_hours: [
                { label: "CUT", value: 2 },
                { label: "PACK", value: 3 },
              ],
              rework_rate: [
                { label: "CUT", value: 0 },
                { label: "PACK", value: 50 },
              ],
              lead_time_hours: [
                { label: "CUT", value: 1 },
                { label: "PACK", value: 2 },
              ],
            },
          },
  }));
  render(
    <MemoryRouter
      initialEntries={[
        "/process/analytics?project_id=2&start=2026-12-01&include_synthetic=true",
      ]}
    >
      <ProcessAnalytics />
    </MemoryRouter>,
  );
  const table = await screen.findByRole("table");
  const cut = within(table).getByRole("row", { name: /CUT/ });
  const pack = within(table).getByRole("row", { name: /PACK/ });
  expect(cut.textContent).toContain("+2 h");
  expect(pack.textContent).toContain("미수집");
  expect(
    within(cut).getByRole("link", { name: "작업 실적" }).getAttribute("href"),
  ).toContain("start=2026-12-01");
  const history = within(cut)
    .getByRole("link", { name: "전체 기간 변경 이력" })
    .getAttribute("href")!;
  expect(history).toContain("process_code=CUT");
  expect(history).toContain("include_synthetic=true");
  expect(history).not.toContain("start=");
  await userEvent.selectOptions(screen.getByLabelText("비교 정렬"), "rework");
  expect(within(table).getAllByRole("row")[1].textContent).toContain("PACK");
  expect(screen.queryByRole("checkbox", { name: /가상/ })).toBeNull();
});
