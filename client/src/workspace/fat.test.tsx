// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  EquipmentMonitoring,
  FatAlarms,
  FatFailures,
  FatPrechecks,
  FatResults,
} from "../pages/fat";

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

it("saves a candidate with its exact FAT result and quality revision", async () => {
  const candidate = {
    source_fat_id: 7,
    standard_revision_id: 14,
    item: "IO-01",
    issue: "접점 오류",
    standard_code: "IO-01",
    revision: 3,
    standard_name: "접점 검사",
    tested_on: "2025-01-02",
    project_id: 1,
  };
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    const data =
      init.method === "POST"
        ? { id: 8 }
        : {
            items: url.includes("/candidates") ? [candidate] : [],
            total: url.includes("/candidates") ? 1 : 0,
            page: 1,
            page_size: 25,
          };
    return { ok: true, json: async () => data };
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter initialEntries={["/fat/prechecks?project_id=1"]}>
      <FatPrechecks writable />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "점검 목록에 추가" }),
  );
  await userEvent.type(screen.getByLabelText("담당자"), "검사자");
  await userEvent.click(screen.getByRole("button", { name: "저장" }));
  expect(
    (await screen.findByRole("status", { name: "저장 결과" })).textContent,
  ).toContain("저장");
  const post = fetcher.mock.calls.find(([, init]) => init.method === "POST");
  expect(JSON.parse(String(post?.[1].body))).toMatchObject({
    source_fat_id: 7,
    standard_revision_id: 14,
    assignee: "검사자",
  });
});

it("preserves the prior item and standard on a direct F01 retest", async () => {
  const test = {
    id: 12,
    project_id: 2,
    item_code: "P-12",
    standard: "100 mm",
    project_code: "K2",
    tested_on: "2025-02-01",
    result: "FAIL",
    is_latest: true,
    previous_id: null,
    issue: "범위 초과",
    retest_count: 0,
  };
  const fetcher = vi.fn(async (url: string, init: RequestInit) => ({
    ok: true,
    json: async () =>
      url.includes("fat-results")
        ? { items: [test], total: 1, page: 1, page_size: 25 }
        : init.method === "POST"
          ? { id: 13 }
          : { items: [], total: 0, page: 1, page_size: 25 },
  }));
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter>
      <FatResults writable />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "재시험 기록" }),
  );
  await userEvent.type(screen.getByLabelText("조치 내용"), "간격 조정");
  await userEvent.click(screen.getByRole("button", { name: "시험 저장" }));
  await screen.findByRole("status", { name: "저장 결과" });
  const call = fetcher.mock.calls.find(([, init]) => init.method === "POST");
  expect(call?.[0]).toBe("/api/platform/projects/2/fat");
  expect(JSON.parse(String(call?.[1].body))).toMatchObject({
    item_code: "P-12",
    standard: "100 mm",
    previous_id: 12,
    action: "간격 조정",
  });
});

it("shows stale observations with measured zero and switches to history", async () => {
  const obs = {
    id: 1,
    project_id: 2,
    equipment_code: "PRESS",
    observed_at: "2025-03-04T01:00:00Z",
    state: "running",
    stale: true,
    stale_minutes: 12,
    work_hours: 0,
    recorded_by: "품질",
    is_synthetic: false,
  };
  const fetcher = vi.fn(async (url: string) => ({
    ok: true,
    json: async () => ({
      items: url.includes("/observations") ? [obs] : [],
      stale_minutes: 12,
      total: 1,
      page: 1,
      page_size: 25,
    }),
  }));
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter>
      <EquipmentMonitoring writable={false} />
    </MemoryRouter>,
  );
  await screen.findByText("0 h");
  expect(screen.getByText(/마지막 관측 후 12분/)).toBeTruthy();
  expect(screen.getByText("현재 미확인")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "관측 기록 등록" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "관측 타임라인" }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(([url]) => url.includes("latest_only=false")),
    ).toBe(true),
  );
  await screen.findAllByText("가동");
  expect(screen.queryByText("현재 미확인")).toBeNull();
  expect(screen.getByText(/12분 초과/)).toBeTruthy();
  await userEvent.type(screen.getByLabelText("공정 코드"), "A");
  await userEvent.click(screen.getByRole("button", { name: /마지막 관측/ }));
  await screen.findAllByText("가동");
  expect(screen.queryByText("현재 미확인")).toBeNull();
  expect(screen.getByRole("button", { name: "조회 범위 내 마지막 관측" })).toBeTruthy();
});

