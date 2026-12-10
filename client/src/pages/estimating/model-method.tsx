import type { Row } from "../../api";
import { modelStage, percent } from "./format";

const names: Record<string, string> = {
  xgboost: "XGBoost",
  random_forest: "Random Forest",
  lightgbm: "LightGBM",
};
const knownKeys = Object.keys(names);
const weight = (value: unknown) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1
    ? percent(value)
    : "미확인";

export function ModelMethod({
  model,
  title,
}: {
  model?: Row | null;
  title: string;
}) {
  if (!model) return null;
  const weights = model.weights || {};
  const keys = Array.from(
    new Set([
      ...Object.keys(weights.cost || {}),
      ...Object.keys(weights.days || {}),
    ]),
  );
  const knownEnsemble = ["cost", "days"].every((target) => {
    const values = weights[target] || {};
    return (
      Object.keys(values).length === 3 &&
      knownKeys.every((key) => weight(values[key]) !== "미확인") &&
      Math.abs(knownKeys.reduce((sum, key) => sum + values[key], 0) - 1) < 0.001
    );
  });
  return (
    <details className="prediction-model-method">
      <summary>
        <span>
          {title} · 모델 v{model.version ?? "미확인"}
        </span>
        <strong>
          {keys.length
            ? keys.map((key) => names[key] || key).join(" + ")
            : "알고리즘 정보 미등록"}
          {knownEnsemble ? " · 가중 앙상블" : ""}
        </strong>
      </summary>
      {knownEnsemble && (
        <p>
          세 모델의 예측을 검증 오차에 따른 비중으로 결합합니다. 원가와 소요일은
          각각 별도로 학습하며, 검증 오차가 작은 모델에 더 큰 비중을 줍니다.
        </p>
      )}
      {keys.length > 0 && (
        <div className="table-wrap">
          <table>
            <caption>{title} · 알고리즘별 가중치</caption>
            <thead>
              <tr>
                <th scope="col">알고리즘</th>
                <th scope="col">원가 예측</th>
                <th scope="col">소요일 예측</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key}>
                  <th scope="row">{names[key] || key}</th>
                  <td>{weight(weights.cost?.[key])}</td>
                  <td>{weight(weights.days?.[key])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {knownEnsemble && (
        <ul>
          <li>
            원가: 로그로 변환한 원가를 예측·결합한 뒤 원 단위로 환산합니다.
          </li>
          <li>소요일: 일 단위 예측값을 가중 평균합니다.</li>
          <li>
            영향 요인: SHAP으로 입력 항목별 기여를 설명합니다. SHAP은 별도 예측
            알고리즘이 아닌 설명 기법입니다.
          </li>
        </ul>
      )}
      <p>
        <strong>학습 데이터</strong> · {modelStage(model.data_stage)} · 실제{" "}
        {model.n_real ?? "미확인"}건 / 샘플 {model.n_synthetic ?? "미확인"}건
      </p>
      {model.n_real === 0 && model.n_synthetic > 0 && (
        <p className="production-notice">
          실제 프로젝트 학습 데이터가 없는 샘플 학습 모델입니다. 현재 결과는
          실제 업무 성능을 검증한 값이 아닙니다.
        </p>
      )}
      {!keys.length && (
        <p>이 모델 버전에 알고리즘 가중치가 등록되어 있지 않습니다.</p>
      )}
    </details>
  );
}
