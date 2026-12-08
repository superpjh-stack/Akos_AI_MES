export function seoulTime(value: string | null | undefined) {
  if (!value) return "미확인";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export const modelStage = (stage: string | undefined) =>
  ({
    real: "실데이터 학습",
    mixed: "실제·가상 혼합 학습",
    synthetic: "가상 데이터 학습",
  })[stage || ""] || "미확인";
export const percent = (value: number | null | undefined) =>
  value == null ? "미확인" : `${(value * 100).toFixed(1)}%`;
export const measured = (value: number | null | undefined, unit: string) =>
  value == null
    ? "미확인"
    : `${value.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}${unit}`;

export function bomCount(rows: number | null | undefined, state?: string) {
  if (state === "unavailable") return "확정 시점 자료 미보관";
  if (state === "project") return `현재 프로젝트 · ${measured(rows, "행")}`;
  return measured(rows, "행");
}