it("uploads alarm CSV for the selected project and shows its row error", async () => {
  const fetcher = vi.fn(async (_url: string, init: RequestInit) =>
    init.method === "POST"
      ? {
          ok: false,
          status: 422,
          json: async () => ({ error: { message: "3행: 시각 형식 오류" } }),
        }
      : {
          ok: true,
          json: async () => ({ items: [], total: 0, page: 1, page_size: 25 }),
        },
  );
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter initialEntries={["/?project_id=2"]}>
      <FatAlarms writable />
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByText("알람 CSV 적재"));
  await userEvent.upload(
    screen.getByLabelText("알람 CSV"),
    new File(["bad"], "events.csv", { type: "text/csv" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "선택 프로젝트에 적재" }),
  );
  expect((await screen.findByRole("alert")).textContent).toContain("3행");
  const post = fetcher.mock.calls.find(([, init]) => init.method === "POST");
  expect((post?.[1].body as FormData).get("project_id")).toBe("2");
});

it("pages F02 failure history while retaining the full-population ranking", async () => {
  const fetcher = vi.fn(async (url: string) => {
    const page = Number(
      new URL(url, "http://test").searchParams.get("page") || 1,
    );
    const row = {
      id: page,
      project_id: 2,
      item_code: "IO",
      tested_on: "2025-01-10",
      issue: `고장 ${page}`,
      action: "조정",
    };
    return {
      ok: true,
      json: async () =>
        url.includes("/failures")
          ? {
              failure_count: 2,
              test_count: 3,
              groups: [
                {
                  item: "IO",
                  count: 2,
                  repeat_projects: 1,
                  cumulative_percent: 100,
                },
              ],
              actions: { 조정: 2 },
              history: { items: [row], total: 2, page, page_size: 1 },
            }
          : { items: [], total: 0, page: 1, page_size: 25 },
    };
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter initialEntries={["/?page_size=1"]}>
      <FatFailures />
    </MemoryRouter>,
  );
  await screen.findByText("고장 1");
  await userEvent.click(screen.getByRole("button", { name: /다음/ }));
  await screen.findByText("고장 2");
  expect(screen.getByText("100.0%")).toBeTruthy();
});

it("filters latest failures across server pages and leaves historical failures read-only", async () => {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    calls.push(new URL(path, "http://test"));
    return {
      ok: true,
      json: async () => ({
        items: path.includes("fat-results")
          ? [
              {
                id: 90,
                project_id: 2,
                project_code: "P2",
                item_code: "IO-90",
                standard: "정상 접점",
                tested_on: "2026-01-01",
                result: "FAIL",
                issue: "접점 이상",
                action: "교체",
                recorded_by: "담당",
                previous_id: null,
                retest_count: 0,
                is_latest: false,
              },
            ]
          : [],
        total: 1,
        page: 1,
        page_size: 25,
      }),
    };
  });
  render(
    <MemoryRouter
      initialEntries={["/fat/results?project_id=2&record_id=90&page=3"]}
    >
      <FatResults writable />
    </MemoryRouter>,
  );
  await screen.findByText("과거 이력");
  expect(screen.queryByRole("button", { name: "재시험 기록" })).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: /최신 불합격.*조치와 재시험/ }),
  );
  await waitFor(() => {
    const q = calls
      .filter((url) => url.pathname.endsWith("fat-results"))
      .at(-1)!.searchParams;
    expect(q.get("result")).toBe("FAIL");
    expect(q.get("latest_only")).toBe("true");
    expect(q.has("record_id")).toBe(false);
    expect(q.get("page")).toBe("1");
    expect(q.get("project_id")).toBe("2");
  });
});

