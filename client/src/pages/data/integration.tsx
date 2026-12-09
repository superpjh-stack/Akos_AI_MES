import { LibraryDemo } from "./library-demo";
import { useSearchParams } from "react-router-dom";
import { useCallback, useState } from "react";
import { Database, FileCheck2, FolderOpen } from "lucide-react";
import type { Row } from "../../api";
import type { Page } from "../../workspace/types";
import { Filters, Pager } from "../fat/shared";
import { DocumentLibrary } from "../documents";
import { LoadState, useProcessData } from "../process/shared";
import { DocumentQueue, categories } from "./document-queue";
import { useDataFilters } from "./shared";

type Source = {
  id: number;
  project_code: string;
  is_synthetic: boolean;
  batches: number;
  versions: number;
  awaiting_review: number;
  failed: number;
  categories?: {
    category: string;
    versions: number;
    awaiting_review: number;
    failed: number;
    current: number;
  }[];
};
type Sources = Page<Source> & {
  summary?: Pick<Source, "versions" | "awaiting_review" | "failed" | "batches">;
};

export function Integration({
  state,
  user,
}: {
  state: ReturnType<typeof useDataFilters>;
  user: Row;
}) {
  const [, setSearchParams] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const refreshSources = useCallback(() => setRevision((n) => n + 1), []);
  const response = useProcessData<Sources>(
    "/data/sources",
    state.query,
    revision,
    true,
  );
  const byKind = state.params.get("view") === "kinds";
  const data = response?.data;
  function navigate(values: Record<string, string>) {
    const next = new URLSearchParams(state.params);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete("page");
    // Update the URL atomically to retain the selected project/category.
    setSearchParams(next);
  }
  const selected = data?.items.find((p) => p.id === state.query.project_id);
  return (
    <div className="purchase-workbench integration-workbench">
      <header className="order-compact-header">
        <div>
          <span className="purchase-eyebrow">PROJECT LIBRARY</span>
          <h2>과거 프로젝트 자료를 다음 견적의 근거로.</h2>
          <p>
            프로젝트를 선택해 요구사항·견적·설계·정산 자료를 모으고, 원본과
            개정을 확인해 검색 가능한 자료로 준비하세요.
          </p>
          <small>
            자료실에서 승인 자료 의미 검색과 본문 분류를 사용할 수 있습니다.
            스캔 자료는 OCR 추출 후 검수합니다.
          </small>
        </div>
        <Database size={46} aria-hidden="true" />
      </header>
      <LibraryDemo />
      <nav className="tabs" aria-label="자료 관리 방식">
        <button
          aria-pressed={!byKind}
          onClick={() => navigate({ view: "", version_id: "" })}
        >
          프로젝트별 자료 현황
        </button>
        <button
          aria-pressed={byKind}
          onClick={() => navigate({ view: "kinds", version_id: "" })}
        >
          종류별 검수·처리
        </button>
      </nav>
      <div className="alarm-summary">
        <article>
          <span>등록 개정</span>
          <strong>
            {data?.summary?.versions ?? "—"}
            <small> 건</small>
          </strong>
          <small>원본 자료의 등록된 개정 수</small>
        </article>
        <article>
          <span>추출 완료 · 검수 대기</span>
          <strong>
            {data?.summary?.awaiting_review ?? "—"}
            <small> 건</small>
          </strong>
          <small>원본과 추출 결과를 대조하세요</small>
        </article>
        <article>
          <span>추출 실패</span>
          <strong>
            {data?.summary?.failed ?? "—"}
            <small> 건</small>
          </strong>
          <small>해당 자료의 처리 이력을 확인하세요</small>
        </article>
      </div>
      <div className="integration-steps">
        <span>
          <FolderOpen size={18} /> 1. 프로젝트 선택
        </span>
        <span>
          <Database size={18} /> 2. 자료 업로드·수집
        </span>
        <span>
          <FileCheck2 size={18} /> 3. 추출 결과 검수·승인
        </span>
      </div>
      <section className="panel">
        <h2>프로젝트와 등록기간 찾기</h2>
        <p className="muted">
          기간은 자료 등록일 기준입니다. 요약은 페이지와 관계없이 전체 조회
          범위를 집계합니다. 수집 작업 {data?.summary?.batches ?? "—"}건.
        </p>
        <Filters state={state} showSyntheticToggle={false} />
        <button className="secondary" onClick={refreshSources}>
          현황 다시 조회
        </button>
      </section>
      {byKind ? (
        <DocumentQueue
          state={state}
          revision={revision}
          open={(row) =>
            navigate({
              view: "",
              project_id: String(row.project_id),
              category: row.category,
              version_id: String(row.id),
              include_synthetic:
                row.is_synthetic || state.query.include_synthetic ? "true" : "",
            })
          }
        />
      ) : (
        <section className="panel">
          <div className="panel-title">
            <h2>문서 및 일괄 수집 현황</h2>
            <small>추출 실패 많은 순 → 검수 대기 많은 순</small>
          </div>
          <LoadState response={response} />
          {data && response?.error && (
            <p role="status">
              마지막으로 조회한 수집 현황입니다. 현황 다시 조회로 최신 상태를
              확인하세요.
            </p>
          )}
          {data && !data.items.length && (
            <div className="precheck-empty">
              <FolderOpen size={32} />
              <h3>조회할 프로젝트가 없습니다.</h3>
              <p>
                프로젝트와 조회 조건을 확인하세요. 접근 가능한 프로젝트를
                선택하면 자료를 등록할 수 있습니다.
              </p>
            </div>
          )}
          <div className="integration-projects">
            {data?.items.map((row) => (
              <article
                key={row.id}
                className={`integration-project ${row.failed ? "needs-check" : ""} ${selected?.id === row.id ? "selected" : ""}`}
              >
                <div className="panel-title">
                  <button
                    className="document-link"
                    aria-pressed={selected?.id === row.id}
                    onClick={() => state.set("project_id", String(row.id))}
                  >
                    {row.project_code}
                    {row.is_synthetic && " · 가상"}
                  </button>
                  <span className="precheck-status">
                    {row.failed
                      ? "추출 실패 확인"
                      : row.awaiting_review
                        ? "검수할 자료 있음"
                        : row.versions
                          ? "등록 자료 있음"
                          : "자료 등록 시작"}
                  </span>
                </div>
                <dl>
                  {(
                    [
                      ["batches", "수집 작업"],
                      ["versions", "등록 개정"],
                      ["awaiting_review", "검수 대기"],
                      ["failed", "추출 실패"],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd aria-label={`${label} ${row[key]}건`}>
                        {row[key]}
                        <small> 건</small>
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="integration-category-list">
                  {categories.map((category) => {
                    const item = row.categories?.find(
                      (c) => c.category === category,
                    );
                    return (
                      <button
                        key={category}
                        onClick={() =>
                          navigate({
                            view: "",
                            project_id: String(row.id),
                            category,
                            version_id: "",
                          })
                        }
                      >
                        <strong>{category}</strong>
                        <small>
                          {item
                            ? `등록 ${item.versions} · 현행 승인 ${item.current} · 검수 대기 ${item.awaiting_review} · 실패 ${item.failed}`
                            : "조회 기간 등록 없음"}
                        </small>
                      </button>
                    );
                  })}
                </div>
                <p className="muted">
                  필수 자료 기준이 없어 미등록을 누락으로 판정하지 않습니다.
                  현행 승인 수는 조회 기간에 등록된 개정 중 현재 유효한
                  자료입니다.
                </p>
                <p>
                  {row.failed
                    ? "추출에 실패한 자료의 오류와 처리 이력을 자료실에서 확인하세요."
                    : row.awaiting_review
                      ? "추출 완료는 승인 완료가 아닙니다. 원본과 대조한 뒤 검수하세요."
                      : row.versions
                        ? "자료실에서 개정과 검수 상태를 확인할 수 있습니다."
                        : "아래 프로젝트 버튼을 선택한 뒤 원본 파일을 업로드하세요."}
                </p>
                <button
                  className="primary"
                  onClick={() => state.set("project_id", String(row.id))}
                >
                  {selected?.id === row.id
                    ? "선택된 프로젝트"
                    : "자료 관리 열기"}
                </button>
              </article>
            ))}
          </div>
          {data && <Pager page={data} state={state} />}
        </section>
      )}
      {!byKind &&
        (selected ? (
          <section className="panel integration-library">
            <div className="panel-title">
              <div>
                <span className="purchase-eyebrow">SELECTED PROJECT</span>
                <h2>{selected.project_code} · 전체 자료 및 수집 작업</h2>
              </div>
              <button
                className="secondary"
                onClick={() => state.set("project_id", "")}
              >
                다른 프로젝트 선택
              </button>
            </div>
            <p className="muted">
              아래 자료실은 선택한 프로젝트의 전체 기간 자료입니다. 위 현황의
              등록기간 필터와 별도로 표시됩니다.
            </p>
            <DocumentLibrary
              key={`${selected.id}/${state.params.get("version_id") ?? ""}/${state.params.get("category") ?? ""}`}
              projectId={String(selected.id)}
              user={user}
              initialVersion={Number(state.params.get("version_id")) || null}
              initialCategory={state.params.get("category") ?? undefined}
              onSourcesChanged={refreshSources}
            />
          </section>
        ) : (
          <section className="precheck-empty">
            <FolderOpen size={30} />
            <h3>자료를 관리할 프로젝트를 선택하세요</h3>
            <p>
              프로젝트 카드 또는 검색의 프로젝트 선택으로 업로드·일괄
              수집·검수를 시작할 수 있습니다.
            </p>
          </section>
        ))}
    </div>
  );
}
