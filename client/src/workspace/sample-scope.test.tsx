// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { SampleScope } from "../components/sample-scope";
import { sampleMenuHref } from "./sample-scope";

function Location() { const l = useLocation(); return <output aria-label="주소">{l.search}</output>; }
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("enables sample records, selects a project, clears blocking filters and turns off cleanly", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => [
    { id: 415, project_code: "SAMPLE-FLOW-01", name: "연계샘플", is_synthetic: true },
    { id: 8, project_code: "REAL-01", name: "실제", is_synthetic: false },
  ] })));
  render(<MemoryRouter initialEntries={["/process/results?tab=plans&start=2026-12-11&record_id=99&page=4"]}><SampleScope /><Location /></MemoryRouter>);
  await userEvent.click(screen.getByRole("checkbox", { name: "샘플 데이터 포함" }));
  await screen.findByRole("option", { name: "SAMPLE-FLOW-01 · 연계샘플" });
  expect(screen.queryByRole("option", { name: /REAL-01/ })).toBeNull();
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "연계 샘플 프로젝트" }), "415");
  const q = new URLSearchParams(screen.getByLabelText("주소").textContent!);
  expect(q.get("include_synthetic")).toBe("true");
  expect(q.get("project_id")).toBe("415");
  expect(q.get("tab")).toBe("plans");
  expect(q.get("range")).toBe("all");
  for (const key of ["start", "record_id", "page"]) expect(q.has(key)).toBe(false);
  await userEvent.click(screen.getByRole("checkbox", { name: "샘플 데이터 포함" }));
  expect(screen.getByLabelText("주소").textContent).toBe("?tab=plans");
});

test("menu scope retains only synthetic/project selection and opens all production dates", () => {
  const href = sampleMenuHref("/dashboard/production", "?project_id=415&include_synthetic=true&start=2026-12-11&record_id=6&tab=plans");
  const q = new URL(href, "http://localhost").searchParams;
  expect(Object.fromEntries(q)).toEqual({ include_synthetic: "true", range: "all", project_id: "415", task_status: "all" });
  expect(sampleMenuHref("/process/conditions", "?project_id=5&include_synthetic=false")).toBe("/process/conditions");
});