it("retains retest notes after a save conflict and retries without changing the original identity", async () => {
  let fail = true;
  const posts: any[] = [];
  const row = {
    id: 91,
    project_id: 2,
    project_code: "P2",
    item_code: "IO-91",
    standard: "10mm 이하",
    product_code: "PROD-91",
    tested_on: "2026-01-01",
    result: "FAIL",
    issue: "이동량 초과",
    action: "센서 점검",
    recorded_by: "담당",
    previous_id: null,
    retest_count: 0,
    is_latest: true,
  };
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    if (init.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      return fail
        ? {
            ok: false,
            status: 503,
            json: async () => ({ error: { message: "시험 저장 일시 오류" } }),
          }
        : { ok: true, json: async () => ({ id: 92 }) };
    }
    return {
      ok: true,
      json: async () => ({
        items: path.includes("fat-results") ? [row] : [],
        total: 1,
        page: 1,
        page_size: 25,
      }),
    };
  });
  render(
    <MemoryRouter>
      <FatResults writable />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "재시험 기록" }),
  );
  expect(screen.getByText("실패 내용: 이동량 초과")).toBeTruthy();
  expect(
    (screen.getByLabelText("시험 기준") as HTMLInputElement).readOnly,
  ).toBe(true);
  await userEvent.type(
    screen.getByLabelText("조치 내용"),
    "센서 위치 조정 후 재측정",
  );
  await userEvent.click(screen.getByRole("button", { name: "시험 저장" }));
  await screen.findByText("시험 저장 일시 오류");
  expect(
    (screen.getByLabelText("조치 내용") as HTMLTextAreaElement).value,
  ).toBe("센서 위치 조정 후 재측정");
  fail = false;
  await userEvent.click(screen.getByRole("button", { name: "시험 저장" }));
  await screen.findByRole("status", { name: "저장 결과" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(posts[1]).toMatchObject({
    previous_id: 91,
    item_code: "IO-91",
    standard: "10mm 이하",
    product_code: "PROD-91",
    action: "센서 위치 조정 후 재측정",
  });
});

it("filters repeated failures on the server and links latest results without the historical date limit", async () => {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    calls.push(new URL(path, "http://test"));
    return {
      ok: true,
      json: async () =>
        path.includes("/failures")
          ? {
              test_count: 10,
              failure_count: 4,
              synthetic_count: 1,
              groups: [
                {
                  item: "IO-1",
                  count: 4,
                  repeat_projects: 2,
                  cumulative_percent: 100,
                },
              ],
              actions: { "센서 조정": 3, "": 1 },
              history: {
                items: [
                  {
                    id: 10,
                    project_id: 2,
                    item_code: "IO-1",
                    tested_on: "2026-01-05",
                    issue: "센서 감지 누락",
                    action: "센서 조정",
                    previous_id: 8,
                    is_synthetic: false,
                  },
                ],
                total: 4,
                page: 1,
                page_size: 25,
              },
            }
          : { items: [], total: 0, page: 1, page_size: 25 },
    };
  });
  render(
    <MemoryRouter
      initialEntries={[
        "/fat/failures?project_id=2&start=2026-01-01&end=2026-01-31&include_synthetic=true&page=3",
      ]}
    >
      <FatFailures />
    </MemoryRouter>,
  );
  await screen.findByText("40.0%");
  expect(screen.getByText("당시 FAIL")).toBeTruthy();
  const latest = new URL(
    screen
      .getByRole("link", { name: "항목 최신 결과 확인" })
      .getAttribute("href")!,
    "http://test",
  ).searchParams;
  expect(latest.get("project_id")).toBe("2");
  expect(latest.get("latest_only")).toBe("true");
  expect(latest.get("item")).toBe("IO-1");
  expect(latest.get("include_synthetic")).toBe("true");
  expect(latest.has("start")).toBe(false);
  expect(latest.has("end")).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "관련 이력 보기" }));
  await screen.findByText("센서 감지 누락");
  const query = calls
    .filter((url) => url.pathname.endsWith("/failures"))
    .at(-1)!.searchParams;
  expect(query.get("item")).toBe("IO-1");
  expect(query.get("page")).toBe("1");
  expect(query.get("start")).toBe("2026-01-01");
  expect(
    screen.queryByRole("checkbox", { name: "가상 데이터 포함" }),
  ).toBeNull();
});

