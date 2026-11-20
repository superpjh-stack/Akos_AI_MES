import pytest

from app.core.risk import assess

BASE = dict(quote_amount=1000, cost_pred=850, cost_high=950, formula_cost=900, days_pred=190, days_low=180, requested_days=200)


def grade(**changes):
    return assess(**(BASE | changes))


def test_all_normal():
    r = grade()
    assert (r["profit"], r["delivery"], r["gap"], r["overall"]) == ("정상", "정상", "정상", "정상")
    assert r["margin"] == pytest.approx(0.15) and r["margin_conservative"] == pytest.approx(0.05)
    assert r["delivery_over_days"] == -10 and r["gap_rate"] == pytest.approx(-50 / 900) and r["target_margin"] == 0.10


@pytest.mark.parametrize("cost_pred, cost_high, expected", [
    (900, 950, "정상"),    # 마진 10% = 목표 (경계는 정상)
    (901, 950, "주의"),    # 마진이 목표 미만
    (850, 1000, "정상"),   # 범위 상한 기준 마진 0 (경계는 정상)
    (850, 1001, "주의"),   # 범위 상한 기준 마진이 0 미만 (적자 가능성)
    (1001, 1100, "위험"),  # 예상 마진이 0 미만
])
def test_profit_boundaries(cost_pred, cost_high, expected):
    assert grade(cost_pred=cost_pred, cost_high=cost_high)["profit"] == expected


@pytest.mark.parametrize("days_pred, days_low, expected", [
    (200, 190, "정상"),  # 초과 0일 (경계는 정상)
    (201, 200, "주의"),  # 예측이 요청을 넘지만 범위 하한은 요청 이내
    (215, 201, "위험"),  # 범위 하한도 요청을 넘음
])
def test_delivery_boundaries(days_pred, days_low, expected):
    assert grade(days_pred=days_pred, days_low=days_low)["delivery"] == expected


def test_delivery_unknown_without_requested_days():
    r = grade(requested_days=None)
    assert r["delivery"] == "판단 불가" and r["delivery_over_days"] is None and r["overall"] == "정상"


@pytest.mark.parametrize("cost_pred, expected", [(1035, "정상"), (1036, "주의"), (765, "정상"), (764, "주의")])
def test_gap_boundaries(cost_pred, expected):  # 양식 산출 900의 ±15%는 765~1035
    assert grade(cost_pred=cost_pred, cost_high=cost_pred)["gap"] == expected


def test_overall_is_the_worst_item():
    assert grade(days_pred=201, days_low=200)["overall"] == "주의"
    assert grade(cost_pred=1001, cost_high=1100, days_pred=201, days_low=200)["overall"] == "위험"


def test_thresholds_are_configurable():
    assert grade(target_margin=0.20)["profit"] == "주의"
    assert grade(cost_pred=950, cost_high=960, target_margin=0.0, gap_threshold=0.05)["gap"] == "주의"


def test_reasons_are_written_for_people():
    r = grade(cost_pred=901, cost_high=950, days_pred=215, days_low=201)
    assert "9.9%" in r["reasons"]["profit"] and "10%" in r["reasons"]["profit"]
    assert "15일" in r["reasons"]["delivery"]
    assert all(isinstance(v, str) and v for v in r["reasons"].values())


def test_zero_quote_amount_cannot_be_judged():
    r = grade(quote_amount=0)
    assert r["profit"] == "판단 불가" and r["margin"] is None
    assert assess(quote_amount=0, cost_pred=1, cost_high=1, formula_cost=0, days_pred=1, days_low=1, requested_days=None)["overall"] == "판단 불가"
