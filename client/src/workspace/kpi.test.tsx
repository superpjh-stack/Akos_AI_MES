import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { KpiReport, KpiSettings } from "../pages/kpi";
import { WorkspacePageSize } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const page = { page: 1, page_size: 10, total: 0, items: [] };
const definition = {
  id: 2,
  key: "hours",
  name: "작업 공수",
  formula_key: "actual_hours",
  direction: "lower",
  unit: "h",
  active: true,
  version: 1,
};
const catalog = {
  items: [definition],
  formulas: [
    {
      key: "actual_hours",
      unit: "h",
      label: "실적 공수 · 일 합계",
      domain: "productivity",
    },
  ],
};
function mock(
  handler: (url: URL, init: RequestInit) => { data: object; status?: number },
) {
  const calls = vi.fn(async (path: string, init: RequestInit) => {
    const { data, status = 200 } = handler(
      new URL(path, "http://localhost"),
      init,
    );
    return { ok: status < 400, status, json: async () => data };
  });
  vi.stubGlobal("fetch", calls);
  return calls;
}
const report = {
  as_of: "2026-12-01T03:00:00Z",
  metrics: [],
  rows: { ...page, total: 16 },
  trends: [],
  series: { final_failures: [] },
  comparisons: [],
  target_trend: [],
  synthetic_count: 0,
  evidence: [
    {
      kind: "process_result",
      id: 19,
      href: "/process/results?record_id=19&project_id=7",
      label: "실적 #19",
    },
  ],
};
it("keeps explicit page size and process scope when paging exact evidence", async () => {
  const calls = mock((url) => ({
    data: url.pathname.endsWith("productivity") ? report : page,
  }));
  render(
    <MemoryRouter
      initialEntries={["/kpi/productivity?page_size=10&process_code=CUT"]}
    >
      <WorkspacePageSize.Provider value={50}>
        <KpiReport domain="productivity" />
      </WorkspacePageSize.Provider>
    </MemoryRouter>,
  );
  expect(
    (await screen.findByRole("link", { name: "실적 #19" })).getAttribute(
      "href",
    ),
  ).toBe("/process/results?record_id=19&project_id=7");
  fireEvent.click(screen.getByRole("button", { name: "다음" }));
  await waitFor(() =>
    expect(
      calls.mock.calls.some(
        ([p]) =>
          p.includes("/productivity") &&
          p.includes("page=2") &&
          p.includes("page_size=10") &&
          p.includes("process_code=CUT"),
      ),
    ).toBe(true),
  );
});
it("changes between FAT and historical claim evidence with the same project and period", async () => {
  const calls = mock((url) => ({
    data: url.pathname.endsWith("quality")
      ? {
          ...report,
          evidence:
            url.searchParams.get("evidence_kind") === "claims"
              ? [
                  {
                    kind: "project",
                    id: 7,
                    label: "고객 과거 클레임 0건",
                    href: "/projects/7",
                  },
                ]
              : [],
        }
      : page,
  }));
  render(
    <MemoryRouter
      initialEntries={["/kpi/quality?project_id=7&start=2026-01-01"]}
    >
      <KpiReport domain="quality" />
    </MemoryRouter>,
  );
  fireEvent.change(await screen.findByLabelText("근거 종류"), {
    target: { value: "claims" },
  });
  expect(
    (
      await screen.findByRole("link", { name: "고객 과거 클레임 0건" })
    ).getAttribute("href"),
  ).toBe("/projects/7");
  expect(
    calls.mock.calls.some(
      ([p]) =>
        p.includes("evidence_kind=claims") &&
        p.includes("project_id=7") &&
        p.includes("start=2026-01-01"),
    ),
  ).toBe(true);
});
it("retains the target draft on a conflict and refreshes revision history", async () => {
  const original = {
    id: 4,
    definition_id: 2,
    target: 0,
    valid_from: "2026-01-01",
    valid_to: null,
    project_id: null,
    process_code: null,
    owner: "책임자",
    revision: 1,
    revised: false,
  };
  let conflict = false;
  const calls = mock((url, init) => {
    if (url.pathname.endsWith("definitions")) return { data: catalog };
    if (url.pathname.endsWith("/4/latest"))
      return {
        data: {
          ...original,
          id: 6,
          revision: 3,
          owner: "새 책임자",
          target: 7,
          valid_from: "2026-01-20",
        },
      };
    if (init.method === "PUT" && url.pathname.endsWith("/6"))
      return { data: {} };
    if (init.method === "PUT") {
      conflict = true;
      return {
        status: 409,
        data: { error: { message: "개정된 목표입니다." } },
      };
    }
    return {
      data: url.pathname.endsWith("targets")
        ? {
            ...page,
            total: 1,
            items: [{ ...original, revision: conflict ? 2 : 1 }],
          }
        : page,
    };
  });
  render(
    <MemoryRouter>
      <KpiSettings />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "목표 개정" }));
  fireEvent.change(screen.getByLabelText("담당자"), {
    target: { value: "변경 담당" },
  });
  fireEvent.change(screen.getByLabelText("적용 시작일"), {
    target: { value: "2026-02-01" },
  });
  fireEvent.click(screen.getByRole("button", { name: "목표 저장" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "개정된 목표입니다.",
  );
  expect((screen.getByLabelText("담당자") as HTMLInputElement).value).toBe(
    "변경 담당",
  );
  expect(await screen.findByRole("cell", { name: "2" })).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "입력 유지하고 최신 개정 적용" }),
  );
  await screen.findByText(/저장 기준 개정 3/);
  fireEvent.click(screen.getByRole("button", { name: "목표 저장" }));
  await waitFor(() =>
    expect(
      calls.mock.calls.some(
        ([p, i]) =>
          p.endsWith("targets/6") &&
          i.method === "PUT" &&
          JSON.stringify(JSON.parse(String(i.body))) ===
            JSON.stringify({
              owner: "변경 담당",
              target: 0,
              valid_from: "2026-02-01",
              valid_to: null,
              revision: 3,
            }),
      ),
    ).toBe(true),
  );
  expect(
    JSON.parse(
      String(
        calls.mock.calls.find(([_, init]) => init.method === "PUT")?.[1].body,
      ),
    ),
  ).toMatchObject({
    target: 0,
    revision: 1,
    owner: "변경 담당",
    valid_from: "2026-02-01",
  });
});
it("saves a definition using a registry formula and its fixed unit", async () => {
  const calls = mock((url) => ({
    data: url.pathname.endsWith("definitions") ? catalog : page,
  }));
  render(
    <MemoryRouter>
      <KpiSettings />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "새 지표" }));
  fireEvent.change(screen.getByLabelText("지표 코드"), {
    target: { value: "manual_hours" },
  });
  fireEvent.change(screen.getByLabelText("지표명"), {
    target: { value: "현장 공수" },
  });
  fireEvent.change(screen.getByLabelText("개선 방향"), {
    target: { value: "lower" },
  });
  fireEvent.click(screen.getByRole("button", { name: "지표 저장" }));
  await waitFor(() =>
    expect(
      calls.mock.calls.find(([_, init]) => init.method === "POST"),
    ).toBeTruthy(),
  );
  expect(
    JSON.parse(
      String(
        calls.mock.calls.find(([_, init]) => init.method === "POST")?.[1].body,
      ),
    ),
  ).toEqual({
    key: "manual_hours",
    name: "현장 공수",
    formula_key: "actual_hours",
    unit: "h",
    direction: "lower",
    active: true,
  });
});

