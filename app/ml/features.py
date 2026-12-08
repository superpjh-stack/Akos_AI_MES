"""특징 생성과 분할. 계산식은 docs/설계/02-모델.md 2~4절.

원칙: 견적 시점에 아는 값만 입력으로 쓴다. 정산(settlement)과 실행예산(budget)은 입력에 넣지 않고,
과거 실적에서 오는 이력 특징은 그 견적일보다 먼저 납품된 프로젝트만으로 계산한다.
"""

import math
from dataclasses import dataclass, field
from datetime import date
from types import SimpleNamespace

import numpy as np
import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import config
from app.db.models import Project, Quote

NAN = float("nan")
CATEGORICAL = ["industry", "main_equipment"]
SHARE_COLUMNS = [f"share_{t}" for t in config.EQUIPMENT_TYPES]
NUMERIC = [
    "customer_orders", "n_item_types", "total_units", "requested_days",
    *SHARE_COLUMNS, "avg_area_m2", "total_area_m2", "avg_payload_ton", "max_payload_ton",
    "electrical_included", "free_issue",
    "material_amount", "md_design", "md_fabrication", "md_assembly", "md_total", "transport_amount",
    "formula_cost", "material_ratio", "labor_ratio", "cost_per_unit", "n_material_parts", "n_excluded",
    "bom_rows", "bom_units", "bom_makers", "bom_purchase_ratio", "bom_free_issue_rows", "has_bom",
    "max_lead_time", "import_ratio",
    "install_included", "install_overseas", "install_distance_km",
    "hist_cost_gap", "hist_days_per_unit", "hist_md_ratio", "customer_claims",
]
FEATURES = CATEGORICAL + NUMERIC
TARGETS = ["actual_cost", "actual_days"]
META = ["project_id", "project_code", "name", "is_synthetic", "quote_date", "delivered_date"]
MIN_HISTORY = 3

LABELS = {
    "industry": "산업군", "main_equipment": "주 설비유형", "customer_orders": "고객사 거래 횟수",
    "n_item_types": "품목 종 수", "total_units": "총 대수", "requested_days": "요청 납기일수",
    "avg_area_m2": "평균 면적", "total_area_m2": "총 면적", "avg_payload_ton": "평균 적재중량",
    "max_payload_ton": "최대 적재중량", "electrical_included": "전장·제어 포함", "free_issue": "사급품",
    "material_amount": "재료비", "md_design": "설계 공수", "md_fabrication": "제작 공수", "md_assembly": "조립 공수",
    "md_total": "총 공수(M/D)", "transport_amount": "포장·운송비", "formula_cost": "양식 산출 원가",
    "material_ratio": "재료비 비중", "labor_ratio": "인건비 비중", "cost_per_unit": "대당 원가",
    "n_material_parts": "재료 파트 수", "n_excluded": "견적제외 항목 수", "bom_rows": "BOM 행 수",
    "bom_units": "BOM 유닛 수", "bom_makers": "BOM 메이커 수", "bom_purchase_ratio": "구매품 비율",
    "bom_free_issue_rows": "사급 BOM 행 수", "has_bom": "BOM 유무", "max_lead_time": "최장 자재 리드타임",
    "import_ratio": "수입 자재 비율", "install_included": "설치 포함", "install_overseas": "해외 설치",
    "install_distance_km": "설치 거리", "hist_cost_gap": "같은 유형의 과거 원가 편차",
    "hist_days_per_unit": "같은 유형의 과거 대당 소요일수", "hist_md_ratio": "같은 유형의 과거 공수 편차",
    "customer_claims": "고객사 클레임 건수", "equipment_mix": "설비유형 구성",
} | {f"share_{t}": f"{t} 비중" for t in config.EQUIPMENT_TYPES}


def label(feature: str) -> str:
    return LABELS.get(feature, feature)


# ── 프로젝트 한 건의 특징 (이력 제외) ────────────────────────────────
def display_value(feature: str, f: dict):
    if feature == "equipment_mix":
        shares = {k[6:]: v for k, v in f.items() if k.startswith("share_") and v}
        return ", ".join(f"{k} {v:.0%}" for k, v in sorted(shares.items(), key=lambda kv: -kv[1]))
    value = f.get(feature)
    if isinstance(value, float) and np.isnan(value):
        return None
    return value.item() if isinstance(value, np.generic) else value


