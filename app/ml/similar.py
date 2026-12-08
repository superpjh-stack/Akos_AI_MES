"""유사 프로젝트 검색과 품목 초기값 제안. docs/설계/02-모델.md 9·10절.

특징값의 거리로 찾는다. 수치는 로그 차이(4배 차이면 최대 거리), 범주는 같고 다름으로 본다.
가상 사례가 실제 사례를 가리지 않도록, 충분히 비슷한 실제 프로젝트를 먼저 보여준다.
"""

import math

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import config
from app.db.models import Project, ProjectItem, Quote
from app.ml import features as F

# (특징, 가중치, 종류)
PROJECT_WEIGHTS = [
    ("equipment_mix", 3.0, "mix"), ("industry", 1.0, "cat"), ("total_units", 1.0, "num"), ("avg_area_m2", 2.0, "num"),
    ("avg_payload_ton", 1.5, "num"), ("formula_cost", 2.0, "num"), ("md_total", 1.0, "num"),
    ("install_overseas", 0.5, "cat"), ("electrical_included", 0.5, "cat"), ("bom_rows", 0.5, "num"),
]
ITEM_WEIGHTS = [("area", 2.0), ("payload", 1.5), ("quantity", 0.5)]
MAX_RATIO = 4.0  # 이만큼 차이 나면 최대 거리
REAL_FIRST_MIN = 0.6  # 이 유사도 이상인 실제 프로젝트는 가상보다 먼저 보여준다
MATERIAL_EXP, MD_EXP = 0.7, 0.3  # 크기 보정 지수 (임시값): 크기가 두 배여도 비용이 두 배는 아니다
SCALE_MIN, SCALE_MAX = 0.5, 2.0


def _missing(v) -> bool:
    return v is None or (isinstance(v, float) and math.isnan(v))


def numeric_distance(a, b) -> float | None:
    if _missing(a) or _missing(b) or a <= 0 or b <= 0:
        return None
    return min(1.0, abs(math.log(a) - math.log(b)) / math.log(MAX_RATIO))


def _component(kind: str, feature: str, a: dict, b: dict) -> float | None:
    if kind == "mix":
        return 0.5 * sum(abs(a.get(c, 0.0) - b.get(c, 0.0)) for c in F.SHARE_COLUMNS)
    if kind == "cat":
        if _missing(a.get(feature)) or _missing(b.get(feature)):
            return None
        return 0.0 if a[feature] == b[feature] else 1.0
    return numeric_distance(a.get(feature), b.get(feature))


def compare(a: dict, b: dict) -> dict:
    """두 프로젝트 특징의 유사도와, 가까웠던·달랐던 특징."""
    parts = []
    for feature, weight, kind in PROJECT_WEIGHTS:
        d = _component(kind, feature, a, b)
        if d is not None:
            parts.append((feature, weight, d))
    total = sum(w for _, w, _ in parts)
    distance = sum(w * d for _, w, d in parts) / total if total else 1.0
    by_closeness = sorted(parts, key=lambda p: (p[2], -p[1]))
    return {
        "similarity": round(1 - distance, 4),
        "closest": [F.label(f) for f, _, _ in by_closeness[:2]],
        "farthest": [F.label(f) for f, _, d in sorted(parts, key=lambda p: (-p[2], -p[1]))[:1] if d > 0],
    }


def rank(candidates: list[dict], limit: int) -> list[dict]:
    """충분히 비슷한 실제 프로젝트를 먼저, 나머지는 유사도 순으로."""
    ordered = sorted(candidates, key=lambda c: -c["similarity"])
    first = [c for c in ordered if not c["is_synthetic"] and c["similarity"] >= REAL_FIRST_MIN]
    rest = [c for c in ordered if c not in first]
    return (first + rest)[:limit]


def find_similar(session: Session, project: Project, quote: Quote | None = None, limit: int = 5,
                 *, include_synthetic: bool = True) -> list[dict]:
    quote = quote or F.latest_quote(project)
    query = F.base_features(project, quote)
    stmt = select(Project).where(Project.id != project.id).options(
        selectinload(Project.items), selectinload(Project.quotes).selectinload(Quote.lines),
        selectinload(Project.bom_lines), selectinload(Project.settlement),
    )
    if not include_synthetic:
        stmt = stmt.where(~Project.is_synthetic)
    candidates = []
    for other in session.scalars(stmt):
        other_quote = F.latest_quote(other, confirmed_only=True) or F.latest_quote(other)
        if other_quote is None or (other_quote.is_synthetic and not include_synthetic):
            continue
        if not F.has_quote_lines(other_quote):
            continue
        s = other.settlement
        features = F.base_features(other, other_quote)
        comparison = [
            {"key": key, "label": F.label(key), "baseline": F.display_value(key, query),
             "candidate": F.display_value(key, features), "distance": _component(kind, key, query, features)}
            for key, _, kind in PROJECT_WEIGHTS
        ]
        candidates.append({
            "project_id": other.id, "project_code": other.project_code, "name": other.name, "customer": other.customer,
            "is_synthetic": other.is_synthetic or other_quote.is_synthetic, "status": other.status, "quote_amount": other_quote.total_amount,
            "actual_cost": s.actual_cost if s else None, "actual_days": s.actual_days if s else None,
            "quote_id": other_quote.id, "equipment_type": features["main_equipment"],
            "total_units": features["total_units"], "avg_area_m2": F.display_value("avg_area_m2", features),
            "avg_payload_ton": F.display_value("avg_payload_ton", features), "bom_rows": F.display_value("bom_rows", features),
            "bom_state": F.bom_evidence_state(other_quote),
            "formula_cost": features["formula_cost"], "quoted_days": other_quote.delivery_days,
            "comparison": comparison, **compare(query, features),
        })
    return rank(candidates, limit)


