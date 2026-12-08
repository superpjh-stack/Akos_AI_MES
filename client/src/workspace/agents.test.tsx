import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AgentQuery } from "../pages/agents";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const empty = { items: [], total: 0, page: 1, page_size: 25 };
it("keeps a purchase-sounding free question unconnected until a supported query is selected", async () => {
  const posts: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      let result: object = empty;
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        posts.push(body);
        result = {
          ...body,
          id: 1,
          as_of: "2026-12-05T01:00:00Z",
          mode: body.query_type ? "structured" : "unconnected",
          evidence: body.query_type
            ? [
                {
                  id: 9,
                  kind: "purchase_order",
                  label: "발주 #9",
                  href: "/procurement/orders?record_id=9",
                },
              ]
            : [],
          evidence_total: body.query_type ? 1 : 0,
          synthetic_count: 0,
          metrics: [],
          groups: [],
          series: {},
        };
      }
      if (url.includes("/references/projects"))
        result = {
          ...empty,
          items: [{ id: 2, label: "프로젝트 P" }],
          total: 1,
        };
      return { ok: true, json: async () => result };
    }),
  );
  render(
    <MemoryRouter
      initialEntries={["/procurement/assistant?project_id=2&start=2026-01-10"]}
    >
      <AgentQuery screen="P05" />
    </MemoryRouter>,
  );
  await userEvent.type(screen.getByLabelText("질문"), "구매 지연은?");
  await userEvent.click(screen.getByRole("button", { name: "질문 조회" }));
  await screen.findByText(/이 질문에 대한 생성 답변이 없습니다/);
  expect(posts[0]).toMatchObject({
    query_type: null,
    area: "purchase",
    project_id: 2,
    start: "2026-01-10",
  });
  await userEvent.selectOptions(
    screen.getByLabelText("지원 질문"),
    "purchase_delays",
  );
  await userEvent.click(screen.getByRole("button", { name: "질문 조회" }));
  expect(
    (await screen.findByRole("link", { name: "발주 #9" })).getAttribute("href"),
  ).toContain("record_id=9");
  expect(posts[1].query_type).toBe("purchase_delays");
});

import {
  AgentDecisions,
  AgentHistory,
  AgentRecommendations,
} from "../pages/agents";
const now = "2026-12-05T02:00:00Z";
const item = {
  id: 31,
  rule_id: 9,
  project_id: 2,
  version: 1,
  kind: "fat_failures",
  severity: "critical",
  threshold: 1,
  is_synthetic: false,
  status: "open",
  created_at: now,
  assignee: null,
  assignee_name: null,
  action: "최종 시험을 검토하세요.",
  evidence: {
    id: 7,
    kind: "fat_result",
    label: "시험 #7",
    href: "/fat/results?project_id=2&record_id=7",
  },
};

it("allows a recipient to reload a conflict and apply the new version without losing their assignee", async () => {
  let stale = true,
    version = 1,
    status = "open";
  const puts: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      let result: object = empty;
      if (url.includes("/assignees"))
        result = { ...empty, total: 1, items: [{ id: 5, label: "담당 김" }] };
      else if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        puts.push(body);
        if (stale) {
          stale = false;
          version = 2;
          return {
            ok: false,
            status: 409,
            json: async () => ({
              error: { message: "처리 기록이 변경되었습니다." },
            }),
          };
        }
        version++;
        status = body.status;
        result = { ...item, status, version };
      } else if (url.includes("/agents/recommendations"))
        result = {
          ...empty,
          total: 1,
          items: [{ ...item, status, version }],
          retention_days: 30,
          as_of: now,
        };
      return { ok: true, json: async () => result };
    }),
  );
  render(
    <MemoryRouter>
      <AgentRecommendations writable />
    </MemoryRouter>,
  );
  await screen.findByText("최종 시험을 검토하세요.");
  await userEvent.selectOptions(await screen.findByLabelText("담당자"), "5");
  await userEvent.click(screen.getByRole("button", { name: "완료" }));
  await screen.findByText("처리 기록이 변경되었습니다.");
  expect(puts[0]).toMatchObject({ version: 1, assignee: 5, status: "done" });
  await userEvent.click(
    screen.getByRole("button", { name: "처리 기록 다시 조회" }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "현재 버전 적용" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "완료" }));
  await screen.findByText("처리 기록을 저장했습니다.");
  expect(puts[1]).toMatchObject({ version: 2, assignee: 5 });
});