def latest_quote(project: Project, confirmed_only: bool = False) -> Quote | None:
    quotes = [q for q in project.quotes if q.status == "confirmed" or not confirmed_only]
    return max(quotes, key=lambda q: q.version) if quotes else None


def has_quote_lines(quote: Quote) -> bool:
    if quote.status == "confirmed" and quote.snapshot:
        return any(item["lines"] for item in quote.snapshot["items"])
    return bool(quote.lines)


def _unit_key(drawing_no: str | None) -> str | None:
    parts = (drawing_no or "").split("-")
    return "-".join(parts[1:3]) if len(parts) >= 3 else None


def base_features(project: Project, quote: Quote) -> dict:
    items = list(project.items)
    lines = quote.lines
    if quote.status == "confirmed" and quote.snapshot:
        # Later drafts can edit shared project rows. Use the signed revision's conditions and item costs.
        saved = quote.snapshot
        fields = {
            key: saved["project"].get(key, getattr(project, key))
            for key in ("industry", "electrical_included", "free_issue", "install_included",
                        "install_overseas", "install_distance_km", "customer_claims")
        }
        project = SimpleNamespace(**fields)
        items, lines = [], []
        for data in saved["items"]:
            item = SimpleNamespace(**data)
            items.append(item)
            lines.extend(SimpleNamespace(**line, item=item) for line in data["lines"])
    by_item: dict[int, list] = {id(i): [] for i in items}
    for line in lines:
        by_item.setdefault(id(line.item), []).append(line)

    total_units = sum(i.quantity or 0 for i in items)
    requested = quoted_request(quote)
    f: dict = {
        "industry": project.industry, "n_item_types": len(items), "total_units": total_units,
        "requested_days": requested if requested is not None else NAN,
        "electrical_included": int(bool(project.electrical_included)), "free_issue": int(bool(project.free_issue)),
        "install_included": int(bool(project.install_included)), "install_overseas": int(bool(project.install_overseas)),
        "install_distance_km": project.install_distance_km if project.install_distance_km is not None else NAN,
        "customer_claims": project.customer_claims if project.customer_claims is not None else NAN,
    }
    for t in config.EQUIPMENT_TYPES:
        f[f"share_{t}"] = sum(i.quantity for i in items if i.equipment_type == t) / total_units if total_units else 0.0

    areas = [(i.width_mm * i.length_mm / 1e6, i.quantity) for i in items if i.width_mm and i.length_mm]
    f["total_area_m2"] = sum(a * q for a, q in areas) if areas else NAN
    f["avg_area_m2"] = f["total_area_m2"] / sum(q for _, q in areas) if areas else NAN
    loads = [(float(i.payload_ton), i.quantity) for i in items if i.payload_ton is not None]
    f["avg_payload_ton"] = sum(p * q for p, q in loads) / sum(q for _, q in loads) if loads else NAN
    f["max_payload_ton"] = max(p for p, _ in loads) if loads else NAN

    sums = dict.fromkeys(["material", "labor", "transport", "equipment"], 0.0)
    md = dict.fromkeys(["design", "fabrication", "assembly"], 0.0)
    subtotal_by_item, parts, excluded = {}, [], 0
    for item in items:
        lines = by_item[id(item)]
        q = item.quantity or 0
        subtotal = 0
        for line in lines:
            if line.excluded:
                excluded += 1
                continue
            sums[line.category] += line.amount * q
            subtotal += line.amount
            if line.category == "labor" and line.labor_kind in md:
                md[line.labor_kind] += float(line.quantity or 0) * q
        subtotal_by_item[id(item)] = subtotal * q
        parts.append(sum(1 for line in lines if line.category == "material" and not line.excluded))
    formula = sum(sums.values())
    f |= {
        "material_amount": sums["material"], "md_design": md["design"], "md_fabrication": md["fabrication"],
        "md_assembly": md["assembly"], "md_total": sum(md.values()), "transport_amount": sums["transport"],
        "formula_cost": formula, "material_ratio": sums["material"] / formula if formula else NAN,
        "labor_ratio": sums["labor"] / formula if formula else NAN,
        "cost_per_unit": formula / total_units if total_units else NAN,
        "n_material_parts": float(np.mean(parts)) if parts else NAN, "n_excluded": excluded,
    }
    main = max(items, key=lambda i: subtotal_by_item[id(i)]) if items else None
    f["main_equipment"] = main.equipment_type if main else None

    _, bom = bom_evidence(quote)
    return f | bom


