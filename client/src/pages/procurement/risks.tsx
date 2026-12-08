import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, RefreshCw } from "lucide-react";
import type { Page } from "../../workspace/types";
import {
  Field,
  Filters,
  Grid,
  Pager,
  Search,
  useFatFilters,
} from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import {
  base,
  evidence,
  projectName,
  SelectFilter,
  type Order,
} from "./shared";
import { RiskDetail, riskNext, riskReason } from "./risk-detail";

type Supplier = {
  supplier: string;
  orders: number;
  synthetic_orders: number;
  orders_with_synthetic_receipts: number;
  completed: number;
  late_completed: number;
  overdue: number;
  missing_promises: number;
};
type RiskPage = Page<Order> & {
  as_of?: string;
  suppliers?: Supplier[];
  summary?: {
    total: number;
    overdue: number;
    expected: number;
    unknown: number;
  };
};
export function ProcurementRisks() {
  const state = useFatFilters();
  const [refresh, setRefresh] = useState(0);
  const [selection, setSelection] = useState<{
    id: number;
    context: string;
  } | null>(null);
  const context = state.params.toString();
  const response = useProcessData<RiskPage>(
    base + "/risks",
    {
      ...state.query,
      risk: state.params.get("status"),
      supplier: state.params.get("supplier"),
      material: state.params.get("material"),
      needed_on: state.params.get("needed_on"),
      project_code: state.params.get("project_code"),
      record_id: state.params.get("record_id"),
    },
    refresh,
  );
  const data = response?.data;
  const selected =
    selection?.context === context
      ? data?.items.find((row) => row.id === selection.id)
      : undefined;
  return (
    <div className="purchase-workbench risk-workbench">
      <header className="purchase-hero">
        <div>
          <span className="purchase-eyebrow">DELIVERY ACTION CENTER</span>
          <h2>오늘 확인할 납기, 먼저 보세요.</h2>
          <p>
            필요일과 공급사 약속일, 실제 입고를 비교해 확인이 필요한 발주를
            찾습니다.
          </p>
          <small>
            서울 기준일 {data?.as_of || "조회 중"} · 등록된 날짜와 수량에 따른
            판정
          </small>
        </div>
        <button
          className="risk-refresh"
          disabled={!response}
          onClick={() => setRefresh((n) => n + 1)}
        >
          <RefreshCw size={16} />
          처리 결과 새로고침
        </button>
      </header>
      <div className="risk-sample-access">
        {state.query.include_synthetic &&
        state.params.get("project_code") === "SAMPLE-PROCUREMENT-100" ? (
          <>
            <div>
              <strong>샘플 데이터 조회 중</strong>
              <span>
                발주 100건으로 납기 초과·지연 예상·약속일 미확인·입고 완료를
                확인할 수 있습니다.
              </span>
            </div>
            <Link className="secondary" to="/procurement/risks">
              실제 데이터로 돌아가기
            </Link>
          </>
        ) : (
          <>
            <div>
              <strong>샘플로 납기 분석을 확인해 보세요</strong>
              <span>
                기존 실데이터와 구분된 발주·입고 사례 100건을 제공합니다.
              </span>
            </div>
            <Link
              className="secondary"
              to="/procurement/risks?project_code=SAMPLE-PROCUREMENT-100&include_synthetic=true"
            >
              샘플 데이터 100건 보기
            </Link>
          </>
        )}
      </div>
      <nav className="risk-summary" aria-label="납기 위험 바로가기">
        {[
          ["", "전체 발주", data?.summary?.total],
          ["납기 초과", "납기 초과", data?.summary?.overdue],
          ["지연 예상", "지연 예상", data?.summary?.expected],
          ["납기 미확인", "약속일 미확인", data?.summary?.unknown],
        ].map(([value, label, count]) => (
          <button
            key={String(value)}
            aria-pressed={(state.params.get("status") || "") === value}
            onClick={() => state.set("status", String(value))}
          >
            <span>{label}</span>
            <strong>
              {count == null ? "—" : count}
              <small> 건</small>
            </strong>
            <ArrowRight size={17} />
          </button>
        ))}
      </nav>
      <p className="production-muted risk-scope">
        요약은 현재 프로젝트·기간·검색 조건 전체 기준입니다. 납기 판정을
        선택해도 요약 건수는 유지됩니다.
      </p>
      <section className="material-search">
        <div className="purchase-section-heading">
          <h2>확인할 범위</h2>
          <p>
            기간은 자재 필요일 기준입니다. 공급사나 프로젝트로 범위를 좁혀
            확인하세요.
          </p>
        </div>
        <Filters state={state} domain="procurement" showSyntheticToggle={false}>
          <Search
            state={state}
            name="project_code"
            label="프로젝트 코드 검색"
          />
          <Search state={state} name="supplier" label="공급사 검색" />
          <Search state={state} name="material" label="자재 검색" />
          <Field
            label="필요일"
            type="date"
            value={state.params.get("needed_on") || ""}
            onChange={(e) => state.set("needed_on", e.target.value)}
          />
          <SelectFilter
            state={state}
            name="status"
            label="납기 판정"
            options={[
              "납기 초과",
              "지연 예상",
              "납기 미확인",
              "일정 내",
              "지연 입고",
              "입고 완료",
            ].map((label) => [label, label])}
          />
        </Filters>
        {state.params.has("record_id") && (
          <button
            className="secondary"
            onClick={() => state.set("record_id", "")}
          >
            발주 범위 해제
          </button>
        )}
      </section>
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRefresh((n) => n + 1)}>
          납기 분석 다시 불러오기
        </button>
      )}
      {data && (
        <>
          <section className="risk-action-list">
            <div className="material-results-heading">
              <h2>확인할 발주 · {data.total}건</h2>
              <span>
                납기 초과 → 지연 예상 → 약속일 미확인 순 · 같은 판정은 필요일
                빠른 순
              </span>
            </div>
            {!data.items.length ? (
              <div className="purchase-empty">
                <AlertTriangle size={28} />
                <h3>조건에 해당하는 발주가 없습니다.</h3>
                <p>
                  검색 조건을 확인하세요. 조회 결과가 없는 경우 전체 발주가
                  안전하다는 의미는 아닙니다.
                </p>
                <button className="secondary" onClick={state.reset}>
                  조회 조건 초기화
                </button>
              </div>
            ) : (
              <div className="risk-cards">
                {data.items.map((row) => (
                  <article className="risk-card" key={row.id}>
                    <header>
                      <span
                        className={`purchase-status ${["납기 초과", "지연 예상", "지연 입고"].includes(row.risk) ? "warning" : ""}`}
                      >
                        {row.risk}
                      </span>
                      <span>
                        {row.reference} · {projectName(row)}
                      </span>
                    </header>
                    <div className="risk-card-body">
                      <div>
                        <h3>{row.material || "자재 미수집"}</h3>
                        <p>{row.supplier || "공급사 미수집"}</p>
                        <p className="risk-reason">{riskReason(row)}</p>
                        <small>{riskNext(row)}</small>
                      </div>
                      <dl className="purchase-dates">
                        <dt>필요일</dt>
                        <dd>{row.needed_on || "미수집"}</dd>
                        <dt>공급사 약속일</dt>
                        <dd>{row.promised_on || "약속일 미수집"}</dd>
                        <dt>미입고 잔량</dt>
                        <dd>
                          {row.remaining ?? "—"} {row.unit}
                        </dd>
                        {row.delay_days != null && row.delay_days > 0 && (
                          <>
                            <dt>지연일수</dt>
                            <dd className="purchase-late">
                              {row.delay_days}일
                            </dd>
                          </>
                        )}
                      </dl>
                    </div>
                    {row.synthetic_receipts > 0 && (
                      <p className="risk-synthetic">
                        가상 입고 {row.synthetic_receipts}건 반영
                      </p>
                    )}
                    <footer className="purchase-row-actions">
                      <Link
                        to={evidence(
                          base + "/orders",
                          row,
                          { record_id: String(row.id) },
                          state.query.include_synthetic,
                        )}
                      >
                        발주 상세
                      </Link>
                      <button
                        className="primary"
                        aria-label={`${row.reference} 원인·조치 보기`}
                        onClick={() => setSelection({ id: row.id, context })}
                      >
                        원인·조치 보기 <ArrowRight size={16} />
                      </button>
                    </footer>
                  </article>
                ))}
              </div>
            )}
            <Pager page={data} state={state} />
          </section>
          <section className="risk-suppliers">
            <h2>공급사 납기 실적</h2>
            <p>
              현재 목록의 조회 조건·납기 판정에 해당하는 전체 발주 기준입니다.
              준수율은 완료 발주 중 필요일 이내 입고 건수로 계산합니다.
            </p>
            <Grid
              rows={data.suppliers || []}
              empty="비교할 공급사 실적이 없습니다."
              columns={[
                [
                  "공급사",
                  (r) => (
                    <button
                      className="subtle"
                      onClick={() => state.set("supplier", r.supplier)}
                    >
                      {r.supplier}
                    </button>
                  ),
                ],
                [
                  "납기 준수율",
                  (r) =>
                    r.completed > 0 ? (
                      <>
                        <strong>
                          {Math.round(
                            ((r.completed - r.late_completed) / r.completed) *
                              100,
                          )}
                          %
                        </strong>
                        <small>
                          {" "}
                          · 정시 {r.completed - r.late_completed} / 완료{" "}
                          {r.completed}건
                        </small>
                      </>
                    ) : (
                      "완료 실적 없음"
                    ),
                ],
                [
                  "발주 건수",
                  (r) => (
                    <>
                      {r.orders}
                      {state.query.include_synthetic && (
                        <small>
                          가상 발주 {r.synthetic_orders}건 · 가상 입고 반영 발주{" "}
                          {r.orders_with_synthetic_receipts}건
                        </small>
                      )}
                    </>
                  ),
                ],
                ["현재 납기 초과", (r) => r.overdue],
                ["약속일 미수집", (r) => r.missing_promises],
              ]}
            />
            <small>
              약속일 미수집 건수에는 완료된 발주도 포함될 수 있습니다. 표본이
              적은 공급사는 비율과 건수를 함께 확인하세요.
            </small>
          </section>
          <details className="risk-rules">
            <summary>납기 판정 기준 확인</summary>
            <p>
              미입고 잔량이 있고 필요일이 지났으면 납기 초과입니다. 아직 필요일
              전이면 약속일 누락은 납기 미확인, 약속일이 필요일보다 늦으면 지연
              예상입니다. 전량 입고한 건은 최종 입고일과 필요일로 판정하며,
              취소된 발주는 제외합니다.
            </p>
          </details>
        </>
      )}
      {selected && (
        <RiskDetail
          row={selected}
          synthetic={state.query.include_synthetic}
          close={() => setSelection(null)}
        />
      )}
    </div>
  );
}
