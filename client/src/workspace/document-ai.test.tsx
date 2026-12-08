// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { ContentClassifier } from "../pages/documents/content-classifier";
import { DocumentLibrary } from "../pages/documents";
beforeAll(() => {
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
test("classification applies the chosen category with the observed content and run", async () => {
  const fetcher = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      candidates: [{ category: "설계·BOM", score: 0.6, evidence: "motor" }],
      run_id: 4,
      category: "기타",
      content_hash: "hash",
      sampled_chunks: 1,
      total_chunks: 1,
    }),
  }));
  vi.stubGlobal("fetch", fetcher);
  const changed = vi.fn();
  render(
    <ContentClassifier
      version={{
        id: 3,
        revision: 1,
        review_status: "draft",
        run: { status: "ready", warnings: [] },
      }}
      changed={changed}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "본문으로 분류 추천" }));
  fireEvent.click(await screen.findByRole("button", { name: "설계·BOM 적용" }));
  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  const calls = fetcher.mock.calls as unknown as [string, RequestInit][];
  expect(calls[0][1].method).toBe("POST");
  expect(calls[1][1].method).toBe("PUT");
  expect(JSON.parse(String(calls[1][1].body))).toEqual({
    category: "설계·BOM",
    previous_category: "기타",
    run_id: 4,
    content_hash: "hash",
  });
});
test("semantic results open the approved source at the matching element page", async () => {
  const paths: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      paths.push(path);
      return {
        ok: true,
        json: async () =>
          path.includes("/search?")
            ? {
                hits: [
                  {
                    version_id: 9,
                    element_id: 22,
                    ordinal: 22,
                    title: "사양서",
                    revision: 1,
                    location: { page: 22 },
                    text: "운반하중",
                    score: 0.7,
                  },
                ],
              }
            : path.includes("/versions/9")
              ? {
                  id: 9,
                  title: "사양서",
                  revision: 1,
                  review_status: "approved",
                  run: { status: "ready", warnings: [] },
                  elements: [],
                  reviews: [],
                  runs: [],
                  total_elements: 22,
                  checked_elements: 22,
                  byte_size: 3,
                }
              : path.includes("/documents")
                ? {
                    versions: [
                      {
                        id: 9,
                        title: "사양서",
                        category: "고객 요구사항",
                        revision: 1,
                        run: { status: "ready", warnings: [] },
                      },
                    ],
                    categories: [],
                    summary: {},
                  }
                : { batches: [] },
      };
    }),
  );
  render(<DocumentLibrary projectId="7" user={{ role: "viewer" }} />);
  await screen.findByRole("button", { name: "사양서" });
  fireEvent.change(screen.getByLabelText("검색 방식"), {
    target: { value: "semantic" },
  });
  fireEvent.change(screen.getByLabelText("검색어"), {
    target: { value: "무거운 물건 운반" },
  });
  fireEvent.click(screen.getByRole("button", { name: "검색" }));
  fireEvent.click(
    await screen.findByRole("button", { name: /사양서 · Rev.1/ }),
  );
  await waitFor(() =>
    expect(
      paths.some((path) =>
        path.includes("/versions/9?offset=20&limit=20&approved_only=true"),
      ),
    ).toBe(true),
  );
  expect(paths.some((path) => path.includes("&mode=semantic"))).toBe(true);
});
