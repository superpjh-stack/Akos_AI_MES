// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { WorkStandards } from "../pages/master";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("approving and revising a work standard preserves the approved steps", async () => {
  const draft = {
    id: 1,
    version: 1,
    revision: 1,
    code: "S-WELD",
    process_code: "WELD",
    product_code: "P01",
    effective_on: "2026-12-05",
    status: "draft",
    active: true,
    ordered_steps: [{ instruction: "맞춤", condition: null, check_item: null }],
    document_version_id: null,
    document: null,
    is_current: true,
  };
  let rows = [draft];
  const fakeFetch = vi.fn(async (path: string, init: RequestInit) => {
    if (path.endsWith("/approve")) {
      expect(JSON.parse(String(init.body))).toEqual({ version: 1 });
      rows = [{ ...draft, version: 2, status: "approved" }];
    } else if (init.method === "PUT") {
      const body = JSON.parse(String(init.body));
      expect(body.version).toBe(2);
      rows = [
        {
          ...rows[0],
          ...body,
          id: 2,
          revision: 2,
          version: 3,
          status: "draft",
        },
        { ...rows[0], is_current: false },
      ];
    }
    return {
      ok: true,
      json: async () =>
        init.method === "GET"
          ? { items: rows, total: rows.length, page: 1, page_size: 25 }
          : rows[0],
    };
  });
  vi.stubGlobal("fetch", fakeFetch);
  render(
    <MemoryRouter>
      <WorkStandards admin />
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "승인" }));
  await user.click(await screen.findByRole("button", { name: "개정" }));
  const instruction = screen.getByRole("textbox", { name: "작업 1" });
  await user.clear(instruction);
  await user.type(instruction, "개선된 맞춤");
  await user.click(screen.getByRole("button", { name: "초안 저장" }));

  const oldRevision = await screen.findByRole("article", {
    name: "S-WELD 개정 1",
  });
  const newRevision = screen.getByRole("article", { name: "S-WELD 개정 2" });
  expect(within(oldRevision).getByText("맞춤")).toBeTruthy();
  expect(within(oldRevision).getByText("승인됨")).toBeTruthy();
  expect(within(newRevision).getByText("개선된 맞춤")).toBeTruthy();
  expect(within(newRevision).getByText("초안")).toBeTruthy();
});

test("discarding the latest draft leaves the applied revision available for retirement", async () => {
  const common = {
    code: "S-RETIRE",
    process_code: "WELD",
    product_code: "P01",
    effective_on: "2020-01-01",
    active: true,
    ordered_steps: [{ instruction: "용접", condition: null, check_item: null }],
    document_version_id: null,
    document: null,
  };
  let rows = [
    {
      ...common,
      id: 2,
      version: 3,
      revision: 2,
      status: "draft",
      is_current: true,
      can_retire: false,
    },
    {
      ...common,
      id: 1,
      version: 2,
      revision: 1,
      status: "approved",
      is_current: false,
      can_retire: true,
    },
  ];
  const fakeFetch = vi.fn(async (path: string, init: RequestInit) => {
    if (init.method === "POST") {
      const row = rows.find((item) => path.endsWith(`/${item.id}/deactivate`))!;
      expect(JSON.parse(String(init.body))).toEqual({ version: row.version });
      rows = rows.map((item) =>
        item.id === row.id
          ? { ...item, active: false, can_retire: false }
          : item,
      );
    }
    return {
      ok: true,
      json: async () => ({
        items: rows,
        total: rows.length,
        page: 1,
        page_size: 25,
      }),
    };
  });
  vi.stubGlobal("fetch", fakeFetch);
  render(
    <MemoryRouter>
      <WorkStandards admin />
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  const draft = await screen.findByRole("article", { name: "S-RETIRE 개정 2" });
  await user.click(within(draft).getByRole("button", { name: "초안 폐기" }));
  expect(await screen.findByText("초안을 폐기했습니다.")).toBeTruthy();
  const applied = await screen.findByRole("article", {
    name: "S-RETIRE 개정 1",
  });
  expect(within(applied).getByText("활성")).toBeTruthy();
  await user.click(
    within(applied).getByRole("button", { name: "승인 개정 비활성화" }),
  );
  expect(await screen.findByText("승인 개정을 비활성화했습니다.")).toBeTruthy();
  const retired = await screen.findByRole("article", {
    name: "S-RETIRE 개정 1",
  });
  expect(within(retired).getByText("비활성")).toBeTruthy();
});
