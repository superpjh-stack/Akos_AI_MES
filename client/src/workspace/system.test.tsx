import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { Accounts } from "../pages/business";
import { NotificationRules, SystemLogs, SystemSettings } from "../pages/system";
import { WorkspacePageSize, useWorkspaceFilters } from "./api";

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

function mockApi(
  resolve: (url: URL, request: RequestInit) => object = () => ({}),
) {
  const calls = vi.fn(async (path: string, request: RequestInit) => ({
    ok: true,
    json: async () => resolve(new URL(path, "http://localhost"), request),
  }));
  vi.stubGlobal("fetch", calls);
  return calls;
}

const emptyPage = { items: [], total: 0, page: 1, page_size: 25 };

it("shows immutable change details and filters the operations tab on the server", async () => {
  const fetch = mockApi(({ pathname, searchParams }) => {
    if (!pathname.endsWith("/logs")) return emptyPage;
    return searchParams.get("kind") === "operation"
      ? emptyPage
      : {
          ...emptyPage,
          total: 1,
          items: [
            {
              id: 1,
              at: "2026-05-05T00:00:00Z",
              actor: "admin",
              action: "system.settings_changed",
              project_id: null,
              target: "workspace",
              details: {
                synthetic_project_ids: [72],
                before: { default_page_size: 25 },
                after: { default_page_size: 50 },
              },
            },
          ],
        };
  });
  render(
    <MemoryRouter>
      <SystemLogs />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "상세 보기" }));
  expect(screen.getByText("변경 전")).toBeTruthy();
  expect(screen.getByText("가상 프로젝트 참조 #72")).toBeTruthy();
  expect(screen.getByText(/"default_page_size": 50/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "닫기" }));
  fireEvent.click(screen.getByRole("button", { name: "업무 로그" }));
  fireEvent.change(screen.getByLabelText("사용자"), {
    target: { value: "buyer" },
  });
  await waitFor(() =>
    expect(
      fetch.mock.calls.some(
        ([path]) =>
          path.includes("kind=operation") && path.includes("actor=buyer"),
      ),
    ).toBe(true),
  );
});

it("previews an external rule and saves the rule only after a separate save click", async () => {
  const fetch = mockApi(({ pathname }) =>
    pathname.endsWith("/preview")
      ? {
          as_of: "2026-01-05T01:02:00Z",
          observed_count: 4,
          threshold_met: true,
          recipient_count: 2,
          status: "unconnected",
        }
      : emptyPage,
  );
  render(
    <MemoryRouter>
      <NotificationRules />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "규칙 등록" }));
  fireEvent.change(screen.getByLabelText("채널"), {
    target: { value: "external_unconnected" },
  });
  fireEvent.change(screen.getByLabelText("임계 건수"), {
    target: { value: "3" },
  });
  fireEvent.click(screen.getByRole("button", { name: "화면 알림 미리보기" }));
  expect(await screen.findByText(/실제 대상 데이터 4건/)).toBeTruthy();
  expect(screen.getByText("외부 채널 미연결")).toBeTruthy();
  expect(
    fetch.mock.calls.filter(([, init]) => init.method === "POST"),
  ).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  await waitFor(() =>
    expect(
      fetch.mock.calls.filter(([, init]) => init.method === "POST"),
    ).toHaveLength(2),
  );
  const [path, request] = fetch.mock.calls.filter(
    ([, init]) => init.method === "POST",
  )[1];
  expect(path).toBe("/api/workspace/system/notifications");
  expect(JSON.parse(String(request.body))).toMatchObject({
    kind: "purchase_delays",
    threshold: 3,
    channel: "external_unconnected",
    project_id: null,
  });
});

