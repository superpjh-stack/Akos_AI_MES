"""견적 계산. 아코스 견적서 양식의 계산 규칙을 그대로 옮긴 것이다 (기획서 2절).

    품목 합계 ⑥ = 재료 + 인건비 + 포장·운송 + 장비사용료
    품목 단가  = ⑥ + 기업이윤 + 공과잡비 (+ 안전관리비, 적용할 때만)
    견적금액   = Σ(품목 단가 × 대수) − NEGO

금액은 모두 원 단위 정수이고, 반올림은 사사오입이다.
"""

from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal

from app.config import DEFAULTS

CATEGORIES = ("material", "labor", "transport", "equipment")


def round_won(value) -> int:
    return int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _times(amount, rate) -> int:
    return round_won(Decimal(str(amount)) * Decimal(str(rate)))


@dataclass
class Line:
    category: str
    name: str
    quantity: float
    unit_price: int
    spec: str = ""
    unit: str = ""
    labor_kind: str | None = None
    excluded: bool = False  # "견적제외"

    @property
    def amount(self) -> int:
        if self.excluded:
            return 0
        return _times(self.quantity or 0, self.unit_price or 0)


@dataclass
class Item:
    name: str
    quantity: int
    lines: list[Line] = field(default_factory=list)


@dataclass(frozen=True)
class QuoteParams:
    profit_rate: float = DEFAULTS.profit_rate
    overhead_rate: float = DEFAULTS.overhead_rate
    safety_rate: float = DEFAULTS.safety_rate
    safety_applied: bool = DEFAULTS.safety_applied
    nego_amount: int = 0


@dataclass
class ItemResult:
    name: str
    quantity: int
    subtotals: dict[str, int]
    subtotal: int  # ⑥ 합계 (이윤·공과잡비 전)
    profit: int
    overhead: int
    safety: int
    unit_price: int
    amount: int  # 단가 × 대수


@dataclass
class QuoteResult:
    items: list[ItemResult]
    items_total: int
    nego_amount: int
    total_amount: int  # 견적금액
    formula_cost: int  # 양식 산출 원가 = Σ(⑥ × 대수)


def calc_item(item: Item, params: QuoteParams) -> ItemResult:
    subtotals = dict.fromkeys(CATEGORIES, 0)
    for line in item.lines:
        if line.category not in subtotals:
            raise ValueError(f"알 수 없는 구분입니다: {line.category!r} ({line.name})")
        subtotals[line.category] += line.amount
    subtotal = sum(subtotals.values())
    profit = _times(subtotal, params.profit_rate)
    overhead = _times(subtotal, params.overhead_rate)
    safety = _times(subtotal, params.safety_rate) if params.safety_applied else 0
    unit_price = subtotal + profit + overhead + safety
    quantity = int(item.quantity or 0)
    return ItemResult(
        item.name, quantity, subtotals, subtotal, profit, overhead, safety, unit_price, unit_price * quantity
    )


def calc_quote(items: list[Item], params: QuoteParams) -> QuoteResult:
    results = [calc_item(item, params) for item in items]
    items_total = sum(r.amount for r in results)
    nego = int(params.nego_amount or 0)
    return QuoteResult(
        items=results,
        items_total=items_total,
        nego_amount=nego,
        total_amount=items_total - nego,
        formula_cost=sum(r.subtotal * r.quantity for r in results),
    )
