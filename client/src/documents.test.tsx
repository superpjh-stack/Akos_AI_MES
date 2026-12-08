import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentLibrary } from "./pages/documents";
import { setToken } from "./api";
let calls: { path: string; method: string; body: any }[] = [];
const admin = { username: "admin", role: "admin" };
let detail: any;
beforeEach(() => {
  calls = [];
  setToken("docs-test");
  detail = {
    id: 8,
    document_id: 2,
    title: "BOM",
    revision: 1,
    filename: "bom.txt",
    extension: ".txt",
    sha256: "a".repeat(64),
    byte_size: 10,
    uploaded_by: "관리자",
    review_status: "draft",
    is_current: false,
    total_elements: 1,
    checked_elements: 0,
    run: { id: 9, status: "ready", warnings: [] },
    elements: [
      {
        id: 10,
        ordinal: 1,
        location: { block: 1 },
        original_text: "motor 4",
        text: "motor 4",
        checked: false,
        edit_version: 0,
      },
    ],
    runs: [],
    reviews: [],
  };
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path, init = {}) => {
      const body =
        init.body instanceof FormData
          ? init.body
          : init.body
            ? JSON.parse(init.body)
            : undefined;
      calls.push({ path: String(path), method: init.method || "GET", body });
      let data: any;
      if (String(path).includes("/search?")) data = { hits: [] };
      else if (String(path).includes("/elements/")) {
        detail = {
          ...detail,
          checked_elements: 1,
          elements: [
            {
              ...detail.elements[0],
              text: body.text,
              checked: body.checked,
              edit_version: 1,
            },
          ],
        };
        data = { saved: true };
      } else if (init.method === "POST")
        data = { duplicate: false, version: detail };
      else if (String(path).includes("/versions/8?")) data = detail;
      else
        data = {
          categories: ["설계·BOM", "기타"],
          summary: {
            documents: 1,
            versions: 1,
            pending_review: 1,
            approved_current: 0,
          },
          versions: [detail],
        };
      return { ok: true, status: 200, json: async () => data };
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setToken("");
});
it("uploads a real multipart file scoped to the selected project", async () => {
  render(<DocumentLibrary projectId="3" user={admin} />);
  await userEvent.click(
    await screen.findByRole("button", { name: "자료 업로드" }),
  );
  const file = new File(["ACOS document"], "spec.txt", { type: "text/plain" });
  await userEvent.upload(screen.getByLabelText("파일 (각 20MB 이하)"), file);
  await userEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await screen.findByText(/업로드 1개 완료/);
  const call = calls.find((c) => c.method === "POST")!;
  expect(call.path).toBe("/api/library/projects/3/documents");
  expect(call.body.get("file").name).toBe("spec.txt");
});
it("saves corrected text with an optimistic revision and checked flag", async () => {
  render(<DocumentLibrary projectId="3" user={admin} />);
  await userEvent.click(await screen.findByRole("button", { name: "BOM" }));
  const input = await screen.findByLabelText("검수 내용 · 1번");
  await userEvent.clear(input);
  await userEvent.type(input, "motor 8");
  await userEvent.click(screen.getByLabelText("원본과 대조 완료"));
  await userEvent.click(screen.getByRole("button", { name: "검수 저장" }));
  await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
  expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
    text: "motor 8",
    checked: true,
    edit_version: 0,
  });
});
it("never offers upload or edits to a viewer", async () => {
  render(<DocumentLibrary projectId="3" user={{ role: "viewer" }} />);
  await screen.findByRole("button", { name: "BOM" });
  expect(screen.queryByRole("button", { name: "자료 업로드" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "BOM" }));
  await screen.findByLabelText("검수 내용 · 1번");
  expect(screen.queryByRole("button", { name: "검수 저장" })).toBeNull();
  expect(screen.queryByRole("button", { name: "검수 판정" })).toBeNull();
});
it("keeps approved text read-only and exposes withdrawal rather than reapproval", async () => {
  detail.review_status = "approved";
  detail.checked_elements = 1;
  detail.elements[0].checked = true;
  render(<DocumentLibrary projectId="3" user={admin} />);
  await userEvent.click(await screen.findByRole("button", { name: "BOM" }));
  expect(
    ((await screen.findByLabelText("검수 내용 · 1번")) as HTMLTextAreaElement)
      .disabled,
  ).toBe(true);
  expect(screen.queryByRole("button", { name: "검수 저장" })).toBeNull();
  expect(screen.getByRole("button", { name: "승인 철회" })).toBeTruthy();
});
it("uses the project-scoped approved keyword endpoint and shows an empty result honestly", async () => {
  render(<DocumentLibrary projectId="3" user={admin} />);
  await screen.findByRole("button", { name: "BOM" });
  await userEvent.type(screen.getByLabelText("검색어"), "MOTOR-001");
  await userEvent.click(screen.getByRole("button", { name: /^검색$/ }));
  await screen.findByText("일치하는 승인 자료가 없습니다.");
  expect(
    calls.some((c) => c.path === "/api/library/projects/3/search?q=MOTOR-001"),
  ).toBe(true);
});