it("distinguishes failed lookup, missing tests and a measured zero failure rate", async () => {
  let mode = "error";
  vi.stubGlobal("fetch", async (path: string) => {
    if (path.includes("/failures") && mode === "error")
      return {
        ok: false,
        status: 503,
        json: async () => ({ error: { message: "실패 분석 일시 오류" } }),
      };
    return {
      ok: true,
      json: async () =>
        path.includes("/failures")
          ? {
              test_count: mode === "zero" ? 10 : 0,
              failure_count: 0,
              synthetic_count: 0,
              groups: [],
              actions: {},
              history: { items: [], total: 0, page: 1, page_size: 25 },
            }
          : { items: [], total: 0, page: 1, page_size: 25 },
    };
  });
  render(
    <MemoryRouter>
      <FatFailures />
    </MemoryRouter>,
  );
  await screen.findByText("실패 분석 일시 오류");
  expect(screen.queryByText("집계할 시험 기록이 없습니다.")).toBeNull();
  mode = "empty";
  await userEvent.click(
    screen.getByRole("button", { name: "실패 분석 다시 불러오기" }),
  );
  await screen.findByText("집계할 시험 기록이 없습니다.");
  expect(screen.getByText("산출 불가")).toBeTruthy();
  mode = "zero";
  await userEvent.type(screen.getByLabelText("시험 항목"), "X");
  await screen.findByText("0.0%");
  expect(screen.getByText("조회 범위에 FAIL 기록이 없습니다.")).toBeTruthy();
  expect(screen.queryByText("집계할 시험 기록이 없습니다.")).toBeNull();
});

it("filters full-query alarm summaries and preserves project scope in evidence links", async () => {
  const calls: URL[] = [];
  const row = {
    id: 55,
    project_id: 2,
    equipment_code: "PLC-01",
    code: "AL-01",
    event_key: "evt-55",
    severity: "critical",
    message: "모터 과부하",
    occurred_at: "2026-01-01T00:00:00Z",
    cleared_at: null,
    duration_seconds: null,
    source: "csv",
    recorded_by: "담당",
    is_synthetic: false,
  };
  vi.stubGlobal("fetch", async (path: string) => {
    calls.push(new URL(path, "http://test"));
    return {
      ok: true,
      json: async () =>
        path.includes("/alarms")
          ? {
              items: [row],
              total: 12,
              page: 1,
              page_size: 1,
              summary: { total: 12, critical: 8, missing_clearance: 5 },
              by_code: [{ label: "AL-01", count: 12 }],
              by_equipment: [{ label: "PLC-01", count: 12 }],
            }
          : { items: [], total: 0, page: 1, page_size: 25 },
    };
  });
  render(
    <MemoryRouter
      initialEntries={[
        "/fat/alarms?project_id=2&include_synthetic=true&page=3",
      ]}
    >
      <FatAlarms writable={false} />
    </MemoryRouter>,
  );
  await screen.findByText("모터 과부하");
  expect(screen.queryByRole("button", { name: "알람 기록 등록" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /심각 알람.*8/ }));
  await screen.findByText("모터 과부하");
  const query = calls
    .filter((url) => url.pathname.endsWith("/alarms"))
    .at(-1)!.searchParams;
  expect(query.get("severity")).toBe("critical");
  expect(query.get("page")).toBe("1");
  expect(query.get("project_id")).toBe("2");
  await userEvent.click(
    screen.getByRole("button", { name: "evt-55 알람 상세" }),
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "AL-01 · 알람 상세" }),
  );
  expect(dialog.getByText("미확정")).toBeTruthy();
  expect(
    dialog.getByText(/현재 설비에서 알람이 계속 발생 중이라는 의미는 아닙니다/),
  ).toBeTruthy();
  const href = dialog
    .getByRole("link", { name: "설비 관측 확인" })
    .getAttribute("href")!;
  expect(href).toContain("project_id=2");
  expect(href).toContain("equipment_code=PLC-01");
  expect(href).toContain("include_synthetic=true");
});

it("shows measured zero-duration alarms and recovers from a failed log query", async () => {
  let fail = true;
  vi.stubGlobal("fetch", async (path: string) => {
    if (path.includes("/alarms") && fail)
      return {
        ok: false,
        status: 503,
        json: async () => ({ error: { message: "알람 조회 일시 오류" } }),
      };
    return {
      ok: true,
      json: async () =>
        path.includes("/alarms")
          ? {
              items: [
                {
                  id: 56,
                  project_id: 2,
                  equipment_code: "PLC-02",
                  code: "AL-02",
                  event_key: "evt-56",
                  severity: "info",
                  message: "즉시 해제",
                  occurred_at: "2026-01-01T00:00:00Z",
                  cleared_at: "2026-01-01T00:00:00Z",
                  duration_seconds: 0,
                  source: "manual",
                },
              ],
              total: 1,
              page: 1,
              page_size: 25,
              summary: { total: 1, critical: 0, missing_clearance: 0 },
              by_code: [],
              by_equipment: [],
            }
          : { items: [], total: 0, page: 1, page_size: 25 },
    };
  });
  render(
    <MemoryRouter>
      <FatAlarms writable={false} />
    </MemoryRouter>,
  );
  await screen.findByText("알람 조회 일시 오류");
  expect(screen.queryByText("조회된 알람 이벤트가 없습니다.")).toBeNull();
  fail = false;
  await userEvent.click(
    screen.getByRole("button", { name: "알람 다시 불러오기" }),
  );
  await screen.findByText("0초");
  expect(screen.queryByText("미확정")).toBeNull();
});