_BOM_FIELDS = (
    "bom_rows", "bom_units", "bom_makers", "bom_purchase_ratio", "bom_free_issue_rows",
    "max_lead_time", "import_ratio", "has_bom",
)


def capture_bom(project: Project) -> dict:
    """확정 시점에 필요한 BOM 집계와 목록 표시값을 함께 보관한다."""
    bom = [line for line in project.bom_lines if line.name]
    features = dict.fromkeys(_BOM_FIELDS)
    features["has_bom"] = int(bool(bom))
    if bom:
        kinds = [b.kind for b in bom]
        leads = [b.lead_time_days for b in bom if b.lead_time_days is not None]
        flagged = [b.imported for b in bom if b.imported is not None]
        features |= {
            "bom_rows": len(bom), "bom_units": len({k for k in map(_unit_key, (b.drawing_no for b in bom)) if k}),
            "bom_makers": len({b.maker for b in bom if b.maker}),
            "bom_purchase_ratio": kinds.count("구매") / len(bom) if "제작" in kinds else None,
            "bom_free_issue_rows": sum(1 for b in bom if b.free_issue),
            "max_lead_time": max(leads) if leads else None,
            "import_ratio": sum(flagged) / len(flagged) if flagged else None,
        }
    return {"rows": len(bom), "sheets": sorted({b.sheet for b in bom if b.sheet}), "features": features}


def bom_evidence_state(quote: Quote) -> str | None:
    if quote.status != "confirmed":
        return None
    if not quote.snapshot:
        return "project"
    return "frozen" if quote.snapshot.get("bom_evidence") is not None else "unavailable"


def bom_evidence(quote: Quote) -> tuple[dict, dict]:
    state = bom_evidence_state(quote)
    evidence = quote.snapshot.get("bom_evidence") if state in {"frozen", "unavailable"} else capture_bom(quote.project)
    if evidence is None:
        summary = {"rows": None, "sheets": [], "state": state}
        values = {}
    else:
        summary = {key: evidence[key] for key in ("rows", "sheets")}
        if state:
            summary["state"] = state
        values = evidence["features"]
    return summary, {key: values[key] if values.get(key) is not None else NAN for key in _BOM_FIELDS}


def quoted_request(quote: Quote) -> int | None:
    if quote.status == "confirmed" and quote.snapshot:
        return quote.snapshot["project"].get("requested_days")
    return quote.project.requested_days


# ── 이력 특징 ────────────────────────────────────────────────────────
@dataclass
class Record:
    project_code: str
    customer: str
    quote_date: date | None
    delivered_date: date | None = None
    main_equipment: str | None = None
    cost_gap: float = NAN
    days_per_unit: float = NAN
    md_ratio: float = NAN


@dataclass
class History:
    """과거 프로젝트 기록. 이력 특징은 as_of(견적일)보다 먼저 납품된 것만 본다."""

    records: list[Record] = field(default_factory=list)

    def features(self, main_equipment: str | None, customer: str, as_of: date, exclude: str | None = None) -> dict:
        others = [r for r in self.records if r.project_code != exclude]
        done = [r for r in others if r.delivered_date and r.delivered_date < as_of and r.main_equipment == main_equipment]

        def stat(name, fn):
            values = [getattr(r, name) for r in done if not math.isnan(getattr(r, name))]
            return float(fn(values)) if len(values) >= MIN_HISTORY else NAN

        return {
            "customer_orders": sum(1 for r in others if r.customer == customer and r.quote_date and r.quote_date < as_of),
            "hist_cost_gap": stat("cost_gap", np.mean),
            "hist_days_per_unit": stat("days_per_unit", np.median),
            "hist_md_ratio": stat("md_ratio", np.mean),
        }


def as_of_date(project: Project, quote: Quote) -> date:
    return quote.quote_date or project.order_date or date.today()


def is_learnable(project: Project) -> bool:
    s = project.settlement
    return bool(
        project.status == "done" and s and s.actual_cost and s.actual_days and latest_quote(project, confirmed_only=True)
    )


