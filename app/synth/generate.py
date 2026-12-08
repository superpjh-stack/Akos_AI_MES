"""가상 프로젝트 생성. 규칙과 계수의 근거는 docs/설계/03-가상데이터.md에 있다.

여기서 만든 정산 원가와 소요일수는 규칙과 잡음으로 만든 숫자다. 학습 절차가 도는지 확인하는 용도이며,
이 자료로 낸 성능은 아래 잡음 크기(NOISE_*)가 사실상 정한다. 지표를 맞추려고 잡음을 조정하지 않는다.
"""

import math
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app import config
from app.core.quote_calc import Item, Line, QuoteParams, calc_quote
from app.db.models import (
    BomLine, Budget, FatResult, GoodsReceipt, OperationAudit, Project, ProjectItem, PurchaseOrder,
    Quote, QuoteLine, Settlement,
)
from app.db.workspace_models import SYNTHETIC_RESET_MODELS

NOISE_COST = 0.06  # 정산 원가 잡음 (로그정규 표준편차)
NOISE_DAYS = 0.04  # 소요일수 잡음 (정규 표준편차)
NOISE_ESTIMATE = 0.05  # 담당자의 재료비 추정 오차
DELAY_PROB, DELAY_PROB_CLAIMS = 0.08, 0.16
LAST_DELIVERY = date(2026, 10, 31)
ORDER_FROM, ORDER_TO = date(2019, 1, 1), date(2026, 3, 31)

INDUSTRY_P = {"자동차": 0.35, "2차전지": 0.30, "FPD/반도체": 0.20, "사료/물류": 0.15}
N_TYPES_P = [0.45, 0.30, 0.20, 0.05]
TYPES = ["Conveyor", "Lifter", "Diverter", "AGV", "Manual Port"]
TYPE_P = {
    "자동차": [45, 20, 15, 15, 5], "2차전지": [40, 25, 15, 5, 15],
    "FPD/반도체": [35, 25, 15, 5, 20], "사료/물류": [25, 10, 5, 60, 0],
}
OVERSEAS_P = {"자동차": 0.25, "2차전지": 0.35, "FPD/반도체": 0.15, "사료/물류": 0.0}

# 폭, 길이, 적재(톤), 대수, 재료비 기준 B(원), 설계·제작·조립 M/D 범위
SPEC = {
    "Conveyor": ((600, 1500), (2000, 6000), (0.05, 1.0), (4, 40), 3_200_000, (2, 6), (4, 9), (3, 6)),
    "Lifter": ((1200, 2500), (1500, 3000), (0.5, 3.0), (1, 6), 18_000_000, (12, 25), (20, 35), (12, 22)),
    "Diverter": ((800, 1500), (1000, 2000), (0.05, 0.5), (2, 12), 5_500_000, (4, 10), (6, 12), (4, 8)),
    "AGV": ((1000, 2200), (1800, 4500), (0.1, 3.0), (2, 12), 14_000_000, (8, 25), (16, 22), (8, 12)),
    "Manual Port": ((800, 1400), (1000, 1800), (0.05, 0.5), (1, 8), 6_500_000, (4, 10), (6, 12), (4, 8)),
}
# (파트 이름, 기본 비중, 있을 확률)
PARTS = {
    "AGV": [("FRAME PART", 34, 1), ("BATTERY~COVER PART", 14, 1), ("HOPPER/Conveyor Part", 14, 1),
            ("MISCELLANEOUS PART", 11, 1), ("DUST COLLECTOR", 4, 0.5), ("구매품 PART", 20, 1), ("STOPPER", 3, 0.3)],
    "Conveyor": [("FRAME PART", 35, 1), ("ROLLER/BELT PART", 25, 1), ("DRIVE PART", 20, 1), ("COVER PART", 8, 1), ("구매품 PART", 12, 1)],
    "Lifter": [("FRAME PART", 30, 1), ("CAR UNIT", 20, 1), ("DRIVE/CHAIN PART", 20, 1), ("WEIGHT UNIT", 8, 1),
               ("COVER PART", 7, 1), ("구매품 PART", 15, 1)],
    "Diverter": [("FRAME PART", 30, 1), ("DIVERT UNIT", 30, 1), ("DRIVE PART", 20, 1), ("구매품 PART", 20, 1)],
    "Manual Port": [("FRAME PART", 35, 1), ("PORT UNIT", 25, 1), ("DRIVE PART", 20, 1), ("COVER PART", 8, 1), ("구매품 PART", 12, 1)],
}
TYPE_COST = {"Lifter": 1.08, "Diverter": 1.03, "AGV": 1.00, "Manual Port": 0.98, "Conveyor": 0.96}
MAKERS = ["MISUMI", "SMC", "THK", "SICK", "시중품", "LS산전", "오토닉스", "NSK", "IGUS", "FESTO", "KEYENCE", "삼양감속기"]
BOM_NAMES = ["BEARING UNIT", "COUPLING", "SENSOR", "CYLINDER", "GEARED MOTOR", "LM GUIDE", "CHAIN", "SPROCKET",
             "BRACKET", "SHAFT", "COVER", "PLATE", "ROLLER", "STOPPER", "CAM FOLLOWER", "CONNECTOR"]