it("shows viewer source links without decision creation, cost fields or processing actions", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url.includes("/recommendations")
          ? {
              ...empty,
              total: 1,
              items: [item],
              retention_days: 30,
              as_of: now,
            }
          : url.includes("/decisions")
            ? {
                ...empty,
                total: 1,
                items: [
                  {
                    id: 3,
                    project_id: 2,
                    issue: "설계 선택",
                    options: [
                      {
                        label: "보완",
                        quality_impact: "재검토",
                        delivery_impact: "당일",
                      },
                    ],
                    selected_option: "보완",
                    rationale: "조치 필요",
                    recorded_by: "담당자",
                    created_at: now,
                    evidence: [item.evidence],
                  },
                ],
              }
            : empty,
    })),
  );
  render(
    <MemoryRouter>
      <AgentDecisions writable={false} costs={false} />
      <AgentRecommendations writable={false} />
    </MemoryRouter>,
  );
  await screen.findByText("설계 선택");
  await screen.findByText("최종 시험을 검토하세요.");
  expect(screen.queryByText(/원가 영향/)).toBeNull();
  expect(screen.queryByRole("button", { name: "판단 기록 저장" })).toBeNull();
  expect(screen.queryByRole("button", { name: "보류" })).toBeNull();
  expect(screen.getAllByRole("link", { name: "시험 #7" }).length).toBe(2);
});

it("rechecks history details and requests a fresh query using the stored record", async () => {
  const row = {
    id: 16,
    project_id: 2,
    user_id: 20,
    recorded_by: "김",
    question: "품질 이력 조회",
    area: "quality",
    query_type: "quality_summary",
    mode: "structured",
    created_at: now,
    as_of: now,
    evidence: [item.evidence],
    evidence_total: 1,
    metrics: [],
    groups: [],
    series: {},
    start: "2026-01-01",
    end: null,
  };
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const result = url.includes("/requery")
      ? { ...row, id: 17, question: "새 품질 집계" }
      : url.includes("/questions/16")
        ? row
        : url.includes("/questions?")
          ? { ...empty, items: [row], total: 1 }
          : empty;
    return { ok: true, json: async () => result };
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter
      initialEntries={["/agents/history?project_id=2&mode=structured&page=3"]}
    >
      <AgentHistory admin={false} />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "품질 이력 조회" }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "현재 근거로 재질의" }),
  );
  await screen.findByRole("heading", { name: "새 품질 집계" });
  expect(
    fetcher.mock.calls.some(
      ([url, init]) =>
        url.includes("/questions/16/requery") && init?.method === "POST",
    ),
  ).toBe(true);
  expect(screen.queryByLabelText("사용자 ID")).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.getByText(/재조회 결과 #17/)).toBeTruthy();
  const changeLink = screen
    .getByRole("link", { name: "조건을 바꿔 질문하기 →" })
    .getAttribute("href")!;
  expect(changeLink).toContain("project_id=2");
  expect(changeLink).toContain("start=2026-01-01");
  expect(changeLink).toContain("query_type=quality_summary");
  await userEvent.click(screen.getByRole("button", { name: "상세 닫기" }));
  expect(screen.queryByRole("heading", { name: "새 품질 집계" })).toBeNull();
  const listRequests = fetcher.mock.calls.filter(([url]) =>
    url.includes("/questions?"),
  );
  expect(
    listRequests.every(
      ([url]) =>
        new URL(url, "http://localhost").searchParams.get("page") === "3",
    ),
  ).toBe(true);
});