# ── 품목 초기값 제안 ─────────────────────────────────────────────────
def _item_similarity(a: dict, b: dict) -> float:
    parts = [(w, numeric_distance(a.get(k), b.get(k))) for k, w in ITEM_WEIGHTS]
    parts = [(w, d) for w, d in parts if d is not None]
    total = sum(w for w, _ in parts)
    return 1 - sum(w * d for w, d in parts) / total if total else 0.0


def _item_key(width, length, payload, quantity) -> dict:
    area = width * length / 1e6 if width and length else None
    return {"area": area, "payload": float(payload) if payload is not None else None, "quantity": quantity}


def _round_half(v: float) -> float:
    return round(v * 2) / 2


def suggest_lines(session: Session, equipment_type: str, width_mm: int | None, length_mm: int | None,
                  payload_ton: float | None, quantity: int | None, exclude_project_id: int | None = None,
                  *, include_synthetic: bool = True) -> dict:
    """같은 설비유형의 가장 비슷한 과거 품목에서 재료 파트와 M/D를 가져와 크기에 맞게 보정한다."""
    target = _item_key(width_mm, length_mm, payload_ton, quantity)
    stmt = select(ProjectItem).where(ProjectItem.equipment_type == equipment_type).options(
        selectinload(ProjectItem.project).selectinload(Project.quotes).selectinload(Quote.lines)
    )
    if not include_synthetic:
        stmt = stmt.join(ProjectItem.project).where(~ProjectItem.is_synthetic, ~Project.is_synthetic)
    if exclude_project_id is not None:
        stmt = stmt.where(ProjectItem.project_id != exclude_project_id)
    candidates = []
    for item in session.scalars(stmt):
        quote = F.latest_quote(item.project, confirmed_only=True)
        lines = [l for l in quote.lines if l.item_id == item.id] if quote else []
        if not lines or (quote.is_synthetic and not include_synthetic):
            continue
        similarity = _item_similarity(target, _item_key(item.width_mm, item.length_mm, item.payload_ton, item.quantity))
        candidates.append({"item": item, "lines": lines, "similarity": similarity, "is_synthetic": item.is_synthetic or item.project.is_synthetic or quote.is_synthetic})
    if not candidates:
        return {"lines": [], "basis": None}

    best = rank(candidates, 1)[0]
    base = best["item"]
    base_area = _item_key(base.width_mm, base.length_mm, None, None)["area"]
    scale = 1.0
    if target["area"] and base_area:
        scale = min(SCALE_MAX, max(SCALE_MIN, target["area"] / base_area))
    new_spec = f"{width_mm}W×{length_mm}L" if width_mm and length_mm else None
    lines = []
    for line in sorted(best["lines"], key=lambda l: l.seq):
        quantity_out, price, spec = float(line.quantity or 0), line.unit_price, line.spec
        if line.category == "material":
            if scale != 1.0:  # 크기가 같으면 기준 품목의 금액을 그대로 준다 (만 원 단위로 맞추면 원래 금액이 달라진다)
                price = int(round(line.unit_price * scale**MATERIAL_EXP / 10_000) * 10_000)
            if new_spec and spec and "W×" in spec:
                spec = new_spec
        elif line.category == "labor" and line.labor_kind in ("fabrication", "assembly") and not line.excluded and scale != 1.0:
            quantity_out = _round_half(quantity_out * scale**MD_EXP)
        lines.append({"category": line.category, "name": line.name, "spec": spec, "unit": line.unit,
                      "quantity": quantity_out, "unit_price": price, "excluded": line.excluded, "labor_kind": line.labor_kind})
    return {"lines": lines, "basis": {
        "project_id": base.project.id, "project_code": base.project.project_code,
        "project_name": base.project.name, "item_name": base.name,
        "similarity": round(best["similarity"], 4), "scale": round(scale, 3), "is_synthetic": best["is_synthetic"],
        "material_factor": round(scale**MATERIAL_EXP, 3), "md_factor": round(scale**MD_EXP, 3),
    }}
