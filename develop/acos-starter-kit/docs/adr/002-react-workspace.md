# ADR 002 — React 업무 화면과 FastAPI 서비스 계층

2026-12-03 적용. ADR 001의 Streamlit 기본 화면 결정을 대체한다. 업무 계산·ML·DB는 유지한다.

## 참조와 선택

평창꽃순이김치 프로젝트의 실제 `client/package.json`, `client/src/App.jsx`, `components/Layout.jsx`, `server/package.json`을 확인했다. 최신 구현은 React 19 + Vite + React Router 클라이언트와 Express API/SQLite 분리 구조다. 이전 8000번 HTML 앱과 최신 React 구현을 구분한다.

아코스에는 React + TypeScript + Vite, 그룹별 메뉴와 URL 라우팅, 공통 화면 컴포넌트, API 호출 계층을 적용했다. Python 기반 견적 계산과 ML을 재작성할 이유가 없으므로 API는 FastAPI, DB는 PostgreSQL을 유지했다. 참조 앱의 계정 선택 방식 대신 기존 로그인·역할·프로젝트 접근 제어를 유지한다. 다른 회사의 업무 데이터와 소스는 복사하지 않았다.

```mermaid
flowchart LR
    Browser[React · TypeScript 화면] -->|동일 출처 /api · Bearer| API[FastAPI 인증 · 역할 · 프로젝트 범위]
    API --> Operations[프로젝트 · 구매 · FAT 서비스]
    API --> Quote[견적 · 계산 · Excel]
    API --> ML[기존 원가 · 납기 ML]
    Operations --> DB[(PostgreSQL)]
    Quote --> DB
    ML --> DB
    Static[app.web 정적 파일 · URL 진입점] --> Browser
```

## 구현 경계

- `client/src/App.tsx`: 로그인, 공통 레이아웃, 역할별 메뉴와 라우팅.
- `client/src/api.ts`: 요청마다 Bearer 전달, 만료 시 로그인 복귀, 서버 검증 오류 표시.
- `client/src/components/common.tsx`: 표·페이지 이동·입력·모달·조회 상태.
- `client/src/pages/operations.tsx`: 실제 데이터 현황, 프로젝트, 발주·분할 입고·LOT, FAT·재시험·이력.
- `client/src/pages/business.tsx`: 견적 편집·예측·확정·개정·Excel, 손익, 모델 학습, 계정·권한·감사.
- `app/web.py`: 빌드된 정적 파일과 기존 API를 동일 출처에서 제공. 허용한 화면 경로만 HTML을 제공하며 API 오류는 HTML로 감추지 않는다.
- `run-platform.sh`: React 빌드 후 127.0.0.1:8511 단일 서버 실행. `/api`도 같은 포트.
- 이전 Streamlit 실행 스크립트·화면·전용 테스트·의존성은 사용자 요청으로 제거했다.

## 보존과 현재 범위

DB 구조·개발 자료·계정·해시 비밀번호·기존 세션을 재설정하지 않는다. 사용자 지정 관리자 계정은 유지하며 비밀번호를 코드나 가이드에 기록하지 않는다. 테스트는 별도 `_test` DB만 초기화한다.

React에는 운영과 견적의 주 경로를 이관했다. 구매 BOM/실적 Excel 일괄 적재, 세부 모델 전문가 변수 및 기준정보 편집, 기존 견적의 세부 영향요인·유사사례 탐색은 기존 API는 유지하되 React 화면 이관이 필요하다. 이들 고급 화면의 React 이관은 후속 범위다. 기존 API는 유지한다. RAG·MES/PDM·PLC 연계는 아직 구현하지 않았다.

## 보안과 운영

토큰은 브라우저 탭의 sessionStorage에 저장하며 API는 기존 8시간 세션·역할·프로젝트 범위를 검사한다. 비밀번호나 제공자 키는 번들에 포함하지 않는다. 브라우저 입력을 원시 HTML로 렌더링하지 않는다. Vite 개발 시 `/api` 프록시, 기본 실행은 빌드 산출물을 같은 서버에서 제공한다. 로컬 사용 범위이며 외부 운영은 HTTPS와 배포 환경 설정이 추가로 필요하다.

## UI 방향

네이비 고정 메뉴, 청록 주요 동작, 밝은 배경, 프로젝트별 상세 탭, 한국어 업무 표와 상태 배지. 실제 데이터가 없으면 빈 상태를 표시한다. KPI 목표와 실적을 구분하고 가상 학습 성능을 실제 달성률로 표시하지 않는다. 모바일 메뉴·가로 스크롤 표·네이티브 dialog·키보드 포커스를 제공한다.
