"""농협사료 AGV 견적서(260617)의 내역. 견적서 PDF 3~5쪽에서 옮겨 적었다."""

from datetime import date

from app.core.quote_calc import Item, Line
from app.ingest.standard import write_book

PROJECT_CODE = "RBTS-PN-26-003"

EXCLUDED_LABOR = [
    ("설치 인건비", "install"),
    ("시운전 인건비", "commissioning"),
    ("설비 안정화", "stabilization"),
    ("출장경비", "travel"),
]


def _labor(design, fabrication, assembly):
    lines = [
        Line("labor", "설계 인건비 (기구)", design, 300_000, spec="기구", unit="M/D", labor_kind="design"),
        Line("labor", "제작 인건비", fabrication, 250_000, spec="기구", unit="M/D", labor_kind="fabrication"),
        Line("labor", "조립 인건비", assembly, 230_000, spec="기구", unit="M/D", labor_kind="assembly"),
    ]
    lines += [
        Line("labor", n, 0, 0, spec="기구", unit="M/D", labor_kind=k, excluded=True) for n, k in EXCLUDED_LABOR
    ]
    return lines


def _transport():
    return [
        Line("transport", "아코스 ~설치장소", 1, 300_000, spec="11톤", unit="대"),
        Line("transport", "포장", 1, 100_000, unit="식"),
    ]


def _mat(name, price, spec="", qty=1):
    return Line("material", name, qty, price, spec=spec, unit="Set")


def items():
    bulk = Item(
        "벌크 AGV (호퍼 3톤)",
        6,
        [
            _mat("FRAME PART", 8_750_000, "2100W×4000L"),
            _mat("BATTERY~COVER PART", 4_000_000, "2100W×4000L"),
            _mat("HOPPER Part", 4_000_000),
            _mat("MISCELLANEOUS PART", 2_750_000, "2100W×4500L"),
            _mat("DUST COLLECTOR", 1_100_000, "집진기"),
            _mat("구매품 PART", 5_400_000),
        ]
        + _labor(8, 20, 10)
        + _transport(),
    )
    finished = Item(
        "완제품 AGV",
        4,
        [
            _mat("FRAME PART", 7_750_000, "1546W×2900L"),
            _mat("BATTERY~COVER PART", 2_700_000, "1546W×2900L"),
            _mat("Conveyor Part", 3_100_000, "1546W×2900L"),
            _mat("MISCELLANEOUS PART", 2_750_000, "1546W×2900L"),
            _mat("구매품 PART", 2_600_000),
            _mat("STOPPER", 450_000, qty=2),
        ]
        + _labor(15, 18, 10)
        + _transport(),
    )
    micro = Item(
        "마이크로징 AGV",
        2,
        [
            _mat("FRAME PART", 7_350_000, "1170W×2000L"),
            _mat("BATTERY~COVER PART", 3_100_000, "1170W×2000L"),
            _mat("HOPPER Part", 2_700_000, "1170W×2000L"),
            _mat("MISCELLANEOUS PART", 2_750_000, "1170W×2000L"),
            _mat("DUST COLLECTOR", 1_007_143, "집진기"),
            _mat("구매품 PART", 1_950_000),
        ]
        + _labor(25, 20, 10)
        + _transport(),
    )
    return [bulk, finished, micro]


def standard_book() -> bytes:
    """농협사료 견적서를 표준 양식 행으로 옮긴 것."""
    code = PROJECT_CODE
    dims = [(2100, 4000, 3.0), (1546, 2900, 1.5), (1170, 2000, 0.1)]
    item_rows, lines = [], []
    for seq, (item, (w, l, t)) in enumerate(zip(items(), dims), start=1):
        item_rows.append(dict(project_code=code, seq=seq, name=item.name, equipment_type="AGV", width_mm=w, length_mm=l, payload_ton=t, quantity=item.quantity))
        for n, line in enumerate(item.lines, start=1):
            lines.append(dict(project_code=code, item_seq=seq, category=line.category, seq=n, name=line.name, spec=line.spec,
                              unit=line.unit, quantity=line.quantity, unit_price=line.unit_price, excluded=line.excluded, labor_kind=line.labor_kind))
    return write_book({
        "프로젝트": [dict(project_code=code, name="농협 사료 AGV", customer="러셀로보틱스", industry="사료/물류", install_overseas=False,
                      install_included=False, electrical_included=False, free_issue=True, order_date=date(2026, 6, 22), requested_days=200, status="active")],
        "품목": item_rows,
        "견적": [dict(project_code=code, quote_date=date(2026, 6, 17), total_amount=460_000_000, delivery_days=200)],
        "견적내역": lines,
    })
