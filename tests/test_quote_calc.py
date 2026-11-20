import pytest

from app.core.quote_calc import Item, Line, QuoteParams, calc_item, calc_quote
from tests import nonghyup

P = QuoteParams()


@pytest.mark.parametrize(
    "idx, material, labor, transport, subtotal, profit, overhead, unit_price",
    [
        (0, 26_000_000, 9_700_000, 400_000, 36_100_000, 2_527_000, 1_805_000, 40_432_000),
        (1, 19_800_000, 11_300_000, 400_000, 31_500_000, 2_205_000, 1_575_000, 35_280_000),
        (2, 18_857_143, 14_800_000, 400_000, 34_057_143, 2_384_000, 1_702_857, 38_144_000),
    ],
)
def test_nonghyup_item_matches_quote_pdf(idx, material, labor, transport, subtotal, profit, overhead, unit_price):
    r = calc_item(nonghyup.items()[idx], P)
    assert r.subtotals == {"material": material, "labor": labor, "transport": transport, "equipment": 0}
    assert (r.subtotal, r.profit, r.overhead, r.unit_price) == (subtotal, profit, overhead, unit_price)
    assert r.safety == 0


def test_nonghyup_total_matches_quote_pdf():
    r = calc_quote(nonghyup.items(), P)
    assert [i.amount for i in r.items] == [242_592_000, 141_120_000, 76_288_000]
    assert r.total_amount == 460_000_000
    assert r.formula_cost == 36_100_000 * 6 + 31_500_000 * 4 + 34_057_143 * 2


def test_excluded_line_counts_as_zero_even_with_price():
    item = Item("x", 1, [Line("labor", "설치 인건비", 5, 250_000, excluded=True), Line("material", "a", 1, 1_000)])
    assert calc_item(item, P).subtotal == 1_000


def test_nego_reduces_total_only():
    r = calc_quote(nonghyup.items(), QuoteParams(nego_amount=10_000_000))
    assert r.items_total == 460_000_000 and r.total_amount == 450_000_000
    assert r.formula_cost == calc_quote(nonghyup.items(), P).formula_cost


def test_safety_fee_added_when_applied():
    r = calc_item(nonghyup.items()[0], QuoteParams(safety_applied=True))
    assert r.safety == 960_260  # 36,100,000 × 2.66%
    assert r.unit_price == 40_432_000 + 960_260


def test_rounds_half_up_to_won():
    item = Item("x", 1, [Line("material", "a", 1, 50)])  # 이윤 3.5 → 4, 공과잡비 2.5 → 3
    r = calc_item(item, P)
    assert (r.profit, r.overhead) == (4, 3)
    assert calc_item(Item("y", 1, [Line("material", "a", 0.5, 3)]), P).subtotal == 2  # 1.5 → 2


def test_rates_can_change():
    r = calc_item(nonghyup.items()[0], QuoteParams(profit_rate=0.10, overhead_rate=0.0))
    assert (r.profit, r.overhead, r.unit_price) == (3_610_000, 0, 39_710_000)


def test_empty_quote_is_zero():
    r = calc_quote([], P)
    assert r.total_amount == 0 and r.formula_cost == 0


def test_unknown_category_rejected():
    with pytest.raises(ValueError):
        calc_item(Item("x", 1, [Line("etc", "a", 1, 1)]), P)
