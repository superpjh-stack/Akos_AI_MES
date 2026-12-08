// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { DocumentLibrary } from "../pages/documents";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
test("organizes project revisions without treating stored or superseded files as searchable", async () => {
  const base = {
    created_at: "2026-12-08T01:00:00Z",
    document_id: 1,
    category: "견적·계약",
    uploaded_by: "담당자",
    checked_elements: 1,
    total_elements: 1,
  };
  const versions = [
    {
      ...base,
      id: 1,
      title: "과거 견적",
      filename: "old.xlsx",
      revision: 1,
      review_status: "approved",
      is_current: false,
      run: { status: "ready" },
    },
    {
      ...base,
      id: 2,
      title: "현행 견적",
      filename: "final.xlsx",
      revision: 2,
      review_status: "approved",
      is_current: true,
      run: { status: "ready" },
    },
    {
      ...base,
      id: 3,
      document_id: 2,
      title: "스캔 사양서",
      filename: "scan.pdf",
      category: "고객 요구사항",
      revision: 1,
      review_status: "draft",
      is_current: false,
      run: { status: "failed" },
    },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => ({
      ok: true,
      json: async () =>
        path.includes("/documents")
          ? {
              versions,
              categories: [
                "고객 요구사항",
                "견적·계약",
                "설계·BOM",
                "정산·회고",
              ],
              summary: {
                documents: 2,
                versions: 3,
                pending_review: 1,
                approved_current: 1,
              },
            }
          : { batches: [], total: 0 },
    })),
  );
  render(<DocumentLibrary projectId="1" user={{ role: "viewer" }} />);
  await screen.findByRole("button", { name: "현행 견적" });
  const organizer = within(
    screen.getByRole("region", { name: "프로젝트 자료 정리" }),
  );
  expect(organizer.getByText("문서 1 · 개정 2")).toBeTruthy();
  expect(organizer.getByText(/등록 권장: 설계·BOM · 정산·회고/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("자료 준비 상태"), {
    target: { value: "current" },
  });
  expect(screen.queryByRole("button", { name: "과거 견적" })).toBeNull();
  expect(screen.queryByRole("button", { name: "스캔 사양서" })).toBeNull();
  expect(screen.getByRole("button", { name: "현행 견적" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "자료 조건 초기화" }));
  fireEvent.change(screen.getByLabelText("문서명·파일명"), {
    target: { value: "SCAN.PDF" },
  });
  expect(screen.getByRole("button", { name: "스캔 사양서" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "현행 견적" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "자료 조건 초기화" }));
  expect(screen.getByRole("button", { name: "과거 견적" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "자료 업로드" })).toBeNull();
});
