import { useState } from "react";
import { Link } from "react-router-dom";
import { ProductionDialog } from "../dashboard/production-detail";
import { base, evidence, type Order } from "./shared";

export function riskReason(row: Order) {
  if (row.risk === "납기 초과")
    return `필요일 ${row.needed_on}이 지났고 ${row.remaining ?? "미확인"} ${row.unit || ""}가 미입고입니다.`;
  if (row.risk === "지연 예상")
    return `공급사 약속일 ${row.promised_on}이 필요일 ${row.needed_on}보다 늦습니다.`;
  if (row.risk === "납기 미확인")
    return `미입고 잔량이 있으나 공급사 약속일이 등록되지 않았습니다.`;
  if (row.risk === "지연 입고")
    return `입고는 완료됐지만 최종 입고일이 필요일보다 늦었습니다.`;
  if (row.risk === "입고 완료") return "필요일 이내에 전량 입고했습니다.";
  return "현재 약속일은 필요일 이내입니다. 실제 입고까지 확인하세요.";
}
export function riskNext(row: Order) {
  if (row.risk === "납기 초과")
    return "공급사에 잔량의 입고 가능일과 부분 납품 여부를 확인하세요.";
  if (row.risk === "지연 예상")
    return "납기 단축 가능 여부를 확인하고, 어려우면 대체품을 검토하세요.";
  if (row.risk === "납기 미확인")
    return "공급사로부터 납기 답변을 받아 발주 약속일을 등록하세요.";
  if (["지연 입고", "입고 완료"].includes(row.risk))
    return "입고 이력을 확인하고 다음 발주 시 공급사 실적을 참고하세요.";
  return "약속일에 입고 여부를 확인하고 변경된 일정은 발주에 반영하세요.";
}
export function RiskDetail({
  row,
  synthetic,
  close,
}: {
  row: Order;
  synthetic: boolean;
  close: () => void;
}) {
  const [notice, setNotice] = useState("");
  const [manual, setManual] = useState(false);
  const done = ["입고 완료", "지연 입고"].includes(row.risk);
  const message = `${row.supplier || "공급사"} 담당자님, ${row.reference} (${row.material || "자재"}) 납기 확인 요청드립니다.\n필요일: ${row.needed_on || "미확인"}\n현재 약속일: ${row.promised_on || "미확인"}\n미입고 잔량: ${row.remaining ?? "미확인"} ${row.unit || ""}\n잔량 입고 가능일과 부분 납품 가능 여부를 회신 부탁드립니다.`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setNotice(
        "확인 문구를 복사했습니다. 공급사에 전달하기 전 내용을 확인하세요.",
      );
    } catch {
      setManual(true);
      setNotice(
        "자동 복사가 지원되지 않습니다. 아래 문구를 선택해 복사하세요.",
      );
    }
  }
  return (
    <ProductionDialog title={`${row.reference} · 납기 확인`} close={close}>
      <div className="risk-detail-heading">
        <span className="purchase-status warning">{row.risk}</span>
        <h3>{row.material}</h3>
        <p>{row.supplier}</p>
      </div>
      <p className="risk-reason">{riskReason(row)}</p>
      <div className="risk-date-grid">
        {[
          ["필요일", row.needed_on],
          ["공급사 약속일", row.promised_on],
          ["최종 입고일", row.last_received_on],
        ].map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value || "미수집"}</strong>
          </div>
        ))}
      </div>
      <p>
        발주 {row.quantity ?? "—"} / 입고 {row.received ?? "—"} / 잔량{" "}
        {row.remaining ?? "—"} {row.unit}
      </p>
      <section className="risk-next">
        <h3>다음에 할 일</h3>
        <p>{riskNext(row)}</p>
        <div className="actions">
          <Link
            to={evidence(
              base + "/orders",
              row,
              { record_id: String(row.id) },
              synthetic,
            )}
          >
            발주 수정·입고 등록
          </Link>
          <Link
            to={evidence(
              base + "/materials",
              row,
              { record_id: String(row.id) },
              synthetic,
            )}
          >
            입고·사용 이력
          </Link>
          {!done && (
            <Link to={evidence(base + "/substitutes", row, {}, synthetic)}>
              프로젝트 대체품 검토
            </Link>
          )}
        </div>
        <small>
          후속 작업을 마친 뒤 이 화면의 ‘처리 결과 새로고침’으로 판정을
          확인하세요.
        </small>
      </section>
      {!done && (
        <section className="risk-contact">
          <h3>공급사 확인 문구</h3>
          <p className="production-muted">
            발주 정보로 작성한 초안입니다. 연락처로 자동 전송하지 않습니다.
          </p>
          <textarea
            aria-label="공급사 확인 문구"
            readOnly
            value={message}
            rows={6}
            onFocus={manual ? (e) => e.target.select() : undefined}
          />
          <button className="primary" onClick={copy}>
            확인 문구 복사
          </button>
          {notice && <p role="status">{notice}</p>}
        </section>
      )}
    </ProductionDialog>
  );
}
