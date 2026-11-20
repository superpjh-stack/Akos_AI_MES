"""설정값. 요율·단가·기준은 기획서의 기본값이며 DB의 setting 표로 덮어쓸 수 있다."""

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_REAL_DIR = ROOT / "data" / "real"
MODEL_DIR = ROOT / "data" / "models"

DATABASE_URL = os.environ.get("ACOS_DATABASE_URL", "postgresql+psycopg://localhost:5432/acos_estimate")
TEST_DATABASE_URL = os.environ.get("ACOS_TEST_DATABASE_URL", "postgresql+psycopg://localhost:5432/acos_estimate_test")
API_URL = os.environ.get("ACOS_API_URL", "http://localhost:8000/api")

SYNTHETIC_SEED = 20261120
SYNTHETIC_COUNT = 300
MIN_TRAIN_ROWS = 30
STAGE_MIXED_MIN_REAL = 10
STAGE_REAL_MIN_REAL = 30


@dataclass(frozen=True)
class Settings:
    """견적 계산과 리스크 판단에 쓰는 기준값."""

    profit_rate: float = 0.07  # 기업이윤
    overhead_rate: float = 0.05  # 공과잡비
    safety_rate: float = 0.0266  # 안전관리비
    safety_applied: bool = False  # 농협사료 견적서는 안전관리비를 단가에 더하지 않았다
    md_price: dict = field(
        default_factory=lambda: {"design": 300_000, "fabrication": 250_000, "assembly": 230_000}
    )
    target_margin: float = 0.10  # 임시값. 아코스 확인 필요
    gap_threshold: float = 0.15  # AI 예측과 양식 산출의 괴리 기준
    validity_days: int = 30
    baseline_quote_minutes: float | None = None  # 도입 전 평균 견적 소요시간. 아코스 제공 전까지 없음


DEFAULTS = Settings()

INDUSTRIES = ["자동차", "2차전지", "FPD/반도체", "사료/물류", "기타"]
EQUIPMENT_TYPES = ["Conveyor", "Lifter", "Diverter", "AGV", "Manual Port", "기타"]
