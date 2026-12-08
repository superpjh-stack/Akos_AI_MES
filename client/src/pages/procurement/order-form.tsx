import { useState, type FormEvent } from "react";
import { day, request } from "../../api";
import { workspaceRequest } from "../../workspace/api";
import { Field, type Mutation } from "../fat/shared";
import { base, type EditOrder } from "./shared";

export function OrderForm({
  editor,
  mutation,
  close,
}: {
  editor: EditOrder;
  mutation: Mutation;
  close: () => void;
}) {
  const action = editor.action,
    row = "row" in editor ? editor.row : null;
  const titles = {
    new: "발주 등록",
    edit: "수정 저장",
    receipt: "입고 저장",
    cancel: "잔량 취소 확정",
  };
  const [receiptQuantity, setReceiptQuantity] = useState("");
  const qty = { type: "number", step: "0.001", min: "0.001", required: true };
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void mutation.save(async () => {
      if (editor.action === "new") {
        await request(
          "/platform/projects/" + editor.project + "/purchases",
          "POST",
          {
            ...data,
            promised_on: data.promised_on || null,
            recorded_by: "로그인 사용자",
          },
        );
      } else if (editor.action === "receipt") {
        await request(
          "/platform/purchases/" + editor.row.id + "/receipts",
          "POST",
          { ...data, recorded_by: "로그인 사용자" },
        );
      } else if (editor.action === "cancel") {
        await workspaceRequest(
          base + "/orders/" + editor.row.id + "/cancel",
          {},
          "POST",
          { version: editor.row.version },
        );
      } else {
        await workspaceRequest(base + "/orders/" + editor.row.id, {}, "PUT", {
          ...data,
          promised_on: data.promised_on || null,
          version: editor.row.version,
        });
      }
      close();
    });
  }
  return (
    <form className="panel purchase-form" onSubmit={submit}>
      <h2>
        {
          {
            new: "신규 발주",
            edit: "발주 변경",
            receipt: "LOT 입고",
            cancel: "발주 잔량 취소",
          }[action]
        }{" "}
        {row?.reference}
      </h2>
      {row && (
        <div className="purchase-form-context">
          <strong>
            {row.material} · {row.supplier}
          </strong>
          <p>
            발주 {row.quantity} {row.unit} · 기입고 {row.received} {row.unit}
          </p>
          <b>
            처리 가능한 잔량 {row.remaining} {row.unit}
          </b>
        </div>
      )}
      <p className="production-muted">
        {action === "receipt"
          ? "실제 입고한 수량과 LOT를 등록하세요. 여러 번 나누어 입고할 수 있습니다."
          : action === "new"
            ? "발주 정보와 자재 필요일을 입력하세요. 약속일은 공급사 답변을 받은 뒤 추가할 수 있습니다."
            : action === "edit"
              ? "변경된 수량과 공급사 납기 정보를 확인한 뒤 저장하세요."
              : "취소할 잔량을 확인하세요."}
      </p>
      <fieldset disabled={mutation.pending} className="purchase-fields">
        <div className="form-grid">
          {action === "new" && (
            <>
              <Field
                label="발주번호"
                name="reference"
                maxLength={200}
                required
              />
              <Field label="자재" name="material" maxLength={200} required />
              <Field
                label="단위"
                name="unit"
                defaultValue="EA"
                maxLength={200}
                required
              />
              <Field
                label="발주일"
                name="ordered_on"
                type="date"
                defaultValue={day()}
                required
              />
            </>
          )}
          {(action === "new" || action === "edit") && (
            <>
              <Field
                label="공급사"
                name="supplier"
                maxLength={200}
                defaultValue={row?.supplier}
                required
              />
              <Field
                label="발주량"
                name="quantity"
                {...qty}
                defaultValue={row?.quantity}
              />
              <Field
                label="필요일"
                name="needed_on"
                type="date"
                defaultValue={row?.needed_on}
                min={row?.ordered_on}
                required
              />
              <Field
                label="약속일"
                name="promised_on"
                type="date"
                defaultValue={row?.promised_on ?? ""}
                min={row?.ordered_on}
              />
            </>
          )}
          {action === "receipt" && (
            <>
              <Field
                label="입고번호"
                name="reference"
                maxLength={200}
                required
              />
              <Field label="입고 LOT" name="lot" maxLength={200} required />
              <Field
                label="입고량"
                name="quantity"
                {...qty}
                max={row?.remaining}
                value={receiptQuantity}
                onChange={(e) => setReceiptQuantity(e.target.value)}
              />
              <Field
                label="실제 입고일"
                name="received_on"
                type="date"
                min={row?.ordered_on}
                max={day()}
                defaultValue={day()}
                required
              />
            </>
          )}
        </div>
      </fieldset>
      {action === "receipt" &&
        row &&
        receiptQuantity !== "" &&
        Number(receiptQuantity) > 0 &&
        Number(receiptQuantity) <= Number(row.remaining) && (
          <p className="purchase-receipt-preview" role="status">
            이번 입고 후 잔량{" "}
            {(Math.round(Number(row.remaining) * 1000) -
              Math.round(Number(receiptQuantity) * 1000)) /
              1000}{" "}
            {row.unit}
          </p>
        )}
      {action === "cancel" && row && (
        <p>
          미입고 잔량 {row.remaining} {row.unit}의 발주를 취소합니다. 기입고{" "}
          {row.received} {row.unit}의 LOT와 사용 이력은 보존됩니다.
        </p>
      )}
      <button className="primary" disabled={mutation.pending}>
        {titles[action]}
      </button>
      <button
        type="button"
        className="secondary"
        disabled={mutation.pending}
        onClick={close}
      >
        닫기
      </button>
    </form>
  );
}
