# 빠른 시작 — React 기본 화면

Node.js 22 이상, uv, 로컬 PostgreSQL이 필요하다. 저장소 루트에서:

```bash
uv sync --frozen
./run-platform.sh
```

화면은 http://127.0.0.1:8511, API는 같은 주소의 `/api`, 문서는 `/docs`.
이전 화면이 열려 있었다면 브라우저를 새로고침한다.

기존 관리자 계정은 그대로 사용한다. 빈 DB만 최초 관리자 이름·아이디·12자 이상 비밀번호를 등록한다. 프로젝트에서 견적·발주·부분 입고·FAT 재시험을 연결한다. 계정·권한 메뉴에서 역할과 프로젝트를 배정한다.
신규 실행은 표와 기준코드만 준비하며 가상 업무자료 생성·모델 학습을 자동 실행하지 않는다.

검증:

```bash
npm test --prefix client
npm run build --prefix client
.venv/bin/pytest
.venv/bin/python scripts/check_starter_kit.py
```

웹 진입점 테스트는 client/dist 빌드를 먼저 수행한다. pytest는 별도 `_test` DB의 스키마만 재생성한다.
설계 근거: [React 전환 ADR](adr/002-react-workspace.md).

## 프로젝트 자료실
프로젝트 코드 입력을 비우면 서버에서 자동 발급한다. 프로젝트 상세의 자료실에서 신규 문서 또는 새 개정을 등록한다. 추출은 서버에서 비동기로 수행한다. PDF 페이지·Excel 셀 위치를 확인하며 모든 항목을 검수 저장한 후 admin/manager가 승인한다. 승인된 현행 자료는 키워드 검색, 승인 버전은 AI Ready JSON 내보내기가 가능하다. 샘플 자료실: http://127.0.0.1:8511/projects/309?tab=documents (ACOS-QA100-001).

## 독립 문서 워커와 일괄 수집
`./run-platform.sh`는 DB 준비 후 웹과 문서 워커를 별도 프로세스로 실행한다. 접속은 8511 하나다. 프로젝트 자료실의 **일괄 수집 시작**으로 최대 1,000개(파일당 20MB) 목록을 등록한다. 작업을 다시 열어 같은 파일을 선택하면 미수신 파일만 이어 올린다. 추출 완료 후 기존 검수·승인 흐름을 사용한다.

기존 서버를 종료한 뒤 표준 실행기를 실행한다. 운영에서는 `ACOS_AUTO_INIT_DB=0`, `ACOS_CREATE_DATABASE=0`, `ACOS_EMBEDDED_WORKER=0`으로 두고 DB 초기화·웹·워커를 별도 작업으로 실행한다. S3·RDS 연결과 운영 조건은 [스펙 004](spec/004-cloud-local-foundation.md)를 따른다. 실제 클라우드 배포가 완료된 상태는 아니다.
