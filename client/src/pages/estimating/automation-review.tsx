import { useState } from "react";
import { can, downloadQuote, money, request, type Row } from "../../api";
import { ErrorBox, Modal, Panel } from "../../components/common";
import { measured, modelStage, seoulTime } from "./format";

export function QuoteReview({
  draft,
  user,
  dirty,
  working,
  calculated,
  failure,
  onSave,
  onUpdate,
  action,
}: {
  draft: Row;
  user: Row;
  dirty: boolean;
  working: boolean;
  calculated: boolean;
  failure: string;
  onSave: () => void;
  onUpdate: (quote: Row) => void;
  action: (run: () => Promise<void>, success?: string) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const edit = draft.status !== "confirmed" && can(user, "quotes");
  const hasLines = draft.items.some((item: Row) => item.lines.length);
  return (
    <>
      <Panel title="저장 · 확정 · 출력">
        <div className="padded">
          {draft.status === "confirmed" ? (
            <p>
              확정 {seoulTime(draft.confirmed_at)} · {draft.confirmed_by}
            </p>
          ) : (
            <p>견적서를 출력하려면 초안을 저장하고 담당자 확정을 완료하세요.</p>
          )}
          {draft.prediction && (
            <>
              <p>
                저장된 예측 v{draft.prediction.model.version} ·{" "}
                {modelStage(draft.prediction.model.data_stage)} · 원가{" "}
                {money(draft.prediction.cost.pred)} · 납기{" "}
                {measured(draft.prediction.days.pred, "일")}
              </p>
              <p>
                {draft.prediction_stale || dirty
                  ? "견적 변경 이후 새 예측이 필요합니다."
                  : `양식 원가와 예측 원가 차이 ${money(draft.prediction.cost.pred - draft.totals.formula_cost)}`}
              </p>
            </>
          )}
          <div className="actions">
            {edit && (
              <button
                type="button"
                className="primary"
                disabled={working || !calculated || (!dirty && !!draft.id)}
                onClick={onSave}
              >
                저장
              </button>
            )}
            <button
              type="button"
              className="secondary"
              disabled={
                working ||
                dirty ||
                !draft.id ||
                !hasLines ||
                !can(user, "quotes")
              }
              onClick={() =>
                action(async () => {
                  const prediction = await request<Row>(
                    `/quotes/${draft.id}/predict`,
                    "POST",
                  );
                  onUpdate({
                    ...draft,
                    prediction,
                    prediction_stale: false,
                  });
                }, "AI 예측을 완료했습니다.")
              }
            >
              AI 예측 실행
            </button>
            {edit && can(user, "approve") && (
              <button
                type="button"
                className="secondary"
                disabled={working || dirty || !draft.id || !hasLines}
                onClick={() => setConfirming(true)}
              >
                견적 확정
              </button>
            )}
            <button
              type="button"
              className="secondary"
              disabled={working || dirty || draft.status !== "confirmed"}
              onClick={() =>
                action(
                  () => downloadQuote(String(draft.id)),
                  "견적서를 내려받았습니다.",
                )
              }
            >
              견적서 Excel
            </button>
          </div>
        </div>
      </Panel>
      {confirming && (
        <Modal title="견적 확정" onClose={() => setConfirming(false)}>
          <div className="padded">
            <p>
              {draft.project.name} · {money(draft.totals.total_amount)}
            </p>
            <button
              type="button"
              className="primary"
              disabled={working}
              onClick={() =>
                action(async () => {
                  onUpdate(
                    await request<Row>(`/quotes/${draft.id}/confirm`, "POST", {
                      confirmed_by: user.username,
                    }),
                  );
                  setConfirming(false);
                }, "견적을 확정했습니다.")
              }
            >
              이 금액으로 확정
            </button>
            <ErrorBox message={failure} />
          </div>
        </Modal>
      )}
    </>
  );
}