it("adopts the current definition version while preserving entered values on the next save", async () => {
  let conflict = false;
  const calls = mock((url, init) => {
    if (init.method === "PUT") {
      const body = JSON.parse(String(init.body));
      if (body.version === 1) {
        conflict = true;
        return {
          status: 409,
          data: { error: { message: "지표가 변경되었습니다." } },
        };
      }
      return { data: {} };
    }
    return {
      data: url.pathname.endsWith("definitions")
        ? {
            ...catalog,
            items: [
              {
                ...definition,
                version: conflict ? 2 : 1,
                name: conflict ? "동료의 명칭" : definition.name,
              },
            ],
          }
        : page,
    };
  });
  render(
    <MemoryRouter>
      <KpiSettings />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "지표 수정" }));
  fireEvent.change(screen.getByLabelText("지표명"), {
    target: { value: "내 입력 명칭" },
  });
  fireEvent.click(screen.getByRole("button", { name: "지표 저장" }));
  fireEvent.click(
    await screen.findByRole("button", {
      name: "입력 유지하고 최신 버전 2 적용",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "지표 저장" }));
  await waitFor(() =>
    expect(
      calls.mock.calls.filter(([_, init]) => init.method === "PUT"),
    ).toHaveLength(2),
  );
  const last = calls.mock.calls.filter(([_, i]) => i.method === "PUT")[1];
  expect(last[0]).toMatch(/definitions\/2$/);
  expect(JSON.parse(String(last[1].body))).toMatchObject({
    version: 2,
    name: "내 입력 명칭",
  });
});