it("filters A03 by the URL problem type and records the selected review type", async () => {
  const posts: Record<string, unknown>[] = [];
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") posts.push(JSON.parse(String(init.body)));
    const result = url.includes("/decisions/evidence")
      ? { ...empty, total: 1, items: [{ id: 8, label: "발주 #8" }] }
      : empty;
    return { ok: true, json: async () => result };
  });
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter
      initialEntries={["/agents/decisions?project_id=2&problem_type=delivery"]}
    >
      <AgentDecisions writable costs />
    </MemoryRouter>,
  );
  expect(
    ((await screen.findByLabelText("문제 유형 필터")) as HTMLSelectElement)
      .value,
  ).toBe("delivery");
  await userEvent.selectOptions(
    screen.getByLabelText("문제 유형 필터"),
    "quality",
  );
  expect(
    fetcher.mock.calls.some(
      ([url]) =>
        url.includes("/decisions?") &&
        url.includes("problem_type=quality") &&
        url.includes("project_id=2"),
    ),
  ).toBe(true);
  await userEvent.selectOptions(
    screen.getByLabelText("검토 문제 유형"),
    "cost",
  );
  await userEvent.type(screen.getByLabelText("검토할 문제"), "배합 결정");
  for (const [index, field] of screen.getAllByLabelText("대안 이름").entries())
    await userEvent.type(field, "대안" + index);
  for (const field of [
    ...screen.getAllByLabelText("납기 영향"),
    ...screen.getAllByLabelText("품질 영향"),
  ])
    await userEvent.type(field, "검토");
  expect(screen.queryByRole("checkbox")).toBeNull();
  const secondName = screen.getAllByLabelText("대안 이름")[1];
  await userEvent.clear(secondName);
  await userEvent.type(secondName, "대안0");
  expect(screen.getByRole("alert").textContent).toContain(
    "대안 이름이 중복됩니다",
  );
  expect(
    (
      screen.getByRole("button", {
        name: "판단 기록 저장",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  await userEvent.clear(secondName);
  await userEvent.type(secondName, "대안1");
  await userEvent.click(screen.getByRole("button", { name: "대안 추가" }));
  await userEvent.click(screen.getByRole("button", { name: "대안 3 선택" }));
  await userEvent.click(screen.getByRole("button", { name: "대안 2 삭제" }));
  expect((screen.getByLabelText("선택 대안") as HTMLSelectElement).value).toBe(
    "1",
  );
  expect(screen.getAllByLabelText("대안 이름")).toHaveLength(2);
  expect(screen.queryByRole("button", { name: "대안 1 삭제" })).toBeNull();
  await userEvent.type(screen.getAllByLabelText("대안 이름")[1], "대안2");
  await userEvent.type(
    screen.getAllByLabelText("납기 영향")[1],
    "추가 확인 필요",
  );
  await userEvent.type(
    screen.getAllByLabelText("품질 영향")[1],
    "추가 확인 필요",
  );
  await userEvent.type(screen.getByLabelText("검토 메모"), "근거 확인");
  await userEvent.selectOptions(screen.getByLabelText("원본 근거 추가"), "8");
  await userEvent.click(screen.getByRole("button", { name: "판단 기록 저장" }));
  await screen.findByText("판단 기록을 저장했습니다.");
  expect(posts[0]).toMatchObject({
    project_id: 2,
    problem_type: "cost",
    issue: "배합 결정",
    selected_option: "대안2",
  });
});

it("starts a sample purchase analysis without typing and carries sample scope into follow-up work", async () => {
  const posts: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    let result: object = empty;
    if (url.includes("/references/projects"))
      result = {
        ...empty,
        total: 1,
        items: [{ id: 409, label: "SAMPLE-PROCUREMENT-100 · 샘플 구매" }],
      };
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      posts.push(body);
      result = {
        ...body,
        id: 31,
        as_of: now,
        mode: "structured",
        evidence: [],
        evidence_total: 0,
        evidence_page_size: 25,
        synthetic_count: 0,
        metrics: [
          {
            key: "overdue",
            label: "납기 초과 미입고 발주",
            value: 0,
            unit: "건",
            formula: "미입고 발주",
          },
        ],
        groups: [],
        series: {},
      };
    }
    return { ok: true, json: async () => result };
  });
  render(
    <MemoryRouter>
      <AgentQuery screen="P05" />
    </MemoryRouter>,
  );
  expect(
    (screen.getByRole("button", { name: "질문 조회" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await userEvent.click(
    await screen.findByRole("link", { name: /샘플로 체험하기/ }),
  );
  expect(
    screen.queryByRole("checkbox", { name: "가상 데이터 포함" }),
  ).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "질문 조회" }));
  await screen.findByText("조회 범위에 납기 초과 미입고 발주가 없습니다");
  expect(posts[0]).toMatchObject({
    project_id: 409,
    include_synthetic: true,
    query_type: "purchase_delays",
    question: "납기 초과 미입고 발주",
  });
  const href = screen
    .getByRole("link", { name: "납기 초과 발주 확인" })
    .getAttribute("href")!;
  const query = new URL(href, "http://test").searchParams;
  expect(query.get("project_id")).toBe("409");
  expect(query.get("include_synthetic")).toBe("true");
  expect(query.get("status")).toBe("납기 초과");
});