it("opens unfinished prechecks from the summary and preserves evidence on completion", async () => {
  const row = {
    id: 22,
    project_id: 1,
    source_fat_id: 7,
    standard_revision_id: 14,
    item: "IO-01",
    issue: "접점 오류",
    tested_on: "2025-01-02",
    standard_code: "IO-01",
    revision: 3,
    standard_name: "접점 검사",
    judgment_type: "visual",
    lower: 0,
    upper: null,
    unit: null,
    product_code: null,
    is_synthetic: false,
    assignee: "검사자",
    status: "open",
    note: "",
    version: 2,
    checked_at: null,
  };
  const fetcher = vi.fn(async (url: string, init: RequestInit) => ({
    ok: true,
    json: async () =>
      init.method === "PUT"
        ? row
        : {
            items:
              url.includes("/prechecks") && !url.includes("/candidates")
                ? [row]
                : [],
            total: 1,
            page: 1,
            page_size: 25,
            summary: { open: 31, done: 12 },
          },
  }));
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter initialEntries={["/fat/prechecks?project_id=1&page=3"]}>
      <FatPrechecks writable />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: /미확인 점검/ }),
  );
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) => url.includes("check_status=open") && !url.includes("page=3"),
      ),
    ).toBe(true),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "점검 수정" }),
  );
  const dialog = screen.getByRole("dialog");
  expect(
    within(dialog).getByRole("link", { name: "시험 #7" }).getAttribute("href"),
  ).toContain("record_id=7");
  await userEvent.type(
    within(dialog).getByLabelText("확인 내용"),
    "접점 및 배선 확인 완료",
  );
  await userEvent.selectOptions(
    within(dialog).getByLabelText("확인 상태"),
    "done",
  );
  await userEvent.click(within(dialog).getByRole("button", { name: "저장" }));
  await waitFor(() =>
    expect(fetcher.mock.calls.some(([, init]) => init.method === "PUT")).toBe(
      true,
    ),
  );
  const update = fetcher.mock.calls.find(([, init]) => init.method === "PUT");
  expect(JSON.parse(String(update?.[1].body))).toEqual({
    assignee: "검사자",
    note: "접점 및 배선 확인 완료",
    status: "done",
    version: 2,
  });
});

it("filters monitoring by summary and carries equipment scope to follow-up screens", async () => {
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => ({
    items: url.includes('/observations') ? [{ id: 3, project_id: 2, equipment_code: 'CNC-A', process_code: 'CUT',
      state: 'stopped', observed_at: '2025-01-02T00:00:00Z', stale: true, stale_minutes: 30,
      work_hours: null, recorded_by: '샘플', is_synthetic: true }] : [], total: 51, page: 1, page_size: 25,
    stale_minutes: 30, as_of: '2026-12-06T00:00:00Z', summary: { total: 51, equipment: 51, stopped: 20, stale: 30 }
  }) }));
  vi.stubGlobal('fetch', fetcher);
  render(<MemoryRouter initialEntries={['/process/monitoring?project_id=2&include_synthetic=true']}><EquipmentMonitoring writable={false} /></MemoryRouter>);
  await screen.findByText('CNC-A');
  expect(screen.queryByRole('checkbox', { name: /가상/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /정지 관측 기록/ }));
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url.includes('observation_state=stopped'))).toBe(true));
  const alarm = await screen.findByRole('link', { name: '알람 기록' });
  expect(alarm.getAttribute('href')).toContain('equipment_code=CNC-A');
  expect(alarm.getAttribute('href')).toContain('include_synthetic=true');
  expect(screen.getByRole('link', { name: '작업 실적' }).getAttribute('href')).toContain('tab=results');
});
