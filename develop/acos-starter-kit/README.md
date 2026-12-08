> 현재 실행 앱은 React·TypeScript·FastAPI이며 http://127.0.0.1:8511 하나만 사용합니다. 이전 Streamlit 앱은 사용자 요청으로 제거했습니다. 과거 구현·검증 기록은 현재 실행 안내가 아닙니다.

# 아코스 제조 AI 플랫폼 스타터킷

SF26179533의 React·FastAPI 앱을 개발한다. 원본 참고킷은 보존하고 아코스용 규칙·명령을 새로 구성했다.
[가이드](docs/guide.md), [빠른 시작](docs/quickstart.md), [구현 스펙](docs/spec/001-project-operations.md), [백로그](docs/backlog.md), [검증 결과](docs/validation.md)를 읽는다.

실행 앱은 저장소 루트 `app/`에 있다. backend/frontend 폴더는 역할별 지침이다.
`.claude/commands`는 작업 프롬프트이며 루트 설정을 덮어쓰거나 자동 배포하지 않는다.
합성 CAD 샘플, 타사업 화면 ID, 타사업 검증 결과는 아코스 킷에 복사하지 않았다.

다음 단계 구현: [계정·프로젝트 권한과 UI 스펙](docs/spec/002-access-and-workspace.md), [메뉴 구조도](docs/menu-map.md). 첫 접속 시 관리자 계정을 직접 등록하며 기본 비밀번호는 없다.

현재 구조와 이관 범위: [React 전환 ADR](docs/adr/002-react-workspace.md).