it("removes stale results on a failed requery while retaining the entered question", async () => {
  let fail = false;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      if (fail)
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: { message: "일시적인 분석 조회 오류" } }),
        };
      return {
        ok: true,
        json: async () => ({
          ...JSON.parse(String(init.body)),
          id: 32,
          as_of: now,
          mode: "structured",
          evidence: [],
          evidence_total: 0,
          evidence_page_size: 25,
          synthetic_count: 0,
          metrics: [
            {
              key: "overdue",
              label: "납기 초과 미입고 발주",
              value: 2,
              unit: "건",
              formula: "미입고 발주",
            },
          ],
          groups: [],
          series: {},
        }),
      };
    }
    return {
      ok: true,
      json: async () =>
        url.includes("/references/projects")
          ? { ...empty, items: [{ id: 2, label: "프로젝트 P" }], total: 1 }
          : empty,
    };
  });
  render(
    <MemoryRouter
      initialEntries={[
        "/procurement/assistant?project_id=2&query_type=purchase_delays",
      ]}
    >
      <AgentQuery screen="P05" />
    </MemoryRouter>,
  );
  await userEvent.type(screen.getByLabelText("질문"), "지연 발주 확인");
  await userEvent.click(screen.getByRole("button", { name: "질문 조회" }));
  await screen.findByText("근거 확인 후 바로 처리하세요");
  fail = true;
  await userEvent.click(screen.getByRole("button", { name: "질문 조회" }));
  await screen.findByText("일시적인 분석 조회 오류");
  expect(screen.queryByText("근거 확인 후 바로 처리하세요")).toBeNull();
  expect((screen.getByLabelText("질문") as HTMLTextAreaElement).value).toBe(
    "지연 발주 확인",
  );
  fail = false;
  await userEvent.click(screen.getByRole("button", { name: "질문 조회" }));
  await screen.findByText("근거 확인 후 바로 처리하세요");
});

