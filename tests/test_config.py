from app.config import DEFAULTS, EQUIPMENT_TYPES, INDUSTRIES


def test_default_rates_match_sample_quote():
    assert DEFAULTS.profit_rate == 0.07
    assert DEFAULTS.overhead_rate == 0.05
    assert DEFAULTS.safety_applied is False
    assert DEFAULTS.md_price == {"design": 300_000, "fabrication": 250_000, "assembly": 230_000}


def test_code_lists():
    assert "AGV" in EQUIPMENT_TYPES and "사료/물류" in INDUSTRIES
