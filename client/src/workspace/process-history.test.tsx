import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ProcessHistory } from "../pages/process/review";

const event = {
  id: "event:81",
  entity_id: 9,
  project_id: 2,
  occurred_at: "2026-12-06T02:00:00Z",
  actor: "작업 담당",
  action: "process.material-usages.updated",
  is_synthetic: false,
  before: {
    lot: "IN-1",
    result_lot: "OUT-1",
    quantity: "10.000",
    operator: "이전 담당",
    is_rework: true,
  },
  after: {
    lot: "IN-1",
    result_lot: "OUT-1",
    quantity: "5.000",
    unit: "EA",
    operator: null,
    is_rework: false,
    receipt_id: 11,
    result_id: 22,
    process_code: "조립",
  },
};
const paths: URL[] = [];
beforeEach(() => {
  paths.length = 0;
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  vi.stubGlobal("fetch", async (path: string) => {
    paths.push(new URL(path, "http://test"));
    return {
      ok: true,
      json: async () => ({
        items: path.includes("/process/history") ? [event] : [],
        total: 1,
        page: 1,
        page_size: 25,
      }),
    };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("traces a complete LOT on submit and retains scope when following a production LOT", async () => {
  render(
    <MemoryRouter
      initialEntries={[
        "/process/history?project_id=2&include_synthetic=true&page=3",
      ]}
    >
      <ProcessHistory />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "OUT-1" });
  const count = paths.length;
  await userEvent.type(screen.getByLabelText("LOT"), "IN-NEW");
  expect(paths.length).toBe(count);
  await userEvent.click(screen.getByRole("button", { name: "LOT 추적" }));
  await screen.findByRole("button", { name: "OUT-1" });
  expect(paths.at(-1)!.searchParams.get("lot")).toBe("IN-NEW");
  await userEvent.click(screen.getByRole("button", { name: "OUT-1" }));
  await screen.findByRole("button", { name: "OUT-1" });
  const params = paths.at(-1)!.searchParams;
  expect(params.get("lot")).toBe("OUT-1");
  expect(params.get("page")).toBe("1");
  expect(params.get("project_id")).toBe("2");
  expect(params.get("include_synthetic")).toBe("true");
  expect((screen.getByLabelText("LOT") as HTMLInputElement).value).toBe(
    "OUT-1",
  );
});

it("compares changed fields including cleared values and retains exact source identifiers", async () => {
  render(
    <MemoryRouter
      initialEntries={["/process/history?project_id=2&include_synthetic=true"]}
    >
      <ProcessHistory />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "event:81 변경 상세" }),
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "투입 수정 · 변경 상세" }),
  );
  const quantity = dialog.getByRole("row", { name: /수량.*10.000.*5.000/ });
  expect(quantity).toBeTruthy();
  expect(
    dialog.getByRole("row", { name: /작업자.*이전 담당.*미수집/ }),
  ).toBeTruthy();
  expect(dialog.getByRole("row", { name: /재작업.*예.*아니요/ })).toBeTruthy();
  expect(
    dialog.getByRole("link", { name: "입고·사용 이력" }).getAttribute("href"),
  ).toContain("receipt_id=11");
  const href = dialog
    .getByRole("link", { name: "연결 공정 실적" })
    .getAttribute("href")!;
  expect(href).toContain("record_id=22");
  expect(href).toContain("include_synthetic=true");
});

it("labels receipt dates without inventing a time and labels result LOTs as production LOTs", async () => {
  vi.stubGlobal("fetch", async (path: string) => ({
    ok: true,
    json: async () => ({
      items: path.includes("/references/")
        ? []
        : [
            {
              ...event,
              id: "receipt:11",
              entity_id: 11,
              action: "receipt.created",
              occurred_at: "2026-12-05T15:00:00Z",
              before: null,
              after: { lot: "IN-2", quantity: "0.000", unit: "EA" },
            },
            {
              ...event,
              id: "event:82",
              action: "process.results.created",
              before: null,
              after: {
                lot: "OUT-2",
                started_at: "2026-12-06T00:00:00Z",
                ended_at: "2026-12-06T01:00:00Z",
              },
            },
          ],
      total: 2,
      page: 1,
      page_size: 25,
    }),
  }));
  render(
    <MemoryRouter>
      <ProcessHistory />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "OUT-2" });
  expect(screen.getByText("입고일 · 시각 미수집")).toBeTruthy();
  const resultCard = screen
    .getByRole("button", { name: "OUT-2" })
    .closest("article")!;
  expect(within(resultCard).getByText("생산 LOT")).toBeTruthy();
  expect(within(resultCard).queryByText("입고 LOT")).toBeNull();
  expect(within(resultCard).getByText(/실제 작업/)).toBeTruthy();
  expect(screen.getByText("0.000 EA")).toBeTruthy();
});

it("retries a failed query without presenting it as an empty history", async () => {
  let fail = true;
  vi.stubGlobal("fetch", async () =>
    fail
      ? {
          ok: false,
          status: 503,
          json: async () => ({ error: { message: "이력 조회 일시 오류" } }),
        }
      : {
          ok: true,
          json: async () => ({ items: [], total: 0, page: 1, page_size: 25 }),
        },
  );
  render(
    <MemoryRouter>
      <ProcessHistory />
    </MemoryRouter>,
  );
  await screen.findByText("이력 조회 일시 오류");
  expect(screen.queryByText("조회된 공정 이력이 없습니다.")).toBeNull();
  fail = false;
  await userEvent.click(
    screen.getByRole("button", { name: "이력 다시 불러오기" }),
  );
  await screen.findByText("조회된 공정 이력이 없습니다.");
});

it("shows inline changes and preserves LOT scope while switching history kind and order", async () => {
  render(
    <MemoryRouter
      initialEntries={[
        "/process/history?lot=IN-1&project_id=2&include_synthetic=true&page=3",
      ]}
    >
      <ProcessHistory />
    </MemoryRouter>,
  );
  await screen.findByText("핵심 변경");
  const preview = screen.getByText("핵심 변경").parentElement!;
  expect(preview.textContent).toContain("수량");
  expect(preview.textContent).toContain("10.000");
  expect(preview.textContent).toContain("5.000");
  await userEvent.click(
    screen.getByRole("button", { name: "자재 투입" }),
  );
  await userEvent.selectOptions(screen.getByLabelText("변경 유형"), "changed");
  await userEvent.selectOptions(screen.getByLabelText("이력 정렬"), "oldest");
  await waitFor(() =>
    expect(
      paths.some(
        (url) =>
          url.pathname.endsWith("/process/history") &&
          url.searchParams.get("history_kind") === "material-usages" &&
          url.searchParams.get("history_order") === "oldest" &&
          url.searchParams.get("history_change") === "changed" &&
          url.searchParams.get("lot") === "IN-1" &&
          url.searchParams.get("include_synthetic") === "true" &&
          url.searchParams.get("page") !== "3",
      ),
    ).toBe(true),
  );
});