MD_PRICE = config.DEFAULTS.md_price

# 설명가능성 지표의 '가상 기준' 변수 순위 (docs/설계/03-가상데이터.md 4·5절)
TRUE_FACTORS = {
    "cost": ["material_amount", "md_total", "main_equipment", "install_overseas", "total_units"],
    "days": ["md_total", "install_overseas", "electrical_included", "n_item_types", "max_lead_time"],
}


@dataclass
class Truth:
    """생성 과정의 숨은 값. 검증용이며 DB에 넣지 않는다."""

    expected_days: float
    base_cost: float
    multiplier: float
    max_lead_time: int
    has_bom: bool
    delayed: bool


def _won(v, unit=1) -> int:
    return int(round(v / unit) * unit)


def _log_uniform(rng, lo, hi):
    return math.exp(rng.uniform(math.log(lo), math.log(hi)))


def _labor_lines(md, install_included, install_md):
    lines = [
        Line("labor", "설계 인건비 (기구)", md[0], MD_PRICE["design"], spec="기구", unit="M/D", labor_kind="design"),
        Line("labor", "제작 인건비", md[1], MD_PRICE["fabrication"], spec="기구", unit="M/D", labor_kind="fabrication"),
        Line("labor", "조립 인건비", md[2], MD_PRICE["assembly"], spec="기구", unit="M/D", labor_kind="assembly"),
    ]
    if install_included:
        lines.append(Line("labor", "설치 인건비", install_md, 250_000, spec="기구", unit="M/D", labor_kind="install"))
    else:
        lines.append(Line("labor", "설치 인건비", 0, 0, spec="기구", unit="M/D", labor_kind="install", excluded=True))
    lines.append(Line("labor", "시운전 인건비", 0, 0, spec="기구", unit="M/D", labor_kind="commissioning", excluded=True))
    lines.append(Line("labor", "설비 안정화", 0, 0, spec="기구", unit="M/D", labor_kind="stabilization", excluded=True))
    if install_included:
        lines.append(Line("labor", "출장경비", 1, 200_000, spec="기구", unit="식", labor_kind="travel"))
    else:
        lines.append(Line("labor", "출장경비", 0, 0, spec="기구", unit="M/D", labor_kind="travel", excluded=True))
    return lines


def _material_lines(rng, equipment, amount, spec_text):
    parts = [(n, w * rng.uniform(0.85, 1.15)) for n, w, p in PARTS[equipment] if rng.random() < p]
    total_w = sum(w for _, w in parts)
    lines, used = [], 0
    for i, (name, w) in enumerate(parts):
        value = amount - used if i == len(parts) - 1 else _won(amount * w / total_w, 10_000)
        used += value
        lines.append(Line("material", name, 1, value, spec=spec_text if "PART" in name.upper() else "", unit="Set"))
    return lines


