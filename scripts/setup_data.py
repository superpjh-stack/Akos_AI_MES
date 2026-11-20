"""처음 한 번 돌리는 준비 작업. 이미 된 것은 건너뛴다.

    .venv/bin/python -m scripts.setup_data

1) DB와 표 만들기  2) 가상 프로젝트 300건(없을 때만)  3) 농협사료 건 적재(data/real/에 원본이 있고 아직 없을 때만)
4) 모델 학습(운영 모델이 없을 때만)
"""

import warnings

from sqlalchemy import select

from app import config
from app.db.models import Project
from app.db.session import init_db, session_scope
from app.ml import train
from app.synth.generate import count_synthetic, load_synthetic

REAL_FILES = ["농협사료_구매BOM.xlsx", "농협사료_실행품의.xls"]


def main() -> None:
    warnings.filterwarnings("ignore")
    init_db()
    print("1) DB 준비됨:", config.DATABASE_URL)
    with session_scope() as s:
        if count_synthetic(s) == 0:
            print(f"2) 가상 프로젝트 {load_synthetic(s)}건을 만들었습니다 (모두 '가상' 표시).")
        else:
            print(f"2) 가상 프로젝트 {count_synthetic(s)}건이 이미 있습니다.")
    with session_scope() as s:
        exists = s.scalar(select(Project.id).where(Project.project_code == "RBTS-PN-26-003"))
    if exists:
        print("3) 농협사료 건이 이미 있습니다.")
    elif all((config.DATA_REAL_DIR / f).exists() for f in REAL_FILES):
        from scripts.seed_nonghyup import main as seed

        print("3) 농협사료 건을 적재합니다.")
        seed()
    else:
        print("3) data/real/에 아코스 원본 파일이 없어 농협사료 건은 건너뜁니다.")
    with session_scope() as s:
        mv = train.active_model(s)
        if mv is None:
            mv = train.train(s)
            print(f"4) 모델 v{mv.version}을 학습했습니다 ({mv.data_stage} 단계, 실제 {mv.n_real}건 / 가상 {mv.n_synthetic}건).")
        else:
            print(f"4) 운영 모델 v{mv.version}이 이미 있습니다 ({mv.data_stage} 단계).")


if __name__ == "__main__":
    main()