it("saves versioned operational settings and updates the current default page size", async () => {
  let settings = {
    version: 2,
    updated_by: "관리자",
    updated_at: null,
    values: {
      equipment_stale_minutes: 5,
      default_page_size: 25,
      notification_retention_days: 90,
    },
  };
  const fetch = mockApi(({ pathname }, init) => {
    if (pathname.endsWith("/connections")) return [];
    if (init.method === "PUT") {
      const body = JSON.parse(String(init.body));
      settings = {
        ...settings,
        version: body.version + 1,
        values: body.values,
      };
    }
    return settings;
  });
  const apply = vi.fn();
  render(
    <MemoryRouter>
      <SystemSettings onPageSizeChange={apply} />
    </MemoryRouter>,
  );
  fireEvent.change(await screen.findByLabelText("설비 미확인 기준 (분)"), {
    target: { value: "12" },
  });
  fireEvent.change(screen.getByLabelText(/목록 기본 표시 건수/), {
    target: { value: "50" },
  });
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  expect(await screen.findByText("설정을 저장했습니다.")).toBeTruthy();
  expect(apply).toHaveBeenCalledWith(50);
  const [, init] = fetch.mock.calls.find(
    ([, request]) => request.method === "PUT",
  )!;
  expect(JSON.parse(String(init.body))).toEqual({
    version: 2,
    values: {
      equipment_stale_minutes: 12,
      default_page_size: 50,
      notification_retention_days: 90,
    },
  });
});

it("honors an explicit URL page size and uses the configured default after reset", () => {
  function FiltersProbe() {
    const controls = useWorkspaceFilters();
    const { search } = useLocation();
    return (
      <>
        <output aria-label="페이지 크기">{controls.value.page_size}</output>
        <output aria-label="쿼리">{search}</output>
        <button onClick={controls.onReset}>초기화</button>
        <button
          onClick={() => controls.onChange({ ...controls.value, page: 2 })}
        >
          다음
        </button>
      </>
    );
  }
  render(
    <MemoryRouter initialEntries={["/?page_size=10&page=2"]}>
      <WorkspacePageSize.Provider value={50}>
        <FiltersProbe />
      </WorkspacePageSize.Provider>
    </MemoryRouter>,
  );
  expect(screen.getByLabelText("페이지 크기").textContent).toBe("10");
  fireEvent.click(screen.getByRole("button", { name: "초기화" }));
  expect(screen.getByLabelText("페이지 크기").textContent).toBe("50");
  fireEvent.click(screen.getByRole("button", { name: "다음" }));
  expect(screen.getByLabelText("쿼리").textContent).not.toContain("page_size");
});

it("filters accounts and assigns a searched project through the existing account update", async () => {
  const fetch = mockApi(({ pathname, searchParams }) => {
    if (pathname === "/api/users")
      return {
        ...emptyPage,
        total: 1,
        items: [
          {
            id: 2,
            username: "buyer",
            display_name: "구매 담당자",
            role: "buyer",
            role_label: "구매 담당",
            active: true,
            project_ids: [],
          },
        ],
      };
    return searchParams.get("search") === "ACOS"
      ? {
          ...emptyPage,
          total: 1,
          items: [{ id: 72, label: "ACOS-72 · 포장 설비" }],
        }
      : emptyPage;
  });
  render(
    <MemoryRouter>
      <Accounts />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByRole("combobox", { name: "계정 상태" }), {
    target: { value: "true" },
  });
  fireEvent.click(await screen.findByRole("button", { name: "권한 변경" }));
  fireEvent.change(screen.getByLabelText("배정할 프로젝트 추가 검색"), {
    target: { value: "ACOS" },
  });
  await screen.findByRole("option", { name: "ACOS-72 · 포장 설비" });
  fireEvent.change(
    screen.getByRole("combobox", { name: "배정할 프로젝트 추가" }),
    { target: { value: "72" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  await waitFor(() =>
    expect(fetch.mock.calls.some(([path]) => path === "/api/users/2")).toBe(
      true,
    ),
  );
  const [, request] = fetch.mock.calls.find(
    ([path]) => path === "/api/users/2",
  )!;
  expect(request.method).toBe("PUT");
  expect(JSON.parse(String(request.body))).toMatchObject({
    active: true,
    project_ids: [72],
    role: "buyer",
  });
  expect(
    fetch.mock.calls.some(
      ([path]) =>
        path.startsWith("/api/users?") && path.includes("active=true"),
    ),
  ).toBe(true);
});