it("runs FAT sample analysis without a synthetic checkbox and links to scoped next steps", async () => {
  const posts: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    let result: object = empty;
    if (url.includes("/references/projects"))
      result = {
        ...empty,
        total: 1,
        items: [{ id: 410, label: "SAMPLE-PRECHECK-100 · 샘플 점검" }],
      };
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      posts.push(body);
      result = {
        ...body,
        id: 32,
        as_of: now,
        mode: "structured",
        evidence: [],
        evidence_total: 0,
        evidence_page_size: 25,
        synthetic_count: 100,
        metrics: [],
        groups: [],
        series: {},
      };
    }
    return { ok: true, json: async () => result };
  });
  render(
    <MemoryRouter initialEntries={["/fat/assistant"]}>
      <AgentQuery screen="F05" />
    </MemoryRouter>,
  );
  expect(screen.queryByRole("checkbox", { name: /가상/ })).toBeNull();
  expect(
    (screen.getByRole("button", { name: "질문 조회" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await userEvent.click(
    await screen.findByRole("link", { name: /샘플로 체험하기/ }),
  );
  await userEvent.click(screen.getByRole("button", { name: "질문 조회" }));
  await screen.findByText("분석 근거를 확인하고, 다음 시험을 준비하세요.");
  expect(posts[0]).toMatchObject({
    project_id: 410,
    include_synthetic: true,
    query_type: "fat_failures",
    area: "fat",
  });
  const next = screen
    .getByRole("link", { name: "사전점검 등록·완료 처리" })
    .getAttribute("href")!;
  expect(next).toContain("project_id=410");
  expect(next).toContain("include_synthetic=true");
  expect(
    screen
      .getByRole("link", { name: "현재 최종 시험·재시험 등록" })
      .getAttribute("href"),
  ).toContain("latest_only=true");
  const summary = screen.getByText("FAT 원자료 펼치기 · 알람 및 사전점검 기록");
  expect(summary.closest("details")?.hasAttribute("open")).toBe(false);
  await userEvent.click(
    screen.getByRole("link", { name: "실제 데이터로 돌아가기" }),
  );
  expect(
    screen.queryByText("분석 근거를 확인하고, 다음 시험을 준비하세요."),
  ).toBeNull();
  expect(
    (screen.getByRole("button", { name: "질문 조회" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});

it("guides unified questions without auto-running and keeps evidence and follow-up scope", async () => {
  const posts: Record<string, unknown>[] = [];
  let finish: (() => void) | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        posts.push(body);
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return {
          ok: true,
          json: async () => ({
            ...body,
            id: posts.length,
            mode: body.query_type ? "structured" : "unconnected",
            as_of: now,
            metrics: [],
            groups: [],
            series: {},
            answer: "초회 합격률 80% · 최종 합격률 90%",
            evidence: [
              {
                id: 11,
                kind: "fat_result",
                label: "시험 근거 #11",
                href: "/fat/results?project_id=2&record_id=11",
              },
            ],
            evidence_total: 1,
            evidence_page_size: 25,
          }),
        };
      }
      return {
        ok: true,
        json: async () =>
          url.includes("/references/projects")
            ? { ...empty, items: [{ id: 2, label: "프로젝트 P" }], total: 1 }
            : empty,
      };
    }),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/agents/query?project_id=2&area=purchase&start=2026-01-01&end=2026-01-31&include_synthetic=true",
      ]}
    >
      <AgentQuery screen="A01" />
    </MemoryRouter>,
  );
  expect(screen.queryByRole("checkbox")).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: /재시험 후 품질이 얼마나 개선됐나요/ }),
  );
  expect(posts).toHaveLength(0);
  expect((screen.getByLabelText("지원 질문") as HTMLSelectElement).value).toBe(
    "quality_summary",
  );
  expect((screen.getByLabelText("업무 범위") as HTMLSelectElement).value).toBe(
    "quality",
  );
  await userEvent.click(screen.getByRole("button", { name: "질문 조회" }));
  expect(posts).toHaveLength(1);
  expect(
    (screen.getByRole("button", { name: "근거 조회 중…" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(posts[0]).toMatchObject({
    project_id: 2,
    area: "quality",
    query_type: "quality_summary",
    start: "2026-01-01",
    end: "2026-01-31",
    include_synthetic: true,
  });
  finish!();
  expect(
    await screen.findByRole("link", { name: "시험 근거 #11" }),
  ).toBeTruthy();
  expect(screen.getByText("초회 합격률 80% · 최종 합격률 90%")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "품질 현황 상세" }).getAttribute("href"),
  ).toContain("start=2026-01-01");
  const current = screen
    .getByRole("link", { name: "현재 최종 시험·재시험 확인" })
    .getAttribute("href")!;
  expect(current).toContain("include_synthetic=true");
  expect(current).not.toContain("start=");
  await userEvent.selectOptions(screen.getByLabelText("지원 질문"), "");
  expect(screen.queryByRole("link", { name: "시험 근거 #11" })).toBeNull();
  await userEvent.type(screen.getByLabelText("질문"), "품질이 나빠진 원인은?");
  await userEvent.click(screen.getByRole("button", { name: "질문 조회" }));
  expect(posts[1]).toMatchObject({
    query_type: null,
    question: "품질이 나빠진 원인은?",
  });
  finish!();
  expect(
    await screen.findByText(/이 질문에 대한 생성 답변이 없습니다/),
  ).toBeTruthy();
  expect(screen.queryByRole("link", { name: "품질 현황 상세" })).toBeNull();
});