def _load_projects(session: Session) -> list[Project]:
    stmt = select(Project).options(
        selectinload(Project.items), selectinload(Project.quotes).selectinload(Quote.lines),
        selectinload(Project.bom_lines), selectinload(Project.settlement),
    )
    return list(session.scalars(stmt))


def build_history(projects: list[Project]) -> tuple[History, dict[str, dict]]:
    """모든 프로젝트의 기본 특징과 이력 기록을 만든다."""
    history, base = History(), {}
    for p in projects:
        quote = latest_quote(p, confirmed_only=True) or latest_quote(p)
        if quote is None:
            continue
        f = base_features(p, quote)
        base[p.project_code] = f
        record = Record(p.project_code, p.customer, as_of_date(p, quote))
        if is_learnable(p):
            s = p.settlement
            actual_md = [s.actual_md_design, s.actual_md_fabrication, s.actual_md_assembly]
            record.delivered_date = s.delivered_date
            record.main_equipment = f["main_equipment"]
            record.cost_gap = s.actual_cost / f["formula_cost"] if f["formula_cost"] else NAN
            record.days_per_unit = s.actual_days / f["total_units"] if f["total_units"] else NAN
            if all(v is not None for v in actual_md) and f["md_total"]:
                record.md_ratio = sum(float(v) for v in actual_md) / f["md_total"]
        history.records.append(record)
    return history, base


def project_features(session: Session, project: Project, quote: Quote | None = None) -> dict:
    """한 프로젝트(작성 중인 견적 포함)의 전체 특징."""
    quote = quote or latest_quote(project)
    history, _ = build_history(_load_projects(session))
    f = base_features(project, quote)
    customer = (quote.snapshot or {}).get("project", {}).get("customer", project.customer)
    return f | history.features(f["main_equipment"], customer, as_of_date(project, quote), exclude=project.project_code)


def build_dataset(session: Session, include_synthetic: bool = True, include_real: bool = True) -> pd.DataFrame:
    """학습 가능한 프로젝트를 한 행씩 담은 표. 열은 META + FEATURES + TARGETS."""
    projects = [p for p in _load_projects(session) if include_synthetic or not p.is_synthetic]
    history, base = build_history(projects)
    rows = []
    for p in projects:
        if not is_learnable(p) or (p.is_synthetic and not include_synthetic) or (not p.is_synthetic and not include_real):
            continue
        quote = latest_quote(p, confirmed_only=True)
        f = base[p.project_code]
        as_of = as_of_date(p, quote)
        rows.append({
            "project_id": p.id, "project_code": p.project_code, "name": p.name, "is_synthetic": p.is_synthetic,
            "quote_date": as_of, "delivered_date": p.settlement.delivered_date,
            **f, **history.features(f["main_equipment"], p.customer, as_of, exclude=p.project_code),
            "actual_cost": float(p.settlement.actual_cost), "actual_days": float(p.settlement.actual_days),
        })
    return pd.DataFrame(rows, columns=META + FEATURES + TARGETS)


# ── 분할과 인코딩 ────────────────────────────────────────────────────
def time_split(df: pd.DataFrame, train: float = 0.70, val: float = 0.15):
    """납품일 순으로 학습 / 검증 / 시험. 미래 프로젝트로 과거를 맞히지 않게 한다."""
    ordered = df.sort_values(["delivered_date", "project_code"], kind="stable").reset_index(drop=True)
    n = len(ordered)
    a, b = int(n * train), int(n * (train + val))
    return ordered.iloc[:a], ordered.iloc[a:b], ordered.iloc[b:]


def encode(df: pd.DataFrame, columns: list[str] | None = None) -> pd.DataFrame:
    """범주를 원-핫으로 편다. columns를 주면 그 열 구성에 맞춘다(학습 때 없던 값은 모두 0)."""
    x = df[NUMERIC].astype(float)
    dummies = pd.get_dummies(df[CATEGORICAL].astype("object"), prefix=CATEGORICAL, prefix_sep="=", dtype=float)
    x = pd.concat([x.reset_index(drop=True), dummies.reset_index(drop=True)], axis=1)
    if columns is not None:
        x = x.reindex(columns=columns, fill_value=0.0)
    return x


def source_feature(column: str) -> str:
    """원-핫 열과 설비유형 비중 열을 원래 변수 이름으로 되돌린다."""
    if "=" in column:
        return column.split("=", 1)[0]
    return "equipment_mix" if column.startswith("share_") else column
