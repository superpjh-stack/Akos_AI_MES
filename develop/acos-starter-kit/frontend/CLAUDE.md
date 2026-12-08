# 화면 구현 지침

화면은 `client/src`의 React + TypeScript만 사용한다. 이전 Streamlit 화면은 제거했다.
공통 레이아웃·라우트는 App.tsx, 업무 페이지는 pages/, 공통 표·폼·모달은 components/에 둔다.
`api.ts`를 통해 기존 `/api`를 호출한다. 화면에서 DB에 접근하지 않는다.
역할별 메뉴는 편의를 위한 것으로 최종 권한은 서버에서 검사한다. 토큰·비밀번호를 로그나 URL로 남기지 않는다.
실제/가상 자료·목표/실적·규칙 판단/ML 예측을 구분한다. 가짜 그래프나 KPI를 만들지 않는다.
조회·저장·오류·빈 상태와 모바일 가로 표, 키보드 포커스를 검증한다. 사용자 입력을 HTML로 직접 렌더링하지 않는다.
변경 검증: npm test --prefix client, npm run build --prefix client. API 변경 시 기존 pytest도 수행한다.