it("compares production and quality with missing values, zero, and scoped next actions", async () => {
  const posts: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        posts.push(body);
        return {
          ok: true,
          json: async () => ({
            ...body,
            id: posts.length,
            mode: "structured",
            as_of: now,
            evidence: [],
            evidence_total: 0,
            evidence_page_size: 25,
            series: {},
            metrics:
              body.query_type === "quality_summary"
                ? [
                    {
                      key: "first_pass_rate",
                      label: "초회 합격률",
                      value: 0,
                      unit: "%",
                      formula: "초회 PASS / 전체",
                      numerator: 0,
                      denominator: 2,
                    },
                    {
                      key: "final_pass_rate",
                      label: "최종 합격률",
                      value: 50,
                      unit: "%",
                      formula: "최종 PASS / 전체",
                      numerator: 1,
                      denominator: 2,
                    },
                  ]
                : [],
            groups:
              body.query_type === "process_progress"
                ? [
                    {
                      process_code: "ASSEMBLY",
                      unit: "EA",
                      planned: 10,
                      completed: 12,
                      progress_percent: 120,
                      delayed_plans: 0,
                    },
                    {
                      process_code: "CUT",
                      unit: "KG",
                      planned: 20,
                      completed: 0,
                      progress_percent: 0,
                      delayed_plans: 2,
                    },
                    {
                      process_code: "NO-PLAN",
                      unit: "EA",
                      planned: null,
                      completed: 5,
                      progress_percent: null,
                      delayed_plans: 0,
                    },
                  ]
                : [],
          }),
        };
      }
      return {
        ok: true,
        json: async () =>
          url.includes("/references/projects")
            ? { ...empty, items: [{ id: 2, label: "프로젝트 P" }], total: 1 }
            : empty,
      };
    }),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/agents/analysis?project_id=2&start=2026-01-01&include_synthetic=true",
      ]}
    >
      <AgentQuery screen="A02" />
    </MemoryRouter>,
  );
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("textbox", { name: "질문" })).toBeNull();
  expect(posts).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: "지표 분석" }));
  await screen.findByText("120%");
  expect(screen.getByText("0%")).toBeTruthy();
  expect(screen.getByText("진척률 산출 불가")).toBeTruthy();
  expect(
    document.querySelector(".analysis-progress-list article")?.textContent,
  ).toContain("CUT");
  expect(
    screen
      .getByRole("link", { name: "공정 계획·실적 확인" })
      .getAttribute("href"),
  ).toContain("start=2026-01-01");
  await userEvent.click(screen.getByRole("button", { name: /FAT 품질 분석/ }));
  expect(screen.queryByText("120%")).toBeNull();
  expect(posts).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "지표 분석" }));
  expect(await screen.findByText("+50%p")).toBeTruthy();
  expect(screen.getByText("합격 0 / 시험 체인 2건")).toBeTruthy();
  expect(posts[1]).toMatchObject({
    query_type: "quality_summary",
    area: "all",
    project_id: 2,
    start: "2026-01-01",
    include_synthetic: true,
  });
});

it("shows decision samples on entry and supports explicit real-only viewing", async () => {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      const sample =
        url.includes("/decisions?") && url.includes("include_synthetic=true");
      return {
        ok: true,
        json: async () =>
          sample
            ? {
                ...empty,
                total: 1,
                items: [
                  {
                    id: 99,
                    project_id: 409,
                    issue: "샘플 판단 표시 확인",
                    problem_type: "delivery",
                    selected_option: "분할 입고",
                    options: [],
                    rationale: "샘플 검토 근거",
                    is_synthetic: true,
                    recorded_by: "샘플 담당자",
                    created_at: now,
                    evidence: [],
                  },
                ],
              }
            : empty,
      };
    }),
  );
  render(
    <MemoryRouter initialEntries={["/agents/decisions"]}>
      <AgentDecisions writable={false} costs={false} />
    </MemoryRouter>,
  );
  expect(await screen.findByText("샘플 판단 표시 확인")).toBeTruthy();
  expect(screen.getByText("실제·샘플 기록을 함께 조회합니다")).toBeTruthy();
  await userEvent.click(screen.getByRole("link", { name: "실제 기록만 보기" }));
  expect(
    await screen.findByText("조건에 맞는 판단 기록이 없습니다"),
  ).toBeTruthy();
  expect(
    urls.some(
      (url) =>
        url.includes("/decisions?") && url.includes("include_synthetic=false"),
    ),
  ).toBe(true);
  expect(screen.queryByText("샘플 판단 표시 확인")).toBeNull();
});

it("filters urgent notifications across pages while keeping project and sample scope", async () => {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      return {
        ok: true,
        json: async () =>
          url.includes("/agents/recommendations?")
            ? {
                ...empty,
                total: 80,
                items: [item],
                retention_days: 30,
                as_of: now,
              }
            : empty,
      };
    }),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/agents/recommendations?project_id=2&include_synthetic=true&start=2026-01-01&page=3&kind=fat_failures",
      ]}
    >
      <AgentRecommendations writable={false} />
    </MemoryRouter>,
  );
  await screen.findByText("최종 시험을 검토하세요.");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(
    screen.getByText("조회 조건 전체 알림").closest("article")?.textContent,
  ).toContain("80");
  expect(
    screen.getByText("현재 페이지의 긴급 미완료").closest("article")
      ?.textContent,
  ).toContain("1");
  await userEvent.click(screen.getByRole("button", { name: "긴급 미처리" }));
  const query = new URL(
    [...urls].reverse().find((url) => url.includes("severity=critical"))!,
    "http://localhost",
  ).searchParams;
  expect(query.get("status")).toBe("open");
  expect(query.get("page")).toBe("1");
  expect(query.get("project_id")).toBe("2");
  expect(query.get("kind")).toBe("fat_failures");
  expect(query.get("include_synthetic")).toBe("true");
  expect(query.get("start")).toBe("2026-01-01");
});