it("shows meaningful measurement precision, provisional progress and synthetic target provenance", async () => {
  const row = {
    definition_id: 1,
    unit: "h",
    name: "일 공수",
    actual: 0.001,
    target: 0.002,
    status: "provisional",
    reason: "당일 진행 중 · 마감 전",
    achievement: 50,
    direction: "higher",
    revision: 1,
    valid_from: "2026-01-01",
    target_is_synthetic: true,
  };
  mock((url) => ({
    data: url.pathname.endsWith("productivity")
      ? {
          ...report,
          comparisons: [row],
          target_trend: [{ ...row, day: "2026-12-02" }],
        }
      : page,
  }));
  render(
    <MemoryRouter initialEntries={["/kpi/productivity?include_synthetic=true"]}>
      <KpiReport domain="productivity" />
    </MemoryRouter>,
  );
  expect(await screen.findAllByRole("cell", { name: "0.001" })).toHaveLength(2);
  for (const name of ["0.002", "50 %", "당일 진행 중 · 마감 전"])
    expect(screen.getAllByRole("cell", { name })).toHaveLength(2);
  expect(screen.getAllByRole("cell", { name: /가상 목표/ })).toHaveLength(2);
});

it("switches productivity trends to exact values without treating missing as zero", async () => {
  const calls = mock((url) => ({
    data: url.pathname.endsWith("productivity")
      ? {
          ...report,
          metrics: [
            {
              key: "actual_hours",
              label: "실적 공수",
              unit: "h",
              value: 0,
              formula: "완료 공수 합계",
            },
          ],
          trends: [
            {
              key: "actual_hours",
              unit: "h",
              points: [
                { label: "2026-12-01", value: 0 },
                { label: "2026-12-02", value: null },
              ],
            },
          ],
        }
      : page,
  }));
  render(
    <MemoryRouter
      initialEntries={[
        "/kpi/productivity?project_id=7&process_code=CUT&start=2026-12-01&page=2&include_synthetic=true",
      ]}
    >
      <KpiReport domain="productivity" />
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: "실적 #19" });
  expect(screen.queryByRole("checkbox")).toBeNull();
  const before = calls.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "수치표" }));
  const table = screen.getByRole("table", { name: "실적 공수 일별 수치 (h)" });
  expect(table.textContent).toContain("2026-12-010");
  expect(table.textContent).toContain("2026-12-02미수집");
  expect(calls.mock.calls.length).toBe(before);
  const next = new URL(
    screen.getByRole("link", { name: "공정실적 확인" }).getAttribute("href")!,
    "http://localhost",
  );
  expect(next.searchParams.get("project_id")).toBe("7");
  expect(next.searchParams.get("process_code")).toBe("CUT");
  expect(next.searchParams.get("include_synthetic")).toBe("true");
  expect(next.searchParams.has("page")).toBe(false);
});