def _draft(rng, customer_claims):
    """한 프로젝트의 조건·품목·견적 내역을 뽑는다. 날짜 순서에 따라 달라지는 값은 아직 정하지 않는다."""
    industry = rng.choice(list(INDUSTRY_P), p=list(INDUSTRY_P.values()))
    n_types = int(rng.choice([1, 2, 3, 4], p=N_TYPES_P))
    overseas = bool(rng.random() < OVERSEAS_P[industry])
    install = bool(rng.random() < (0.7 if overseas else 0.5))
    electrical = bool(rng.random() < 0.4)
    free_issue = bool(rng.random() < 0.3)
    customer = int(rng.integers(1, 26))
    type_p = np.array(TYPE_P[industry], dtype=float)
    items = []
    for _ in range(n_types):
        equipment = str(rng.choice(TYPES, p=type_p / type_p.sum()))
        w_rng, l_rng, t_rng, q_rng, base, d_rng, f_rng, a_rng = SPEC[equipment]
        width = _won(rng.uniform(*w_rng), 10)
        length = _won(rng.uniform(*l_rng), 10)
        payload = round(_log_uniform(rng, *t_rng), 2)
        quantity = int(rng.integers(q_rng[0], q_rng[1] + 1))
        area = width * length / 1e6
        material_true = base * area**0.25 * (1 + payload) ** 0.08 * (1.15 if electrical else 1.0) * (0.85 if free_issue else 1.0)
        estimate_error = float(rng.lognormal(0, NOISE_ESTIMATE))
        material_quoted = _won(material_true * estimate_error, 10_000)
        md = tuple(int(rng.integers(r[0], r[1] + 1)) for r in (d_rng, f_rng, a_rng))
        lines = _material_lines(rng, equipment, material_quoted, f"{width}W×{length}L")
        lines += _labor_lines(md, install, int(rng.integers(1, 4)))
        scale = 4 if overseas else 1
        lines += [
            Line("transport", "아코스 ~설치장소", 1, 300_000 * scale, spec="11톤", unit="대"),
            Line("transport", "포장", 1, 100_000 * scale, unit="식"),
        ]
        items.append(dict(equipment=equipment, width=width, length=length, payload=payload, quantity=quantity,
                          material_true=material_true, material_quoted=material_quoted, md=md, lines=lines))
    import_ratio = float(rng.uniform(0, 0.5))
    max_lead = int(30 + 120 * min(1.0, import_ratio * 1.5 + rng.uniform(0, 0.4)))
    return dict(
        industry=str(industry), overseas=overseas, install=install, electrical=electrical, free_issue=free_issue,
        customer=customer, claims=customer_claims[customer], items=items, import_ratio=import_ratio, max_lead=max_lead,
        distance=int(rng.uniform(1000, 12000) if overseas else rng.uniform(20, 400)),
        order_date=ORDER_FROM + timedelta(days=int(rng.integers(0, (ORDER_TO - ORDER_FROM).days + 1))),
        has_bom=bool(rng.random() < 0.4), nego_roll=float(rng.random()), nego_rate=float(rng.uniform(0.01, 0.04)),
        requested_factor=float(rng.uniform(0.90, 1.15)), cost_noise=float(rng.lognormal(0, NOISE_COST)),
        days_noise=float(rng.normal(1, NOISE_DAYS)), delay_roll=float(rng.random()), delay_days=int(rng.integers(10, 41)),
        budget_jitter=float(rng.uniform(0.97, 1.03)), quote_lead=int(rng.integers(10, 41)),
        md_noise=[float(x) for x in rng.normal(1, 0.10, 3)], bom_seed=int(rng.integers(0, 2**31)),
    )


def _bom(d, number, project, orm_items):
    rng = np.random.default_rng(d["bom_seed"])
    rows = []
    for idx, (it, orm) in enumerate(zip(d["items"], orm_items), start=1):
        n_rows = max(8, int((25 + it["md"][0] * 3) * rng.uniform(0.8, 1.2)))
        n_units = max(1, round(n_rows / 8))
        purchased = [l.unit_price for l in it["lines"] if l.name == "구매품 PART"]
        kinds = ["구매" if rng.random() < 0.7 else "제작" for _ in range(n_rows)]
        buy_idx = [i for i, k in enumerate(kinds) if k == "구매"]
        weights = rng.uniform(0.5, 1.5, len(buy_idx)) if buy_idx else []
        for i in range(n_rows):
            qty = int(rng.integers(1, 9))
            price = None
            if kinds[i] == "구매" and purchased:
                share = purchased[0] * weights[buy_idx.index(i)] / sum(weights)
                price = max(100, _won(share / qty, 100))
            unit_no = int(rng.integers(1, n_units + 1))
            rows.append(BomLine(
                project=project, item=orm, sheet=f"품목{idx}", line_no=str(i + 1), maker=str(rng.choice(MAKERS)),
                kind=kinds[i], kind_detail="PUR" if kinds[i] == "구매" else "MFG", name=str(rng.choice(BOM_NAMES)),
                drawing_no=f"S{number:04d}-MA{idx}{unit_no:02d}-{unit_no:02d}00-P{i + 1}", quantity=qty, unit="EA",
                total_quantity=qty * it["quantity"], unit_price=price, amount=None if price is None else price * qty,
                lead_time_days=int(rng.integers(7, d["max_lead"] + 1)), imported=bool(rng.random() < d["import_ratio"]),
                free_issue=False, is_synthetic=True,
            ))
    rows[0].lead_time_days = d["max_lead"]  # 최장 리드타임이 소요일수 규칙에 쓴 값과 같게 한다
    return rows


