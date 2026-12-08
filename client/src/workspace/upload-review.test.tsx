// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  UploadDialog,
  suggestCategory,
} from "../pages/documents/upload-dialog";
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const categories = ["기타", "견적·계약", "설계·BOM", "고객 요구사항"];
test("reviews individual classifications and retries only failed uploads", async () => {
  const done = vi.fn();
  let failed = false;
  const requests: { title: string; category: string; filename: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = init.body as FormData;
      const file = body.get("file") as File;
      requests.push({
        title: String(body.get("title")),
        category: String(body.get("category")),
        filename: file.name,
      });
      const fail = file.name === "BOM.xlsx" && !failed;
      if (fail) failed = true;
      return {
        ok: !fail,
        status: fail ? 503 : 200,
        json: async () =>
          fail ? { error: { message: "일시 오류" } } : { duplicate: false },
      };
    }),
  );
  render(
    <UploadDialog
      projectId="7"
      existing={{ category: "기타" }}
      categories={categories}
      onClose={() => {}}
      onDone={done}
    />,
  );
  fireEvent.change(screen.getByLabelText(/파일 \(각 20MB/), {
    target: {
      files: [
        new File(["a"], "견적.pdf"),
        new File(["b"], "BOM.xlsx"),
        new File(["c"], "사양.txt"),
      ],
    },
  });
  expect(
    (screen.getByLabelText("견적.pdf 자료 분류") as HTMLSelectElement).value,
  ).toBe("견적·계약");
  fireEvent.change(screen.getByLabelText("BOM.xlsx 문서명"), {
    target: { value: "검토한 BOM" },
  });
  fireEvent.change(screen.getByLabelText("BOM.xlsx 자료 분류"), {
    target: { value: "기타" },
  });
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await screen.findByRole("button", { name: "미완료 파일 재시도" });
  expect(requests.map((r) => r.filename)).toEqual([
    "견적.pdf",
    "BOM.xlsx",
    "사양.txt",
  ]);
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "미완료 파일 재시도" }));
  await waitFor(() =>
    expect(done).toHaveBeenCalledWith(
      expect.stringContaining("업로드 3개 완료"),
    ),
  );
  expect(requests.map((r) => r.filename)).toEqual([
    "견적.pdf",
    "BOM.xlsx",
    "사양.txt",
    "BOM.xlsx",
  ]);
  expect(requests[3]).toMatchObject({ title: "검토한 BOM", category: "기타" });
});
test("keeps existing document identity when adding a revision", async () => {
  const done = vi.fn();
  const fetcher = vi.fn(async () => ({
    ok: true,
    json: async () => ({ duplicate: true }),
  }));
  vi.stubGlobal("fetch", fetcher);
  render(
    <UploadDialog
      projectId="7"
      existing={{ document_id: 8, title: "기존 문서", category: "견적·계약" }}
      categories={categories}
      onClose={() => {}}
      onDone={done}
    />,
  );
  fireEvent.change(screen.getByLabelText(/파일 \(각 20MB/), {
    target: { files: [new File(["x"], "BOM.xlsx")] },
  });
  expect(
    (screen.getByLabelText("BOM.xlsx 자료 분류") as HTMLSelectElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  const body = (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1]
    .body as FormData;
  expect(body.get("document_id")).toBe("8");
  expect(body.get("title")).toBe("기존 문서");
  expect(body.get("category")).toBe("견적·계약");
});
test("leaves ambiguous classification for review and rejects unsupported files before sending", async () => {
  expect(suggestCategory("견적/BOM.xlsx", categories).category).toBe("기타");
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  render(
    <UploadDialog
      projectId="7"
      existing={{}}
      categories={categories}
      onClose={() => {}}
      onDone={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText(/파일 \(각 20MB/), {
    target: { files: [new File(["x"], "legacy.xlsm")] },
  });
  fireEvent.click(screen.getByRole("button", { name: "업로드 시작" }));
  await screen.findByRole("button", { name: "미완료 파일 재시도" });
  expect(fetcher).not.toHaveBeenCalled();
  expect(
    screen.getByText("자동 등록을 지원하지 않는 파일 형식입니다."),
  ).toBeTruthy();
});
