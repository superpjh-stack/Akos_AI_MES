"""농협사료 AGV 건을 실제 프로젝트 1호로 개발 DB에 넣는다.

    .venv/bin/python -m scripts.seed_nonghyup

data/real/에 아코스 원본(구매BOM, 실행 품의)이 있어야 한다. 견적서는 PDF라 자동으로 읽지 않고,
tests/nonghyup.py에 옮겨 적은 내역으로 표준 적재 양식(data/real/농협사료_표준적재.xlsx)을 만들어 넣는다.
"""

from sqlalchemy import select

from app import config
from app.db.models import Project
from app.db.session import init_db, session_scope
from app.ingest import standard
from app.ingest.acos_bom import load_bom
from app.ingest.acos_budget import load_budget
from tests import nonghyup

SHEET_MAP = {"벌크이송용": 1, "지대 이송용": 2, "마이크로도징": 3}


def main() -> None:
    init_db()
    book = nonghyup.standard_book()
    config.DATA_REAL_DIR.mkdir(parents=True, exist_ok=True)
    (config.DATA_REAL_DIR / "농협사료_표준적재.xlsx").write_bytes(book)
    with session_scope() as session:
        result = standard.load(session, book, overwrite=True)
        project = session.scalar(select(Project).where(Project.project_code == nonghyup.PROJECT_CODE))
        counts = load_bom(session, project, config.DATA_REAL_DIR / "농협사료_구매BOM.xlsx", SHEET_MAP)
        budget = load_budget(session, project, config.DATA_REAL_DIR / "농협사료_실행품의.xls")
        print(f"적재: {project.project_code} {project.name}, 경고 {len(result.warnings)}건")
        print(f"  견적금액 {project.quotes[0].total_amount:,}원, 견적 내역 {len(project.quotes[0].lines)}줄")
        print(f"  BOM {counts} 합 {sum(counts.values())}행")
        print(f"  실행예산 제조 직접비 계 {budget.direct_cost_total:,}원")


if __name__ == "__main__":
    main()