def generate(seed: int = config.SYNTHETIC_SEED, count: int = config.SYNTHETIC_COUNT) -> list[tuple[Project, Truth]]:
    """가상 프로젝트를 만든다. DB에 넣지 않은 객체를 돌려준다. 같은 seed면 같은 결과다."""
    rng = np.random.default_rng(seed)
    customer_claims = {k: int(rng.integers(0, 5)) for k in range(1, 26)}
    drafts = sorted((_draft(rng, customer_claims) for _ in range(count)), key=lambda d: d["order_date"])
    seen_customers: set[int] = set()
    out = []
    for number, d in enumerate(drafts, start=1):
        items = [Item(f"{it['equipment']} {i}", it["quantity"], it["lines"]) for i, it in enumerate(d["items"], start=1)]
        gross = calc_quote(items, QuoteParams())
        nego = 0 if d["nego_roll"] < 0.6 else _won(gross.items_total * d["nego_rate"], 1_000_000)
        quote_result = calc_quote(items, QuoteParams(nego_amount=nego))

        md_total = sum(sum(it["md"]) * it["quantity"] for it in d["items"])
        expected_days = (
            40 + 6.5 * math.sqrt(md_total) + 5 * len(d["items"]) + 25 * d["overseas"] + 10 * d["install"]
            + 15 * d["electrical"] + max(0, d["max_lead"] - 60) * 0.5
        )
        requested = _won(expected_days * d["requested_factor"], 10)

        # 정산 원가: 견적 내역에서 출발해 요인 배율과 잡음을 곱한다
        material = sum(it["material_true"] * 0.97 * it["quantity"] for it in d["items"])
        labor_quoted = sum(sum(l.amount for l in it["lines"] if l.category == "labor") * it["quantity"] for it in d["items"])
        transport_quoted = sum(sum(l.amount for l in it["lines"] if l.category == "transport") * it["quantity"] for it in d["items"])
        parts = {"material": material, "labor": labor_quoted * 0.28, "design": labor_quoted * 0.285, "expense": transport_quoted * 1.25}
        base_cost = sum(parts.values())

        main = max(quote_result.items, key=lambda r: r.subtotal * r.quantity)
        main_equipment = d["items"][quote_result.items.index(main)]["equipment"]
        units = sum(it["quantity"] for it in d["items"])
        avg_parts = np.mean([sum(1 for l in it["lines"] if l.category == "material") for it in d["items"]])
        multiplier = TYPE_COST[main_equipment]
        if d["overseas"]:
            multiplier *= 1.12 if d["install"] else 1.07
        multiplier *= min(1.06, max(0.88, 1 - 0.03 * math.log2(units / 4)))
        if requested < expected_days:
            multiplier *= 1 + min(0.10, (expected_days - requested) / expected_days * 0.6)
        if d["customer"] not in seen_customers:
            multiplier *= 1.04
        seen_customers.add(d["customer"])
        if avg_parts >= 6:
            multiplier *= 1.03
        multiplier *= 1.015 ** (d["order_date"].year - 2019)
        actual = {k: _won(v * multiplier * d["cost_noise"]) for k, v in parts.items()}

        delayed = d["delay_roll"] < (DELAY_PROB_CLAIMS if d["claims"] >= 3 else DELAY_PROB)
        actual_days = max(20, round(expected_days * d["days_noise"]) + (d["delay_days"] if delayed else 0))
        order_date = d["order_date"]
        if order_date + timedelta(days=actual_days) > LAST_DELIVERY:
            order_date = LAST_DELIVERY - timedelta(days=actual_days)

        project = Project(
            project_code=f"SYN-{number:04d}", name=f"가상 {d['industry']} {main_equipment} #{number}",
            customer=f"가상고객{d['customer']:02d}", industry=d["industry"], install_country="해외" if d["overseas"] else "KR",
            install_overseas=d["overseas"], install_distance_km=d["distance"], install_included=d["install"],
            electrical_included=d["electrical"], free_issue=d["free_issue"], order_date=order_date,
            requested_days=requested, status="done", customer_claims=d["claims"], is_synthetic=True,
        )
        quote = Quote(
            version=1, status="confirmed", quote_no=f"SYN-Q-{number:04d}", quote_date=order_date - timedelta(days=d["quote_lead"]),
            nego_amount=nego, total_amount=quote_result.total_amount, delivery_days=requested, confirmed_by="가상", is_synthetic=True,
        )
        orm_items = []
        for seq, it in enumerate(d["items"], start=1):
            orm = ProjectItem(seq=seq, name=items[seq - 1].name, equipment_type=it["equipment"], width_mm=it["width"],
                              length_mm=it["length"], payload_ton=it["payload"], quantity=it["quantity"], is_synthetic=True)
            orm_items.append(orm)
            project.items.append(orm)
            for n, line in enumerate(it["lines"], start=1):
                quote.lines.append(QuoteLine(
                    item=orm, category=line.category, seq=n, name=line.name, spec=line.spec, unit=line.unit,
                    quantity=line.quantity, unit_price=line.unit_price, amount=line.amount, excluded=line.excluded,
                    labor_kind=line.labor_kind, is_synthetic=True,
                ))
        project.quotes.append(quote)

        planned = {k: _won(v * multiplier * d["budget_jitter"]) for k, v in parts.items()}
        direct = sum(planned.values())
        indirect = _won(direct * 0.048)
        admin = _won((direct + indirect) * 0.049)
        project.budget = Budget(
            contract_amount=quote_result.total_amount, material_total=planned["material"], labor_total=planned["labor"],
            expense_total=planned["expense"] + planned["design"], design_cost=planned["design"], direct_cost_total=direct,
            indirect_cost=indirect, admin_cost=admin, total_cost=direct + indirect + admin, detail=[], is_synthetic=True,
        )
        md_factor = (0.95, 1.10, 1.05)
        type_md = 1.10 if main_equipment == "Lifter" else 1.0
        actual_md = [
            round(sum(it["md"][k] * it["quantity"] for it in d["items"]) * md_factor[k] * type_md * d["md_noise"][k], 1)
            for k in range(3)
        ]
        project.settlement = Settlement(
            material_cost=actual["material"], labor_cost=actual["labor"], expense_cost=actual["expense"],
            design_cost=actual["design"], actual_cost=sum(actual.values()), delivered_date=order_date + timedelta(days=actual_days),
            actual_days=actual_days, actual_md_design=actual_md[0], actual_md_fabrication=actual_md[1],
            actual_md_assembly=actual_md[2], is_synthetic=True,
        )
        if d["has_bom"]:
            _bom(d, number, project, orm_items)
        out.append((project, Truth(expected_days, base_cost, multiplier, d["max_lead"], d["has_bom"], delayed)))
    return out


