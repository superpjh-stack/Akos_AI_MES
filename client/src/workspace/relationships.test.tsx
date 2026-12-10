import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { navigation } from "../navigation";
import { RelatedWork } from "../components/related-work";
import { FatResults } from "../pages/fat/results";
import { QualityStandards } from "../pages/master/quality";
import { DataWorkspace } from "../pages/data";
import { QuotePicker } from "../pages/estimating/selection";
import {
  relatedHref,
  relatedScreens,
  relatedWork,
  relationshipContext,
} from "./relationships";

const page = { items: [], total: 0, page: 1, page_size: 25 };
function mock() {
  const calls = vi.fn(async () => ({ ok: true, json: async () => page }));
  vi.stubGlobal("fetch", calls);
  return calls;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("covers every registered screen with existing destinations and enforces both source and destination roles", () => {
  const screens = navigation.flatMap((group) => group.items);
  expect(Object.keys(relatedScreens).sort()).toEqual(
    screens.map((s) => s.id).sort(),
  );
  for (const source of screens) {
    expect(relatedScreens[source.id].length).toBeGreaterThan(0);
    expect(new Set(relatedScreens[source.id]).size).toBe(
      relatedScreens[source.id].length,
    );
    for (const target of relatedScreens[source.id]) {
      expect(target).not.toBe(source.id);
      expect(screens.some((s) => s.id === target)).toBe(true);
    }
    for (const role of [
      "admin",
      "manager",
      "estimator",
      "buyer",
      "quality",
      "viewer",
      "unknown",
    ]) {
      const links = relatedWork(source.id, role, new URLSearchParams());
      if (!source.roles.includes(role)) expect(links).toEqual([]);
      for (const link of links) expect(link.roles).toContain(role);
    }
  }
  expect(
    relatedWork("K02", "viewer", new URLSearchParams()).map((s) => s.id),
  ).not.toContain("K03");
  expect(
    relatedWork("M01", "quality", new URLSearchParams()).map((s) => s.id),
  ).not.toContain("S02");
});

it("does not reuse record IDs, output LOTs, dates or pagination across unrelated data types", () => {
  const source = new URLSearchParams(
    "project_id=7&include_synthetic=true&record_id=42&receipt_id=8&lot=OUTPUT&page=4&tab=plans&status=FAIL&start=2026-01-01&end=2026-01-31",
  );
  expect(relatedHref("O01", "P02", source)).toBe(
    "/procurement/materials?project_id=7&include_synthetic=true",
  );
  expect(relatedHref("O01", "O04", source)).toBe(
    "/process/history?project_id=7&include_synthetic=true&lot=OUTPUT",
  );
  expect(relatedHref("P01", "P03", source)).toBe(
    "/procurement/risks?project_id=7&include_synthetic=true&start=2026-01-01&end=2026-01-31",
  );
  expect(relatedHref("P01", "P02", source)).not.toContain("start=");
});

it("keeps compatible data export scope while translating FAT item names and dropping cohort dates", () => {
  const params = new URLSearchParams(
    "project_id=7&include_synthetic=true&item_code=IO&start=2026-01-01&end=2026-01-31&page=3",
  );
  expect(relatedHref("K02", "F01", params)).toBe(
    "/fat/results?project_id=7&include_synthetic=true&item=IO&latest_only=true",
  );
  expect(relatedHref("F02", "K02", new URLSearchParams("item=IO"))).toBe(
    "/kpi/quality?item_code=IO",
  );
  const data = new URLSearchParams(
    "project_id=7&area=process&start=2026-01-01&metric=hours&fields=id&page=3",
  );
  expect(relatedHref("T03", "T04", data)).toBe(
    "/data/exports?project_id=7&start=2026-01-01&area=process",
  );
});

it("resolves legacy details without confusing project and quote IDs", () => {
  const project = relationshipContext("/projects/12", "?tab=documents")!;
  expect(project.id).toBe("D04");
  expect(project.params.get("project_id")).toBe("12");
  const quote = relationshipContext("/quotes/95", "")!;
  expect(relatedHref(quote.id, "Q02", quote.params)).toBe(
    "/estimating/predictions?quote_id=95",
  );
  expect(quote.params.has("project_id")).toBe(false);
  expect(relationshipContext("/not-a-screen", "")).toBeNull();
});

it("clicks a related quality link and sends the intended item and project to the FAT API", async () => {
  const calls = mock();
  render(
    <MemoryRouter
      initialEntries={[
        "/kpi/quality?project_id=7&item_code=IO&include_synthetic=true&start=2026-01-01",
      ]}
    >
      <Routes>
        <Route path="/kpi/quality" element={<RelatedWork role="quality" />} />
        <Route path="/fat/results" element={<FatResults writable={false} />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(
    screen.queryByRole("link", { name: "관련 업무: KPI 관리" }),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole("link", { name: "관련 업무: FAT시험결과관리" }),
  );
  await waitFor(() =>
    expect(
      calls.mock.calls.some((args) => {
        const url = new URL(String((args as unknown[])[0]), "http://test");
        return (
          url.pathname === "/api/platform/fat-results" &&
          url.searchParams.get("item") === "IO" &&
          url.searchParams.get("project_id") === "7" &&
          url.searchParams.get("include_synthetic") === "true" &&
          !url.searchParams.has("start")
        );
      }),
    ).toBe(true),
  );
});

it.each([false, true])(
  "shows the quality audit link only with administrator access (%s)",
  async (admin) => {
    mock();
    render(
      <MemoryRouter>
        <QualityStandards admin={admin} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "품질기준 관리" });
    expect(!!screen.queryByRole("link", { name: "기준정보 변경 이력" })).toBe(
      admin,
    );
  },
);

it("retains synthetic document scope when returning to integration without a project", async () => {
  mock();
  render(
    <MemoryRouter
      initialEntries={["/data/search?include_synthetic=true&kind=document"]}
    >
      <DataWorkspace screen="T02" user={{ role: "viewer" }} />
    </MemoryRouter>,
  );
  const href = (
    await screen.findByRole("link", { name: "자료 등록·검수" })
  ).getAttribute("href")!;
  expect(href).toBe("/data/integration?include_synthetic=true");
});

it("limits the quote picker to the linked project", async () => {
  const calls = mock();
  render(
    <MemoryRouter
      initialEntries={[
        "/estimating/predictions?project_id=17&include_synthetic=true",
      ]}
    >
      <QuotePicker title="프로젝트 견적 선택" />
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(
      calls.mock.calls.some((args) => {
        const url = new URL(String((args as unknown[])[0]), "http://test");
        return (
          url.pathname === "/api/quotes" &&
          url.searchParams.get("project_id") === "17"
        );
      }),
    ).toBe(true),
  );
});

it("uses loaded record provenance for synthetic legacy detail navigation", () => {
  render(
    <MemoryRouter initialEntries={["/projects/12?tab=documents"]}>
      <RelatedWork
        role="viewer"
        scope={{ project_id: 12, include_synthetic: true }}
      />
    </MemoryRouter>,
  );
  expect(
    screen
      .getByRole("link", { name: "관련 업무: 생산현황분석" })
      .getAttribute("href"),
  ).toBe("/dashboard/production?project_id=12&include_synthetic=true");
  expect(
    screen.queryByRole("link", { name: "관련 업무: 견적데이터관리" }),
  ).toBeNull();
});