it("shows quality sample sizes and drills into a failure without losing the analysis period", async () => {
  const calls = mock((url) => ({
    data: url.pathname.endsWith("quality")
      ? {
          ...report,
          metrics: [
            {
              key: "first_pass_rate",
              label: "초회 합격률",
              unit: "%",
              value: 0,
              numerator: 0,
              denominator: 5,
              formula: "초회 합격 비율",
            },
            {
              key: "final_pass_rate",
              label: "최종 합격률",
              unit: "%",
              value: 40,
              numerator: 2,
              denominator: 5,
              formula: "최종 합격 비율",
            },
          ],
          series: { final_failures: [{ label: "FAT-A", value: 3 }] },
        }
      : page,
  }));
  render(
    <MemoryRouter
      initialEntries={[
        "/kpi/quality?project_id=7&start=2026-01-01&end=2026-01-31&include_synthetic=true&page=3",
      ]}
    >
      <KpiReport domain="quality" />
    </MemoryRouter>,
  );
  expect(await screen.findByText("+40%p")).toBeTruthy();
  expect(screen.getByText("합격 0 / 시험 체인 5건")).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /FAT-A.*3건/ }));
  await waitFor(() =>
    expect(
      calls.mock.calls.some(([url]) => url.includes("item_code=FAT-A")),
    ).toBe(true),
  );
  const request = [...calls.mock.calls]
    .reverse()
    .find(([url]) => url.includes("item_code=FAT-A"))!;
  const params = new URL(request[0], "http://localhost").searchParams;
  expect(params.get("project_id")).toBe("7");
  expect(params.get("start")).toBe("2026-01-01");
  expect(params.get("end")).toBe("2026-01-31");
  expect(params.get("page")).toBe("1");
  const link = screen
    .getByRole("link", { name: "현재 최종 시험·재시험 확인" })
    .getAttribute("href")!;
  expect(link).toContain("item=FAT-A");
  expect(link).not.toContain("item_code=");
  expect(link).toContain("include_synthetic=true");
  expect(link).not.toContain("start=");
});

it("starts a target from a definition with the chosen project, process and dates", async () => {
  const calls = mock((url, init) => ({
    data: url.pathname.endsWith("definitions")
      ? catalog
      : url.pathname.includes("/references/projects")
        ? { ...page, total: 1, items: [{ id: 7, label: "프로젝트 7" }] }
        : init.method === "POST"
          ? {}
          : page,
  }));
  render(
    <MemoryRouter
      initialEntries={[
        "/kpi/settings?project_id=7&process_code=CUT&start=2026-01-01&end=2026-01-31",
      ]}
    >
      <KpiSettings />
    </MemoryRouter>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "작업 공수 목표 등록" }),
  );
  expect((screen.getByLabelText("대상 지표") as HTMLSelectElement).value).toBe(
    "2",
  );
  expect(
    (screen.getByLabelText("적용 공정 코드") as HTMLInputElement).value,
  ).toBe("CUT");
  expect((screen.getByLabelText("적용 시작일") as HTMLInputElement).value).toBe(
    "2026-01-01",
  );
  fireEvent.change(screen.getByLabelText("목표값 (h)"), {
    target: { value: "0" },
  });
  fireEvent.change(screen.getByLabelText("담당자"), {
    target: { value: "담당 김" },
  });
  fireEvent.click(screen.getByRole("button", { name: "목표 저장" }));
  await waitFor(() =>
    expect(calls.mock.calls.some(([, init]) => init.method === "POST")).toBe(
      true,
    ),
  );
  const saved = calls.mock.calls.find(([, init]) => init.method === "POST")!;
  expect(JSON.parse(String(saved[1].body))).toMatchObject({
    definition_id: 2,
    project_id: 7,
    process_code: "CUT",
    target: 0,
    valid_from: "2026-01-01",
    valid_to: "2026-01-31",
    owner: "담당 김",
  });
});
