import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, AlertTriangle, BarChart3 } from "lucide-react";
import { filterParams } from "../../workspace/api";
import type { Page } from "../../workspace/types";
import { LoadState, useProcessData } from "../process/shared";
import {
  Filters,
  Grid,
  Pager,
  Search,
  projectLabel,
  sourceLink,
  useFatFilters,
} from "./shared";

type Group = {
  item: string;
  count: number;
  repeat_projects: number;
  cumulative_percent: number;
};
type Failure = {
  id: number;
  project_id: number;
  item_code: string;
  tested_on: string;
  issue: string;
  action: string;
  previous_id: number | null;
  is_synthetic: boolean;
};
type Analysis = {
  synthetic_count: number;
  failure_count: number;
  test_count: number;
  groups: Group[];
  actions: Record<string, number>;
  history: Page<Failure>;
};

export function FatFailures() {
  const state = useFatFilters();
  const [retry, setRetry] = useState(0);
  const response = useProcessData<Analysis>(
    "/analytics/failures",
    { ...state.query, item: state.params.get("item") },
    retry,
  );
  const data = response?.data;
  const top = data?.groups[0];
  const target =
    data?.groups.findIndex((group) => group.cumulative_percent >= 80) ?? -1;
  return (
    <div className="purchase-workbench failure-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">REPEAT FAILURE ANALYSIS</span>
          <h2>반복되는 실패, 먼저 줄일 항목부터.</h2>
          <p>
            실패 빈도와 반복 발생 프로젝트를 확인하고, 기록된 조치와 재시험
            결과를 비교하세요.
          </p>
        </div>
        <BarChart3 size={44} aria-hidden="true" />
      </header>
      <div className="failure-summary" aria-label="시험 실패 요약">
        <article>
          <span>전체 시험</span>
          <strong>
            {data ? data.test_count.toLocaleString() : "—"}
            <small> 건</small>
          </strong>
          <p>조회 범위의 시험 기록</p>
        </article>
        <article>
          <span>FAIL 시험</span>
          <strong>
            {data ? data.failure_count.toLocaleString() : "—"}
            <small> 건</small>
          </strong>
          <p>재시험의 FAIL 기록도 포함</p>
        </article>
        <article>
          <span>시험 실패율</span>
          <strong>
            {data?.test_count
              ? ((data.failure_count / data.test_count) * 100).toFixed(1) + "%"
              : "산출 불가"}
          </strong>
          <p>FAIL 건수 ÷ 전체 시험 건수</p>
        </article>
      </div>
      {data && top && (
        <section className="failure-focus">
          <AlertTriangle size={24} />
          <div>
            <strong>우선 확인: {top.item}</strong>
            <p>
              실패 {top.count}건 · 같은 항목이 2회 이상 실패한 프로젝트{" "}
              {top.repeat_projects}개
            </p>
            <small>
              {target >= 0
                ? `빈도 상위 ${target + 1}개 항목이 전체 실패의 80% 이상을 차지합니다.`
                : "실패 빈도와 실제 영향을 함께 고려해 우선순위를 정하세요."}
            </small>
          </div>
          <button
            className="primary"
            onClick={() => state.set("item", top.item)}
          >
            관련 이력 보기 <ArrowRight size={16} />
          </button>
        </section>
      )}
      <section className="material-search">
        <div className="purchase-section-heading">
          <h2>분석 범위</h2>
          <p>
            기간은 시험일 기준입니다. 항목을 선택하면 요약·순위·이력이 모두 해당
            검색 범위로 바뀝니다.
          </p>
        </div>
        <Filters state={state} showSyntheticToggle={false}>
          <Search state={state} name="item" label="시험 항목" />
        </Filters>
        {state.params.get("item") && (
          <div className="material-scope">
            <strong>선택 항목: {state.params.get("item")}</strong>
            <button className="secondary" onClick={() => state.set("item", "")}>
              항목 선택 해제
            </button>
          </div>
        )}
      </section>
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRetry((n) => n + 1)}>
          실패 분석 다시 불러오기
        </button>
      )}
      {data && (
        <>
          {!data.test_count ? (
            <div className="purchase-empty">
              <h3>집계할 시험 기록이 없습니다.</h3>
              <p>
                프로젝트·시험일·항목 조건을 확인하세요. 시험이 없으면 실패율을
                산출하지 않습니다.
              </p>
              <button className="secondary" onClick={state.reset}>
                조회 조건 초기화
              </button>
            </div>
          ) : (
            data.failure_count === 0 && (
              <div className="failure-clear">
                <strong>조회 범위에 FAIL 기록이 없습니다.</strong>
                <p>
                  다른 기간이나 프로젝트의 시험까지 합격했다는 의미는 아닙니다.
                </p>
              </div>
            )
          )}
          {state.query.include_synthetic && (
            <p className="production-muted">
              전체 시험 중 가상 {data.synthetic_count}건 포함 · 샘플 자료가
              반영된 분석입니다.
            </p>
          )}
          <section className="failure-pareto panel">
            <div className="material-results-heading">
              <h2>시험 항목별 실패 파레토</h2>
              <span>현재 페이지가 아닌 조회 범위 전체 집계</span>
            </div>
            <p>
              항목을 누르면 실패와 조치 이력을 좁혀 볼 수 있습니다. 누적 비율은
              실패 건수가 많은 순서로 더한 비율입니다.
            </p>
            {data.groups.length ? (
              <div className="table-wrap">
                <table>
                  <caption>항목별 실패 건수·누적 비율·반복 프로젝트</caption>
                  <thead>
                    <tr>
                      <th>우선순위 / 항목</th>
                      <th>실패 빈도</th>
                      <th>누적 비율</th>
                      <th>2회 이상 실패한 프로젝트</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.groups.map((group, index) => (
                      <tr key={group.item}>
                        <th scope="row">
                          <span className="failure-rank">{index + 1}</span>
                          <button onClick={() => state.set("item", group.item)}>
                            {group.item}
                          </button>
                        </th>
                        <td>
                          <div className="failure-bar">
                            <meter
                              aria-label={`${group.item} 실패 빈도`}
                              min={0}
                              max={Math.max(
                                1,
                                ...data.groups.map((g) => g.count),
                              )}
                              value={group.count}
                            />
                            <strong>{group.count}건</strong>
                          </div>
                        </td>
                        <td>
                          <div className="failure-cumulative">
                            <span>{group.cumulative_percent.toFixed(1)}%</span>
                            <progress
                              aria-label={`${group.item} 누적 비율`}
                              max={100}
                              value={group.cumulative_percent}
                            />
                          </div>
                        </td>
                        <td>{group.repeat_projects}개</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty">조회된 실패 항목이 없습니다.</p>
            )}
          </section>
          <section className="failure-actions panel">
            <h2>실패 시험에 기록된 조치</h2>
            <p>
              같은 조치 문구가 기록된 횟수입니다. 자주 등장하는 조치가 효과적인
              조치라는 뜻은 아닙니다. 원본 시험과 최신 결과를 함께 확인하세요.
            </p>
            <Grid
              rows={Object.entries(data.actions).sort((a, b) => b[1] - a[1])}
              empty="조회된 조치가 없습니다."
              columns={[
                ["조치 내용", (r) => r[0] || "조치 미기록"],
                ["기록 건수", (r) => `${r[1]}건`],
              ]}
            />
          </section>
          <section className="failure-history">
            <div className="material-results-heading">
              <h2>실패·조치 이력</h2>
              <span>
                전체 {data.history.total}건 · 현재 페이지{" "}
                {data.history.items.length}건
              </span>
            </div>
            <p className="production-muted">
              아래는 당시 FAIL 기록입니다. 이후 재시험에서 합격했을 수 있으므로
              현재 미해결 상태로 단정하지 않습니다.
            </p>
            {!data.history.items.length ? (
              <p className="purchase-empty">조회된 실패 이력이 없습니다.</p>
            ) : (
              <div className="failure-history-list">
                {data.history.items.map((row) => (
                  <article key={row.id}>
                    <header>
                      <div>
                        <strong>{row.item_code}</strong>
                        <span className="failure-past">당시 FAIL</span>
                      </div>
                      <span>
                        {projectLabel(row)} · {row.tested_on}
                      </span>
                    </header>
                    <div className="failure-comparison">
                      <section>
                        <h3>실패 내용</h3>
                        <p>{row.issue || "실패 내용 미기록"}</p>
                      </section>
                      <section>
                        <h3>기록된 조치</h3>
                        <p>{row.action || "조치 미기록"}</p>
                      </section>
                    </div>
                    <footer>
                      <Link
                        to={sourceLink(
                          row.id,
                          row.project_id,
                          state.query.include_synthetic || row.is_synthetic,
                        )}
                      >
                        {row.item_code} · 시험 #{row.id}
                      </Link>
                      {row.previous_id ? (
                        <Link
                          to={sourceLink(
                            row.previous_id,
                            row.project_id,
                            state.query.include_synthetic || row.is_synthetic,
                          )}
                        >
                          이전 시험 #{row.previous_id}
                        </Link>
                      ) : (
                        <span>최초 시험</span>
                      )}
                      <Link
                        className="failure-latest"
                        to={`/fat/results?${filterParams({ project_id: row.project_id, include_synthetic: state.query.include_synthetic || row.is_synthetic, item: row.item_code, latest_only: true })}`}
                      >
                        항목 최신 결과 확인 <ArrowRight size={14} />
                      </Link>
                    </footer>
                  </article>
                ))}
              </div>
            )}
            <p className="production-muted">
              ‘항목 최신 결과 확인’은 기간 제한 없이 해당 프로젝트·항목의 최신
              결과를 조회합니다.
            </p>
            <Pager page={data.history} state={state} />
          </section>
        </>
      )}
    </div>
  );
}