def count_synthetic(session: Session) -> int:
    return session.scalar(select(func.count()).select_from(Project).where(Project.is_synthetic)) or 0


def load_synthetic(session: Session, replace: bool = False, seed: int = config.SYNTHETIC_SEED,
                   count: int = config.SYNTHETIC_COUNT) -> int:
    """가상 프로젝트를 DB에 넣는다. 실제 프로젝트는 건드리지 않는다."""
    existing = count_synthetic(session)
    if existing and not replace:
        raise ValueError(f"가상 프로젝트가 이미 {existing}건 있습니다. 다시 만들려면 replace를 선택하세요")
    if existing:
        synthetic_projects = select(Project.id).where(Project.is_synthetic)
        for model in SYNTHETIC_RESET_MODELS:
            session.execute(delete(model).where(model.project_id.in_(synthetic_projects)))
        synthetic_orders = select(PurchaseOrder.id).where(PurchaseOrder.project_id.in_(synthetic_projects))
        session.execute(delete(GoodsReceipt).where(GoodsReceipt.purchase_id.in_(synthetic_orders)))
        for model in (PurchaseOrder, FatResult, OperationAudit):
            session.execute(delete(model).where(model.project_id.in_(synthetic_projects)))
        session.execute(delete(Project).where(Project.is_synthetic))
        session.flush()
    session.add_all(p for p, _ in generate(seed, count))
    session.flush()
    return count


if __name__ == "__main__":
    from app.db.session import init_db, session_scope

    init_db()
    with session_scope() as s:
        print(f"가상 프로젝트 {load_synthetic(s, replace=True)}건을 넣었습니다.")
