"""기준정보. setting 표에 저장한 값으로 기본값(app.config.DEFAULTS)을 덮어쓴다."""

from dataclasses import asdict, replace

from sqlalchemy.orm import Session

from app.config import DEFAULTS, Settings
from app.db.models import Setting

COMPANY_DEFAULT = {
    "name": "㈜ 아코스", "reg_no": "496 - 87 - 01841", "address": "경기 평택시 청북읍 고잔6길 129-26",
    "ceo": "", "contact": "", "tel": "031-686-8031 / 686-8032", "payment_terms": "귀사 지불 조건",
}


def get_settings(session: Session) -> Settings:
    row = session.get(Setting, "quote")
    overrides = {k: v for k, v in (row.value or {}).items() if k in asdict(DEFAULTS)} if row else {}
    return replace(DEFAULTS, **overrides)


def get_company(session: Session) -> dict:
    row = session.get(Setting, "company")
    return COMPANY_DEFAULT | (row.value or {} if row else {})


def _put(session: Session, key: str, value: dict) -> None:
    row = session.get(Setting, key)
    if row is None:
        session.add(Setting(key=key, value=value))
    else:
        row.value = value
    session.flush()


def update_settings(session: Session, values: dict) -> Settings:
    unknown = set(values) - set(asdict(DEFAULTS))
    if unknown:
        raise ValueError(f"알 수 없는 설정입니다: {', '.join(sorted(unknown))}")
    for key in ("profit_rate", "overhead_rate", "safety_rate", "target_margin", "gap_threshold"):
        if key in values and not 0 <= float(values[key]) < 1:
            raise ValueError(f"{key}는 0 이상 1 미만의 비율이어야 합니다 (예: 7% → 0.07)")
    row = session.get(Setting, "quote")
    _put(session, "quote", (row.value if row else {}) | values)
    return get_settings(session)


def update_company(session: Session, values: dict) -> dict:
    _put(session, "company", get_company(session) | {k: v for k, v in values.items() if k in COMPANY_DEFAULT})
    return get_company(session)


def as_dict(session: Session) -> dict:
    return asdict(get_settings(session)) | {"company": get_company(session)}
