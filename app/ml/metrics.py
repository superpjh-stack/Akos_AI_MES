"""성능 지표. 식과 목표는 docs/설계/02-모델.md 8절 (사업계획서 2.6절의 엄격한 쪽 기준)."""

import numpy as np
from scipy.stats import spearmanr

TARGETS = {
    "cost_mape": ("원가 MAPE (%)", "<=", 10.0),
    "cost_accuracy": ("원가 예측 정확도 (%)", ">=", 90.0),
    "days_hit_rate": ("납기 ±5일 적중률 (%)", ">=", 85.0),
    "days_mae": ("납기 MAE (일)", "<=", 5.0),
    "explain_cost_match": ("설명가능성 일치율·원가 (%)", ">=", 80.0),
    "explain_days_match": ("설명가능성 일치율·소요일수 (%)", ">=", 80.0),
}
DAYS_TOLERANCE = 5


def cost_metrics(actual, pred) -> dict:
    actual, pred = np.asarray(actual, float), np.asarray(pred, float)
    mape = float(np.mean(np.abs(actual - pred) / actual) * 100)
    return {"cost_mape": mape, "cost_mae": float(np.mean(np.abs(actual - pred))), "cost_accuracy": 100 - mape}


def days_metrics(actual, pred) -> dict:
    diff = np.asarray(actual, float) - np.asarray(pred, float)
    return {
        "days_hit_rate": float(np.mean(np.abs(diff) <= DAYS_TOLERANCE) * 100),
        "days_mae": float(np.mean(np.abs(diff))),
        "days_rmse": float(np.sqrt(np.mean(diff**2))),
    }


def explainability(ai_ranking: list[str], expert: list[str]) -> dict:
    """AI 중요도 순위(큰 것부터)와 전문가가 고른 변수(순위 순)의 일치율과 순위 상관."""
    if not expert:
        return {"match": None, "rho": None, "n": 0}
    top = ai_ranking[: len(expert)]
    match = len(set(top) & set(expert)) / len(expert) * 100
    position = {f: i for i, f in enumerate(ai_ranking)}
    ai_rank = [position.get(f, len(ai_ranking)) for f in expert]
    rho = spearmanr(ai_rank, range(len(expert))).statistic if len(expert) >= 3 and len(set(ai_rank)) > 1 else None
    return {"match": float(match), "rho": None if rho is None or np.isnan(rho) else float(rho), "n": len(expert)}


def judge(metrics: dict, eval_data: str) -> dict:
    """지표별 판정. 가상 자료로 평가한 지표는 목표 달성 여부를 말하지 않는다."""
    out = {}
    for key, (label, op, goal) in TARGETS.items():
        value = metrics.get(key)
        if value is None:
            verdict = "계산 안 됨"
        elif eval_data != "real":
            verdict = {"mixed": "혼합 기준", "synthetic": "가상 기준"}.get(eval_data, "평가 자료 미확인")
        else:
            verdict = "달성" if (value <= goal if op == "<=" else value >= goal) else "미달"
        out[key] = {"label": label, "value": value, "goal": f"{'≤' if op == '<=' else '≥'} {goal:g}", "verdict": verdict}
    return out
