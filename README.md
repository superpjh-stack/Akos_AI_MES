# 아코스 제조 AI 플랫폼

React·TypeScript·Vite 화면과 FastAPI·PostgreSQL·견적 AI를 사용하는 단일 앱입니다.

**운영 현황** [http://127.0.0.1:8511](http://127.0.0.1:8511) · **생산현황분석** [http://127.0.0.1:8511/dashboard/production](http://127.0.0.1:8511/dashboard/production)

```bash
uv sync --frozen
./run-platform.sh
```

Node.js 22 이상과 로컬 PostgreSQL이 필요합니다. 화면과 `/api`는 같은 포트를 사용합니다. 기존 관리자 계정과 업무자료를 그대로 사용하며, 빈 DB만 최초 관리자 등록을 진행합니다. 시작 시 가상자료 생성·모델 학습은 하지 않습니다.

- 프로젝트 코드 자동 발급, 프로젝트 자료실·원본/개정 보관·추출·검수·승인·AI Ready JSON
- 운영 현황, 프로젝트, 견적 편집·AI 예측·확정·Excel 출력
- 구매·분할 입고·LOT, FAT·재시험, 손익, 모델 학습
- 계정·프로젝트 권한, 보안 이력
- 사업계획서 10개 업무 그룹의 44개 화면. 공정 계획·실적, 설비 관측, 품질기준, 데이터 조회·출력, 근거 기반 질의, KPI 목표 이력
- 메뉴·딥링크에서 권한을 적용하고 필터 조건은 URL에 유지합니다. 기존 프로젝트·견적 상세, 모델, 구매, FAT, 계정 및 보안 이력 주소도 사용할 수 있습니다.

이전 Streamlit 앱과 실행 스크립트는 제거했습니다. 기존 고급 일괄 적재·전문가 변수 편집 API는 보존하며 해당 React 화면은 후속 개발 범위입니다. Agent 지원 질문은 권한이 있는 원자료를 구조화해 조회합니다. 생성 모델, RAG, MES/PDM, PLC, 외부 메시지 발송은 연결되지 않았습니다.

현재 가상 학습 결과는 사업 성능 달성을 의미하지 않습니다. 실제 성능은 정산 원가와 실제 납기 등 정답 자료를 확보한 뒤 검증합니다.

- [빠른 시작](develop/acos-starter-kit/docs/quickstart.md)
- [아코스 개발 가이드](develop/아코스AI_바이브코딩_가이드.md)
- [시스템 아키텍처](develop/acos-starter-kit/docs/adr/002-react-workspace.md)
- [기본 기능 검증 기록](develop/acos-starter-kit/docs/validation.md)
- [사업계획서 44개 화면 검증표](docs/검증/2026-12-05-business-plan-screens.md)

검증은 `npm test --prefix client`, `npm run build --prefix client`, `.venv/bin/python -m pytest`, `.venv/bin/python scripts/check_starter_kit.py` 순서로 실행합니다. pytest는 별도 `_test` DB만 초기화합니다.

Docker 구성도 웹 포트 하나만 공개합니다. 로컬 실행과 동시에 기동하지 않습니다. `docker compose up --build`는 Docker가 실행 중일 때 사용할 수 있으며, 이번 정리에서 컨테이너 기동은 검증하지 않았습니다.

자료실: 프로젝트 상세 → 자료실 → 파일 업로드 → 추출 완료 후 항목별 원본 대조 → 검수 저장 → 관리자/PM 승인. 승인된 현행 자료만 키워드 검색에 나타납니다. 스캔 OCR과 프로젝트 내 AI 의미 검색을 지원합니다. 상시 벡터 색인과 LLM 답변은 후속입니다. 원본 파일은 `data/documents`에 비공개 보관하며 DB와 함께 백업해야 합니다. [자료실 사용·설계](develop/acos-starter-kit/docs/spec/003-project-library.md).

클라우드 운영 대비 로컬 수집 기반을 추가했습니다. 프로젝트 자료실 → **일괄 수집 작업**에서 목록을 등록하고, 파일별 진행 상태를 확인하거나 미수신 파일을 이어 올릴 수 있습니다. 현재 작업당 1,000개·파일당 20MB이며 10TB 처리량 검증은 후속입니다.

표준 실행기는 웹·워커를 별도 프로세스로 실행합니다. DB 준비 후 워커만 별도로 실행하려면 `.venv/bin/python -m app.documents.worker`를 사용합니다. 기존 파일은 로컬에 유지하며 S3 저장소 어댑터는 환경변수로 명시적으로 선택합니다. [로컬·클라우드 구성과 구현 범위](develop/acos-starter-kit/docs/spec/004-cloud-local-foundation.md). 실제 AWS 배포·상시 벡터 색인·LLM 답변은 아직 연결하지 않았습니다. OCR·의미 검색은 아래 로컬 문서 AI 안내를 참고하세요.


## PostgreSQL 데이터 영속 저장과 복구

실행 구조는 React → FastAPI → PostgreSQL입니다. 로컬 기본 DB는 `localhost:5432/acos_estimate`이며 샘플도 동일 DB에 `is_synthetic=true`로 저장됩니다. 화면 필터 때문에 보이지 않는 데이터와 실제 삭제는 다릅니다. SQLite·메모리 DB는 허용하지 않습니다. 개발 서버 재시작 시 데이터를 재생성하거나 초기화하지 않고 추가 마이그레이션만 적용합니다.

`run-platform.sh`와 `python -m app.local_runtime`는 **기존 DB가 있으면 마이그레이션 전에 자동 백업**합니다. 백업 실패 시 시작을 중단해 오류를 확인할 수 있습니다. PostgreSQL 서버와 호환되는 `pg_dump`, `pg_restore`가 PATH에 필요합니다. `ACOS_BACKUP_DIR`로 백업 디렉터리를 바꿀 수 있습니다. `ACOS_BACKUP_ON_START=0`은 백업을 생략하는 일회성/테스트 실행에만 사용하세요. 실행 중 변경분은 수동 백업 또는 별도 주기 백업이 필요합니다.

```bash
# DB와 로컬 문서 원본·모델 파일 백업. 기존 백업은 삭제하지 않습니다.
.venv/bin/python -m app.db.backup backup
# 파일 무결성 확인 + 새 DB에 복구 + 모든 테이블 건수 비교
.venv/bin/python -m app.db.backup verify backups/<백업폴더> --database acos_restore_check_새이름
```

백업에는 PostgreSQL custom dump, `documents/`, `models/`, SHA-256과 테이블별 건수가 들어 있는 `manifest.json`이 포함됩니다. DB는 동일 시점 스냅샷이며 파일은 별도 복사이므로, 문서·모델과의 일관성이 필요한 백업은 업로드·학습·파일 쓰기를 중단한 상태에서 실행하세요. S3 저장소는 별도 버전 관리·백업이 필요하며 이 도구는 로컬 저장소만 지원합니다. 백업은 개인정보를 포함할 수 있어 Git과 Docker 빌드에서 제외합니다. 로컬 디스크 장애에 대비하려면 백업 폴더를 별도 디스크나 보호된 외부 저장소에도 복제하세요.

복구 검증은 **존재하지 않는 새 DB에만** 가능합니다. 운영 DB 덮어쓰기·삭제는 수행하지 않으며 검증 DB도 남겨 둡니다. 실제 복구 시 서버와 워커를 중지하고, 검증된 새 DB로 `ACOS_DATABASE_URL`을 변경하세요. 문서 파일은 새 디렉터리에 복사 후 `ACOS_DOCUMENT_DIR`를 지정하고, 모델 파일은 기존 `data/models`를 별도 보관한 후 백업의 `models`로 복원합니다. DB만 복구하면 연결된 문서 원본·모델 파일은 복구되지 않습니다. 기존 DB와 파일은 검증이 끝날 때까지 보관하세요.

### Docker 저장소

Docker의 DB는 로컬 Homebrew PostgreSQL과 **별개의 DB**입니다. Docker로 전환하려면 위 백업을 컨테이너 DB에 복원해야 합니다. 빈 Docker DB를 기존 데이터가 삭제된 것으로 오인해 샘플을 다시 생성하지 마세요.

```bash
# 기존 기본 볼륨 이름을 유지합니다. 이미 있으면 그대로 사용합니다.
docker volume create acosaiml_dbdata
docker compose up --build -d
```

`dbdata`는 명시적 외부 볼륨 `acosaiml_dbdata`를 사용합니다. 따라서 폴더명/Compose 프로젝트명이 바뀌어도 같은 볼륨을 사용하고 `docker compose down -v`로 삭제되지 않습니다. 기존에 다른 이름의 볼륨을 사용했다면 `ACOS_DB_VOLUME`을 그 이름으로 지정하세요. `docker volume rm`, 사용하지 않는 볼륨 정리, Docker 초기화는 여전히 데이터를 삭제할 수 있으므로 백업이 필요합니다. 문서·모델은 `./data:/app/data`에 영속 보관하며 프로젝트 이동 시 함께 옮겨야 합니다. 컨테이너 실행은 `app.local_runtime`을 사용하지 않으므로 시작 전 자동 백업 대상이 아니며, 별도 PostgreSQL 백업 작업을 구성해야 합니다.

### 로컬 문서 OCR·AI 분류·의미 검색

프로젝트 자료실에서 `검색 방식 → AI 의미 검색`, 문서 검수창에서
`본문으로 분류 추천`을 사용합니다. 문서를 외부 AI API로 전송하지 않습니다.
모델은 최초 설치 시 공식 Hugging Face 저장소에서 내려받고, 서비스 실행 중에는
로컬 모델만 읽습니다. Docker에서도 별도로 모델을 설치하고 `data/models`를 보존해야 합니다.

```sh
# macOS OCR 엔진 (한국어·영어)
brew install tesseract tesseract-lang poppler
# Python 의존성 및 다국어 모델
uv sync
HF_HUB_DISABLE_XET=1 uv run python -m app.documents.intelligence
```

- 스캔 PDF의 텍스트 없는 페이지와 PNG/JPG를 OCR 처리합니다. CAD 도면 구조 해석은 포함하지 않습니다.
- 기존 추출 실패 자료는 검수창의 재처리 기능을 사용합니다. 자동 승인하지 않습니다.
- OCR 수치·단위·표 구조는 원본과 대조해야 합니다. 40MP 이미지, 300페이지 PDF,
  문서당 2,000항목·100만 글자 제한과 전체 추출 240초 제한이 적용됩니다.
- 본문 분류는 다국어 임베딩과 분류 설명의 유사도를 비교하는 추천입니다.
  최대 40개 구간을 문서 전체에서 표본 추출합니다. 유사도는 정확도 확률이 아닙니다.
  적용은 권한 있는 담당자가 승인 이력이 없는 단일 개정 문서에만 할 수 있습니다.
- 의미 검색은 선택한 프로젝트의 검수 완료된 현행 승인본을 대상으로 합니다.
  원문의 검수 수정사항을 반영하고, 철회·미승인·미래 적용본은 검색에서 제외합니다.
  최대 10,000개 본문 구간을 비교하며 결과는 유사도 순으로 최대 30건입니다.
  현재는 요청 시 임베딩을 계산하므로 대규모 자료용 상시 벡터 색인은 후속 확장 대상입니다.
- 근거는 원본 개정·페이지/시트·항목 위치로 연결됩니다. 생성형 답변은 포함하지 않습니다.

### 프로젝트 연계·기준정보 테스트 샘플

로컬 개발 DB에서 다음 명령으로 가상 샘플을 추가할 수 있습니다. 기존 데이터는 삭제하지 않으며, 같은 배치를 다시 실행하면 사용자가 수정한 데이터를 유지합니다.

```bash
.venv/bin/python -m scripts.seed_document_library_demo
.venv/bin/python -m scripts.seed_linked_projects_demo
.venv/bin/python -m scripts.seed_master_demo
.venv/bin/python -m app.db.backup backup
```

- 문서 체험: 3개 프로젝트, 15개 자료·18개 버전. 현행 승인 자료 검색과 미승인 스캔 검수를 체험합니다.
- 업무 연계: 10개 프로젝트의 확정 견적·수주 예산·BOM·발주·입고·공정 투입·FAT·정산과 문서 30개를 연결합니다.
- 기준정보: 코드 30건, 품질기준 34개 개정, 작업표준 13개 개정과 원본 10개. 업무 연계 샘플을 먼저 생성해야 합니다.
- 기준정보 화면의 자료 범위를 `전체 · 테스트 기준 포함`으로 선택합니다. 코드는 `SAMPLE-MASTER-`, 연계 프로젝트는 `SAMPLE-FLOW-`로 시작합니다.

데이터 조회의 AI 검색은 현행 승인 원문을 의미·키워드·중량 조건으로 정렬하고 출처와 발췌 저장을 제공합니다. 검색 적합도는 정확도 확률이 아니며, 생성형 답변이 아닌 원문 검색입니다. 로컬 문서 AI 모델 설치가 필요합니다.

Git에는 샘플 생성 스크립트만 포함됩니다. 생성된 PostgreSQL 레코드·문서 원본·모델·계정 비밀번호는 Git 푸시로 이전되지 않습니다. VPS 이관 시 기존 서버 데이터를 먼저 백업하고 대상 DB와 파일 저장소를 확인해야 합니다.
