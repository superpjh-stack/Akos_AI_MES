"""수익성과 리스크 등급. 기준은 docs/설계/02-모델.md 11절.

등급은 담당자의 판단을 돕는 표시다. 확정을 막지 않는다.
"""

from app.config import DEFAULTS

OK, CAUTION, DANGER, UNKNOWN = "정상", "주의", "위험", "판단 불가"
_ORDER = {UNKNOWN: -1, OK: 0, CAUTION: 1, DANGER: 2}


def assess(quote_amount: int, cost_pred: float, cost_high: float, formula_cost: float, days_pred: float,
           days_low: float, requested_days: int | None, target_margin: float = DEFAULTS.target_margin,
           gap_threshold: float = DEFAULTS.gap_threshold) -> dict:
    reasons = {}

    if quote_amount and quote_amount > 0:
        margin = (quote_amount - cost_pred) / quote_amount
        conservative = (quote_amount - cost_high) / quote_amount
        if margin < 0:
            profit, reasons["profit"] = DANGER, f"예상 마진이 {margin:.1%}로 적자입니다."
        elif margin < target_margin:
            profit, reasons["profit"] = CAUTION, f"예상 마진 {margin:.1%}가 목표 {target_margin:.0%}보다 낮습니다."
        elif conservative < 0:
            # 범위 상한은 과거 10건 중 1건꼴로 넘는 값이다. 적자 가능성이 있다는 뜻이지 적자가 예상된다는 뜻은 아니다.
            profit = CAUTION
            reasons["profit"] = f"예상 마진은 {margin:.1%}이지만 원가가 예측 범위 상한까지 오르면 {conservative:.1%}로 적자입니다."
        else:
            profit, reasons["profit"] = OK, f"예상 마진 {margin:.1%}가 목표 {target_margin:.0%} 이상입니다."
    else:
        margin = conservative = None
        profit, reasons["profit"] = UNKNOWN, "견적금액이 없어 마진을 계산할 수 없습니다."

    if requested_days is None:
        over = conservative_over = None
        delivery, reasons["delivery"] = UNKNOWN, "요청 납기가 없어 납기 위험을 판단할 수 없습니다."
    else:
        over = round(days_pred - requested_days)
        conservative_over = round(days_low - requested_days)
        if conservative_over > 0:
            delivery = DANGER
            reasons["delivery"] = f"예측이 요청 납기보다 {over}일 길고, 예측 범위 하한도 {conservative_over}일 넘습니다."
        elif over > 0:
            delivery, reasons["delivery"] = CAUTION, f"예측이 요청 납기보다 {over}일 깁니다."
        else:
            delivery, reasons["delivery"] = OK, "예측 소요일수가 요청 납기 안에 들어옵니다."

    if formula_cost and formula_cost > 0:
        gap_rate = (cost_pred - formula_cost) / formula_cost
        if abs(gap_rate) > gap_threshold:
            direction = "높습니다" if gap_rate > 0 else "낮습니다"
            gap = CAUTION
            reasons["gap"] = f"AI 예측 원가가 양식 산출 원가보다 {abs(gap_rate):.1%} {direction}. 내역을 다시 확인하세요."
        else:
            gap, reasons["gap"] = OK, f"AI 예측과 양식 산출의 차이가 {gap_threshold:.0%} 이내입니다."
    else:
        gap_rate = None
        gap, reasons["gap"] = UNKNOWN, "견적 내역이 없어 비교할 수 없습니다."

    return {
        "overall": max((profit, delivery, gap), key=_ORDER.get), "profit": profit, "delivery": delivery, "gap": gap,
        "margin": margin, "margin_conservative": conservative, "target_margin": target_margin,
        "delivery_over_days": over, "delivery_over_days_conservative": conservative_over,
        "gap_rate": gap_rate, "gap_threshold": gap_threshold, "reasons": reasons,
    }
