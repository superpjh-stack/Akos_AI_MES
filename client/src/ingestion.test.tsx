import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BatchDialog } from "./pages/ingestion";
import { setToken } from "./api";
let received = false;
let uploads = 0;
const hash = "00".repeat(32);
function batch() {
  return {
    id: 7,
    name: "수집 시험",
    category: "기타",
    summary: {
      total: 2,
      received: received ? 2 : 1,
      ready: 0,
      failed: 0,
      searchable: 0,
    },
    items: [
      {
        id: 11,
        filename: "done.txt",
        byte_size: 4,
        sha256: hash,
        version_id: 3,
        status: "queued",
      },
      {
        id: 12,
        filename: "next.txt",
        byte_size: 4,
        sha256: hash,
        version_id: received ? 4 : null,
        status: received ? "queued" : "pending",
      },
    ],
  };
}
beforeEach(() => {
  received = false;
  uploads = 0;
  setToken("ingestion-test");
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  vi.stubGlobal("crypto", {
    randomUUID: () => "test-request-00000000",
    subtle: { digest: async () => new Uint8Array(32).buffer },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path, options = {}) => {
      if (String(path).endsWith("/file")) {
        expect(String(path)).toContain("/items/12/");
        expect(options.headers.Authorization).toBe("Bearer ingestion-test");
        expect(options.body).toBeInstanceOf(FormData);
        received = true;
        uploads++;
      }
      return { ok: true, json: async () => batch() };
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setToken("");
});
it("resumes only missing manifest files and keeps completed uploads", async () => {
  render(
    <BatchDialog
      projectId="3"
      batchId={7}
      categories={["기타"]}
      editable
      onClose={() => {}}
      onChanged={() => {}}
      onVersion={() => {}}
    />,
  );
  await screen.findByText("수집 작업 · 수집 시험");
  const files = ["done.txt", "next.txt"].map((name) => {
    const f = new File(["data"], name);
    Object.defineProperty(f, "arrayBuffer", {
      value: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    });
    return f;
  });
  await userEvent.upload(
    screen.getByLabelText("수집할 파일 (최대 1,000개)"),
    files,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "미수신 파일 이어 올리기" }),
  );
  await screen.findByText(/이번 전송 1개 완료/);
  expect(uploads).toBe(1);
  await waitFor(() =>
    expect(screen.queryByLabelText("수집할 파일 (최대 1,000개)")).toBeNull(),
  );
});
it("shows viewers progress without upload controls", async () => {
  render(
    <BatchDialog
      projectId="3"
      batchId={7}
      categories={["기타"]}
      editable={false}
      onClose={() => {}}
      onChanged={() => {}}
      onVersion={() => {}}
    />,
  );
  await screen.findByText("수집 작업 · 수집 시험");
  expect(screen.queryByLabelText("수집할 파일 (최대 1,000개)")).toBeNull();
  expect(screen.getByText("업로드 대기")).toBeTruthy();
});
