import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Page } from "../../workspace/types";
import {
  Field,
  Filters,
  Grid,
  Pager,
  Search,
  useFatFilters,
  useMutation,
} from "../fat/shared";
import { LoadState, useProcessData } from "../process/shared";
import { ProductionDialog } from "../dashboard/production-detail";
import { OrderWorkbench } from "./order-workbench";
import { OrderPriorities } from "./order-board";
import { OrderForm } from "./order-form";
import {
  base,
  evidence,
  projectName,
  SelectFilter,
  type EditOrder,
  type Order,
} from "./shared";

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
type OrderPage = Page<Order> & { suppliers?: Supplier[]; as_of?: string };
const riskLabels = [
  "입고 완료",
  "지연 입고",
  "납기 초과",
  "납기 미확인",
  "지연 예상",
  "일정 내",
  "발주 취소",
];
function Orders({ writable, risks }: { writable: boolean; risks: boolean }) {
  const state = useFatFilters(),
    mutation = useMutation();
  const [editing, setEditing] = useState<{
    editor: EditOrder;
    context: string;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  const context = state.params.toString();
  const open = (editor: EditOrder) => setEditing({ editor, context });
  const response = useProcessData<OrderPage>(
    base + (risks ? "/risks" : "/orders"),
    {
      ...state.query,
      supplier: state.params.get("supplier"),
      material: state.params.get("material"),
      status: state.params.get("order_status"),
      risk: state.params.get("status"),
      needed_on: state.params.get("needed_on"),
      project_code: state.params.get("project_code"),
      record_id: state.params.get("record_id"),
    },
    mutation.refresh + retry,
    true,
  );
  const data = response?.data;
  const columns: [string, (r: Order) => ReactNode][] = [
    [
      "발주 / 프로젝트",
      (r) => (
        <>
          <strong>{r.reference}</strong>
          <br />
          {projectName(r)}
          <br />
          발주일 {r.ordered_on}
        </>
      ),
    ],
    [
      "자재 / 공급사",
      (r) => (
        <>
          {r.material}
          <br />
          {r.supplier}
        </>
      ),
    ],
    [
      "발주 / 입고 / 잔량",
      (r) => (
        <>
          {r.quantity} / {r.received} / {r.remaining} {r.unit}
          {r.synthetic_receipts > 0 && (
            <small> · 가상 입고 {r.synthetic_receipts}건 반영</small>
          )}
        </>
      ),
    ],
    [
      "필요일 / 약속일",
      (r) => (
        <>
          {r.needed_on}
          <br />
          {r.promised_on ?? "약속일 미수집"}
          {r.last_received_on && (
            <>
              <br />
              최종 입고 {r.last_received_on}
            </>
          )}
        </>
      ),
    ],
    [
      "날짜 판정",
      (r) => (
        <>
          {r.risk}
          {r.delay_days != null && r.delay_days > 0 && (
            <small> · {r.delay_days}일 지연</small>
          )}
        </>
      ),
    ],
    [
      "근거",
      (r) =>
        risks ? (
          <Link
            to={evidence(
              base + "/orders",
              r,
              { record_id: String(r.id) },
              state.query.include_synthetic,
            )}
          >
            발주 상세
          </Link>
        ) : (
          <Link
            to={evidence(
              base + "/materials",
              r,
              { record_id: String(r.id) },
              state.query.include_synthetic,
            )}
          >
            입고·사용 이력
          </Link>
        ),
    ],
  ];
  if (writable)
    columns.push([
      "작업",
      (r) => {
        if (r.status !== "active") return null;
        if (Number(r.remaining) === 0) return "전량 입고 · 납기 실적 보존";
        return (
          <div className="row-actions">
            <button onClick={() => open({ action: "edit", row: r })}>
              발주 수정
            </button>
            <button onClick={() => open({ action: "receipt", row: r })}>
              부분입고
            </button>
            <button onClick={() => open({ action: "cancel", row: r })}>
              잔량 취소
            </button>
          </div>
        );
      },
    ]);
  return (
    <div className={risks ? undefined : "purchase-workbench"}>
      {!risks && (
        <OrderPriorities
          total={data?.total}
          selected={state.params.get("status") || ""}
          select={(value) => state.set("status", value)}
          actions={
            writable && (
              <>
                <button
                  className="primary"
                  disabled={!state.query.project_id}
                  onClick={() =>
                    state.query.project_id &&
                    open({ action: "new", project: state.query.project_id })
                  }
                >
                  발주 등록
                </button>
                {!state.query.project_id && (
                  <small>등록할 프로젝트를 선택하세요.</small>
                )}
              </>
            )
          }
        />
      )}
      {!risks && (
        <div className="purchase-section-heading">
          <div>
            <h2>발주 찾기</h2>
            <p>
              기간은 필요일 기준입니다. 새 발주를 등록하려면 프로젝트를 먼저
              선택하세요.
            </p>
          </div>
        </div>
      )}
      <Filters state={state} domain="procurement" showSyntheticToggle={risks}>
        <Field
          label="필요일"
          type="date"
          value={state.params.get("needed_on") ?? ""}
          onChange={(e) => state.set("needed_on", e.target.value)}
        />
        <Search state={state} name="project_code" label="프로젝트 코드 검색" />
        <Search state={state} name="supplier" label="공급사 검색" />
        <Search state={state} name="material" label="자재 검색" />
        <SelectFilter
          state={state}
          name="status"
          label="납기 판정"
          options={riskLabels
            .filter((x) => !risks || x !== "발주 취소")
            .map((x) => [x, x])}
        />
        {!risks && (
          <SelectFilter
            state={state}
            name="order_status"
            label="발주 상태"
            options={[
              ["active", "유효"],
              ["cancelled", "취소"],
            ]}
          />
        )}
      </Filters>
      <p>
        {risks
          ? "필요일 기준 조회 · 서울 기준일 " + (data?.as_of ?? "조회 중")
          : "조회 기간은 필요일 기준입니다."}
      </p>
      {risks && (
        <p>
          미입고 잔량이 있고 필요일이 지나면 납기 초과, 약속일이 필요일보다
          늦으면 지연 예상으로 판정합니다. 완료 건은 최종 입고일로 판정합니다.
        </p>
      )}
      {writable && risks && (
        <>
          <button
            className="primary"
            disabled={!state.query.project_id}
            onClick={() =>
              state.query.project_id &&
              open({ action: "new", project: state.query.project_id })
            }
          >
            발주 등록
          </button>
          {!state.query.project_id && (
            <small> 등록할 프로젝트를 선택하세요.</small>
          )}
        </>
      )}
      {editing?.context === context && (
        <ProductionDialog
          title={
            {
              new: "새 발주 등록",
              edit: "발주 정보 수정",
              receipt: "입고 등록",
              cancel: "잔량 취소 확인",
            }[editing.editor.action]
          }
          close={() => setEditing(null)}
          editing={mutation.pending}
        >
          <OrderForm
            key={JSON.stringify(editing.editor)}
            editor={editing.editor}
            mutation={mutation}
            close={() => setEditing(null)}
          />
          {mutation.feedback}
        </ProductionDialog>
      )}
      {editing?.context !== context && mutation.feedback}
      <LoadState response={response} />
      {response?.error && (
        <button className="secondary" onClick={() => setRetry((n) => n + 1)}>
          발주 다시 불러오기
        </button>
      )}
      {data && (
        <>
          {risks && (
            <section className="panel">
              <h2>공급사 납기 실적</h2>
              <Grid
                rows={data.suppliers ?? []}
                empty="비교할 공급사 실적이 없습니다."
                columns={[
                  [
                    "공급사",
                    (r) => (
                      <button onClick={() => state.set("supplier", r.supplier)}>
                        {r.supplier}
                      </button>
                    ),
                  ],
                  [
                    "발주 건수",
                    (r) => (
                      <>
                        {r.orders}
                        {state.query.include_synthetic && (
                          <>
                            <br />
                            <small>
                              가상 발주 {r.synthetic_orders}건 · 가상 입고 반영
                              발주 {r.orders_with_synthetic_receipts}건
                            </small>
                          </>
                        )}
                      </>
                    ),
                  ],
                  ["입고 완료 건수", (r) => r.completed],
                  ["완료 중 지연", (r) => r.late_completed],
                  ["현재 납기 초과", (r) => r.overdue],
                  ["약속일 미수집", (r) => r.missing_promises],
                ]}
              />
            </section>
          )}
          <section className="panel">
            <h2>{risks ? "납기 판정 근거" : "발주 목록"}</h2>
            {risks ? (
              <Grid
                rows={data.items}
                columns={columns}
                empty="조건에 해당하는 발주가 없습니다."
              />
            ) : (
              <OrderWorkbench
                context={context}
                rows={data.items}
                writable={writable}
                synthetic={state.query.include_synthetic}
                open={open}
                reset={state.reset}
              />
            )}
            <Pager page={data} state={state} />
          </section>
        </>
      )}
    </div>
  );
}
export function ProcurementOrders({ writable }: { writable: boolean }) {
  return <Orders writable={writable} risks={false} />;
}
export function ProcurementRisks() {
  return <Orders writable={false} risks />;
}
