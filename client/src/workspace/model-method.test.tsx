// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import userEvent from "@testing-library/user-event";
import { ModelMethod } from "../pages/estimating/model-method";
afterEach(cleanup);

test("shows algorithms and weights for the supplied model with honest training counts", async () => {
  render(<ModelMethod title="이 결과에 사용된 모델" model={{ version: 2, data_stage: "synthetic", n_real: 0, n_synthetic: 300, weights: { cost: { xgboost: .5, random_forest: .3, lightgbm: .2 }, days: { xgboost: .2, random_forest: .3, lightgbm: .5 } } }} />);
  expect(screen.getByText(/XGBoost \+ Random Forest \+ LightGBM · 가중 앙상블/)).toBeTruthy();
  await userEvent.click(screen.getByText(/이 결과에 사용된 모델 · 모델 v2/));
  expect(screen.getByRole("table", { name: "이 결과에 사용된 모델 · 알고리즘별 가중치" })).toBeTruthy();
  expect(screen.getAllByText("50.0%")).toHaveLength(2);
  expect(screen.getByText(/실제 프로젝트 학습 데이터가 없는/)).toBeTruthy();
  expect(screen.getByText(/SHAP은 별도 예측 알고리즘이 아닌 설명 기법/)).toBeTruthy();
});

test("does not invent algorithms for a historical model missing weights", () => {
  render(<ModelMethod title="이전 모델" model={{ version: 1 }} />);
  expect(screen.getByText("알고리즘 정보 미등록")).toBeTruthy();
  expect(screen.queryByText(/XGBoost/)).toBeNull();
  expect(screen.queryByText(/가중 앙상블/)).toBeNull();
});
