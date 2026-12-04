# 사업계획서 44개 화면 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 승인된 사업계획서 메뉴 10개·하위 화면 44개를 업무별 조회·입력·분석 기능과 함께 기존 로컬 앱에 구현한다.

**Architecture:** 기존 React/FastAPI API를 유지하고 화면별 모듈과 `/api/workspace` 도메인 API를 추가한다. 기존 데이터 기반 기능을 먼저 완성하고 기준정보·공정·KPI·근거 조회를 독립적으로 검증 가능한 작업으로 확장한다. 메뉴 정본, 서버 권한, 프로젝트 범위, 근거 ID를 공유한다.

**Tech Stack:** 기존 React 19, TypeScript 5.9, Vite 8, FastAPI, SQLAlchemy, PostgreSQL, pytest, Vitest, openpyxl. 새 UI 프레임워크·차트 서비스·외부 LLM 의존성은 추가하지 않는다.

**Spec:** `docs/superpowers/specs/2026-12-05-business-plan-screens-design.md` (사용자 승인 완료).

## Global Constraints

- 기존 URL은 유지한다.
- 필터는 URL 쿼리에 유지한다.
- 날짜와 시간은 Asia/Seoul 기준으로 표기하고 저장 시 시간대가 있는 시각을 사용한다.
- 실제 0과 미수집을 구분한다.
- 가상 데이터는 기본 제외하고 사용자가 포함했을 때 화면·출력에 표시한다.
- 기존 테이블을 초기화하지 않는 추가 마이그레이션을 작성하고 스키마 버전을 관리한다.
- 테스트는 별도 `_test` DB를 사용하고 운영 DB를 초기화하지 않는다.
- 화면 전체를 일반적인 ‘준비 중’ 카드로 대체하지 않는다.
- 실설비 연결, MES/PLC 통신, 외부 LLM 호출, 외부 메시지 발송, AWS 배포는 별도 연결 작업이다.
- 현재 작업 트리에 기존 수정·미추적 파일이 많다. 작업 전 diff를 확인하고 자신이 변경한 부분만 스테이징한다. `git add .`, 전체 되돌리기, 운영 DB 테스트 초기화를 사용하지 않는다.
- 이 문서는 실행 계획이다. 체크되지 않은 작업, 작성된 예시 코드, 예상 결과는 구현·검증 완료를 뜻하지 않는다.

---

## 파일 구조와 실행 방법

| 경로 | 책임 |
|---|---|
| `client/src/navigation.ts` | 44개 화면 ID·명칭·경로·권한·그룹 정본 |
| `client/src/workspace/types.ts`, `client/src/workspace/api.ts` | 신규 응답 타입과 기존 인증 요청을 이용하는 클라이언트 |
| `client/src/components/workspace.tsx` | URL 필터, 지표, 표, 상태, SVG 차트와 원자료 |
| `client/src/pages/{dashboard,estimating,procurement,fat,process,system,master,data,agents,kpi}.tsx` | 업무별 화면 진입점; 400행을 넘기면 같은 이름의 디렉터리로 분할 |
| `app/api/workspace/{__init__,contracts,policy,master,process,procurement,fat,analytics,system,data,agents,kpi}.py` | 입력/응답 계약·권한·도메인 라우터 |
| `app/services/workspace/{__init__,metrics,master,process,procurement,fat,system,data,agents,kpi}.py` | 트랜잭션 내부 업무 검증·집계·근거 구성 |
| `app/db/workspace_models.py`, `app/db/migrations.py` | 명시적 도메인 모델과 버전별 추가 마이그레이션 |
| `tests/test_workspace_*.py`, `client/src/workspace/*.test.tsx` | 도메인 API·권한·UI 흐름 검증 |
| `docs/검증/2026-12-05-business-plan-screens.md` | 44개 화면별 검증 결과·외부 연계 상태 |

기존 파일의 연결 지점: `client/src/App.tsx` 메뉴/Routes, `client/src/style.css`, `client/src/api.ts` request, `app/api/main.py` 라우터 등록, `app/api/access.py` authorize, `app/services/auth.py` scoped_reads, `app/db/session.py` init_db, `app/web.py` UI_PATHS, `tests/conftest.py` 테스트 메타데이터 등록. 전체 파일 재작성 대신 필요한 연결을 추가한다.

독립 기능을 검토할 수 있도록 아래 13개 작업으로 나눈다. 실행은 작업 순서를 따른다. 마지막 단계에서만 전체 메뉴 완성을 선언한다. 중간 기능은 테스트 가능하되 미완성 화면을 완료된 메뉴로 공개하지 않는다. 사용자 실행 방식 선택 전 제품 코드를 작성하지 않는다.

## 공유 인터페이스

신규 API는 기존 `get_db`와 인증 dependency를 사용한다. 오류는 기존 `QuoteError(code,message,status)`로 반환한다. 업무 함수는 commit하지 않으며 요청 트랜잭션이 업무 변경과 감사를 함께 commit한다.

```python
# app/api/workspace/contracts.py
from datetime import date, datetime
from typing import Generic, TypeVar
from pydantic import BaseModel, Field

T = TypeVar('T')
class Filters(BaseModel):
    project_id: int | None = None
    start: date | None = None
    end: date | None = None
    include_synthetic: bool = False
    page: int = Field(1, ge=1)
    page_size: int = Field(25, ge=1, le=100)
class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int
class Evidence(BaseModel):
    kind: str
    id: int
    project_id: int | None
    label: str
    href: str
class Metric(BaseModel):
    key: str
    label: str
    value: float | None
    unit: str
    numerator: float | None = None
    denominator: float | None = None
    formula: str
    unavailable_reason: str | None = None
class SeriesPoint(BaseModel):
    label: str
    value: float | None
class Analysis(BaseModel):
    as_of: datetime
    filters: Filters
    metrics: list[Metric]
    series: dict[str, list[SeriesPoint]]
    missing_counts: dict[str, int]
    evidence: list[Evidence]
```

도메인별 필터는 Filters를 상속한다. `start > end`는 422, 존재하지 않는 정렬 필드는 422, 목록은 허용 열만 정렬한다. 페이지 크기는 최대 100, 출력은 최대 10,000행이며 초과 시 422와 범위 축소 안내를 반환한다. 파일 내 문자열의 `=,+,-,@` 시작은 스프레드시트 수식으로 실행되지 않게 처리한다.

## Task 1: 메뉴 정본·공통 화면 계약·직접 URL

**Files:** 생성 `client/src/navigation.ts`, `client/src/workspace/types.ts`, `client/src/workspace/api.ts`, `client/src/components/workspace.tsx`, `client/src/workspace/navigation.test.tsx`; 수정 `client/src/App.tsx`, `client/src/style.css`, `app/web.py`, `tests/test_web.py`.

**Interfaces:** `ScreenDefinition={id,label,path,roles,groupId}`; `navigation: MenuGroup[]`; `visibleNavigation(role: string): MenuGroup[]`; `WorkspaceFilters({value,onChange,onReset})`; `MetricCards({metrics: Metric[]})`; `DataChart({points: SeriesPoint[],unit:string})`. 타입의 필드는 위 서버 계약과 일치시킨다. 그룹과 화면 내용은 승인 명세 4절의 44행을 그대로 사용한다.

- [ ] 다음 실패 테스트를 작성하고 `npm test --prefix client -- src/workspace/navigation.test.tsx`로 확인한다.

```tsx
import { expect, it } from 'vitest';
import { navigation, visibleNavigation } from '../navigation';
it('preserves business-plan groups and unique destinations', () => {
  expect(navigation).toHaveLength(10);
  const screens = navigation.flatMap(g => g.items);
  expect(screens).toHaveLength(44);
  expect(new Set(screens.map(s => s.path)).size).toBe(44);
  expect(screens[0].label).toBe('생산현황분석');
  expect(screens.at(-1)?.label).toBe('KPI 관리');
  expect(visibleNavigation('viewer').flatMap(g => g.items)
    .some(s => s.id === 'S01')).toBe(false);
});
```

- [ ] 메뉴 정의를 작성한다. 다음 구조를 사용해 명세의 모든 행을 옮기고 `groupId`는 D,Q,P,F,O,S,M,T,A,K로 고정한다.

```ts
export type ScreenDefinition = {
  id: string; label: string; path: string; roles: string[]; groupId: string;
};
export type MenuGroup = { id: string; label: string; items: ScreenDefinition[] };
export const visibleNavigation = (role: string): MenuGroup[] => navigation
  .map(g => ({ ...g, items: g.items.filter(s => s.roles.includes(role)) }))
  .filter(g => g.items.length > 0);
```

- [ ] 인증 요청은 기존 `request`를 사용한다. URLSearchParams로 날짜/프로젝트/페이지를 직렬화한다. null 지표는 ‘미수집’ 또는 산출 불가 이유를 표시하고 실제 0은 0으로 표시한다. 차트 옆 원자료 표를 제공한다.
- [ ] 접이식 그룹은 버튼의 `aria-expanded`를 사용한다. 현재 URL의 그룹을 펼친다. Escape로 모바일 서랍을 닫고 트리거에 포커스를 돌린다. 새 페이지가 완성될 때 해당 route element를 등록한다.
- [ ] `app/web.py`에 명세 경로를 명시적으로 등록한다. `/api/not-a-route`는 계속 404여야 한다. `tests/test_web.py`의 테스트에 44개 경로의 HTML·no-store 응답을 추가한다.
- [ ] 위 Vitest와 `.venv/bin/pytest tests/test_web.py -q`, `npm run build --prefix client`를 통과시킨다. 메뉴 계약·공통 컴포넌트 변경만 커밋한다.

## Task 2: 신규 API 권한과 추가 마이그레이션 기반

**Files:** 생성 `app/api/workspace/__init__.py`, `contracts.py`, `policy.py`, `app/services/workspace/__init__.py`, `app/db/workspace_models.py`, `app/db/migrations.py`, `tests/test_workspace_policy.py`, `tests/test_workspace_migrations.py`; 수정 `app/api/main.py`, `app/api/access.py`, `app/services/auth.py`, `app/db/session.py`, `tests/conftest.py`.

**Interfaces:** `require_area(db: Session, area: str, write: bool) -> None`; `require_project` 기존 함수 재사용; `apply_migrations(engine: Engine) -> None`. 다음 작업은 Base에 등록된 도메인 테이블과 이 권한 함수를 사용한다.

- [ ] `test_workspace_policy.py`에 조회자 설정 변경 403, 비로그인 401, 견적 미허용 역할의 원가 집계 403, 다른 프로젝트 직접 ID 403, 다른 프로젝트 목록 미노출 사례를 추가한다. 기존 `tests/test_access.py`의 사용자/프로젝트 배정 생성 방식을 재사용한다.
- [ ] `policy.py`의 명시적 권한 표를 구현한다. 조회는 배정 범위, 쓰기는 아래 집합이며 `admin`은 허용한다. 등록되지 않은 area는 기본 거부한다.

```python
WRITE_ROLES = {
    'process': {'manager'}, 'purchase': {'manager', 'buyer'},
    'fat': {'manager', 'quality'}, 'quotes': {'manager', 'estimator'},
    'master': set(), 'system': set(), 'kpi-settings': set(), 'training': set(),
    'decisions': {'manager'},
    'questions': {'manager', 'estimator', 'buyer', 'quality', 'viewer'},
}
```

- [ ] 신규 프로젝트 모델을 auth의 scoped_reads에 추가하는 단일 등록 목록을 만든다. 설비 관측·알람에도 project_id를 둔다. 집계에서 원시 SQL로 범위를 우회하지 않는다. 클라이언트가 보낸 actor는 무시하고 principal로 기록한다.
- [ ] `WorkspaceSchemaVersion(version PK, applied_at)`을 정의한다. PostgreSQL 트랜잭션 advisory lock으로 동시 마이그레이션을 직렬화하고 새 테이블을 만든 후 버전을 기록한다. 기존 테이블 변경은 명시적 ALTER와 검사로 적용한다. `create_all`만으로 기존 열 변경을 처리하지 않는다.

```python
# tests/test_workspace_migrations.py
from sqlalchemy import text
from app.db.migrations import apply_migrations
def test_migrations_are_repeatable(engine):
    apply_migrations(engine)
    apply_migrations(engine)
    with engine.connect() as conn:
        versions = conn.execute(text('select version from workspace_schema_version')).scalars().all()
    assert len(versions) == len(set(versions))
    assert versions
```

- [ ] 기존 프로젝트 행을 생성한 상태에서도 마이그레이션 후 행·키·값이 유지되는 테스트를 추가한다. 새 모델을 앱 초기화와 테스트 Base 생성 전에 import한다.
- [ ] `.venv/bin/pytest tests/test_workspace_policy.py tests/test_workspace_migrations.py tests/test_access.py -q` 통과 후 신규 파일과 연결 부분만 커밋한다.

## Task 3: 기준정보 3개 화면과 버전 관리

**Files:** 생성 `app/api/workspace/master.py`, `app/services/workspace/master.py`, `client/src/pages/master.tsx`, `tests/test_workspace_master.py`, `client/src/workspace/master.test.tsx`; 수정 모델·마이그레이션·라우터 등록.

**Interfaces:** `/api/workspace/master/{codes,quality,standards}` GET/POST, `/{id}` PUT, `/{id}/deactivate` POST, standards `/{id}/approve` POST. `QualityStandard`, `WorkStandard`, `MasterCode`는 개별 SQLAlchemy 모델이다.

- [ ] 코드 중복 409, 하한>상한 422, 버전 충돌 409, 관리자 외 수정 403 테스트를 먼저 작성한다.

```python
def test_quality_rejects_inverted_limits(client):
    r = client.post('/api/workspace/master/quality', json={
        'code': 'CURRENT', 'name': '용접전류', 'unit': 'A',
        'lower': 120, 'upper': 100, 'valid_from': '2026-12-05'})
    assert r.status_code == 422
```

- [ ] 품질기준은 code/name/product_code/unit/lower/upper/judgment_type/valid_from/valid_to/revision/approved_by/active, 표준은 code/process_code/product_code/ordered_steps/document_version_id/revision/status/effective_on, 코드는 group/code/label/specification/unit/active 필드를 정의한다. `ordered_steps`만 순서가 있는 구조화 JSON 목록으로 저장한다.
- [ ] PUT은 요청 version과 저장 version이 다르면 409를 반환한다. 승인된 기준·표준을 바꾸면 새 revision을 만들고 과거 참조는 보존한다. 기존 `/api/codes` 계약은 변경하지 않고 신규 코드 연결을 별도 어댑터로 제공한다.

```python
if payload.version != row.version:
    raise QuoteError('version_conflict', '다른 사용자가 수정했습니다. 다시 조회하세요.', 409)
```

- [ ] M01은 허용범위와 개정 이력, M02는 단계 편집·첨부 근거·승인, M03은 코드 종류별 표·비활성 폼을 제공한다. 승인 후 기존 버전이 보존되는 UI 테스트를 추가한다.
- [ ] `.venv/bin/pytest tests/test_workspace_master.py -q`와 `npm test --prefix client -- src/workspace/master.test.tsx` 통과 후 커밋한다.

## Task 4: 공정계획·실적·자재 투입·조건·이력 5개 화면

**Files:** 생성 `app/api/workspace/process.py`, `app/services/workspace/process.py`, `client/src/pages/process.tsx`, `tests/test_workspace_process.py`, `client/src/workspace/process.test.tsx`; 수정 모델·마이그레이션·auth 범위 목록.

**Interfaces:** `/api/workspace/process/{plans,results,conditions,material-usages}` GET/POST 및 `/{id}` PUT와 `/{id}/cancel` POST. `/process/history` GET. 관측 조회는 Task 5 API를 연결한다.

- [ ] 다음 API 시나리오를 실패 테스트로 작성한다. POST plan 필드는 project_id/process_code/planned_quantity/unit/planned_hours/due_on/approved, result 필드는 plan_id/project_id/process_code/quantity/unit/hours/started_at/ended_at/is_rework다.

```python
from tests.test_platform import new_project
def test_reversed_work_times_are_rejected(client):
    pid = new_project(client)
    r = client.post('/api/workspace/process/results', json={
        'project_id': pid, 'process_code': 'ASSEMBLY', 'quantity': 1,
        'unit': 'EA', 'hours': 1, 'is_rework': False,
        'started_at': '2026-12-05T12:00:00+09:00',
        'ended_at': '2026-12-05T11:00:00+09:00'})
    assert r.status_code == 422
```

- [ ] WorkPlan/ProcessResult/MaterialUsage/WorkCondition 모델을 만든다. 필수 양수 quantity, hours>=0, 종료>=시작을 검사한다. MaterialUsage는 receipt_id/result_id/project_id/quantity/unit으로 입고 LOT와 연결하며 잔여량을 잠금 검사한다. 조건은 parameter/value/unit/lower/upper/revision/standard_id를 가진다.
- [ ] 초과 자재 사용 409, 타 프로젝트 계획·입고 참조 403, 취소 이력 보존, 동시 version 충돌 409를 검증한다. 작업자·설비·부품 코드 필터를 제공한다.
- [ ] O01 계획/실적 편집, O03 조건 비교·개정, O04 시간순 이력과 LOT 이동, O05 공수/재작업/리드타임 비교를 전용 구성으로 작성한다. O02는 관측 API 완성 후 연결한다.
- [ ] 테스트 명령 `.venv/bin/pytest tests/test_workspace_process.py -q`, `npm test --prefix client -- src/workspace/process.test.tsx`; 성공 후 커밋한다.

## Task 5: 설비 관측·알람 및 FAT 5개 화면

**Files:** 생성 `app/api/workspace/fat.py`, `app/services/workspace/fat.py`, `client/src/pages/fat.tsx`, `tests/test_workspace_fat.py`, `client/src/workspace/fat.test.tsx`; 수정 process.tsx·모델·마이그레이션.

**Interfaces:** `/api/workspace/equipment/observations` GET/POST, `/api/workspace/fat/alarms` GET/POST, `/fat/alarms/import` POST, `/fat/prechecks` GET/POST, `/fat/prechecks/{id}` PUT. 반복 FAIL 집계는 Task 7 분석 API. F01은 기존 `/api/platform/fat-results` 및 프로젝트 FAT API를 사용한다.

- [ ] 미래 관측 시각 422, 타 프로젝트 설비 참조 403, 반복 알람의 source/event_key 중복 409, 업로드 일부 행 오류 시 전부 rollback을 테스트한다.

```python
def test_alarm_end_before_start_is_rejected(client):
    r = client.post('/api/workspace/fat/alarms', json={
        'project_id': 1, 'equipment_code': 'CNC-01', 'code': 'IO-01',
        'severity': 'warning', 'source': 'manual', 'event_key': 'evt-1',
        'occurred_at': '2026-12-05T10:00:00+09:00',
        'cleared_at': '2026-12-05T09:00:00+09:00'})
    assert r.status_code == 422
```

- [ ] EquipmentObservation는 project_id/equipment_code/observed_at/state/source를 갖는다. AlarmEvent는 위 입력과 message를 저장한다. 수동 입력/파일 적재를 실시간 수집과 구분한다. 최근 관측 5분 초과는 stale로 응답하고 화면에 마지막 관측 시각을 표시한다.
- [ ] CSV 업로드는 UTF-8, 최대 5MB·10,000행, 필수 열 검증, 시각/상태/코드 검증, 행 번호별 오류를 적용한다. 네트워크 장비 접속은 하지 않는다.
- [ ] Precheck는 project_id/item/standard_revision_id/source_fat_id/assignee/status/checked_at/note를 가진다. 유사 시험항목 실패와 승인 기준으로 후보를 만들고 사용자가 체크리스트로 저장한다. 기준 없는 추천은 만들지 않는다.
- [ ] F01 기록·재시험, F02 파레토·실패 이력, F03 이벤트 타임라인·적재 오류, F04 체크리스트를 구현한다. F05는 Task 12 공통 질의 기능에 FAT 근거를 연결한다. O02는 관측 타임라인을 사용한다.
- [ ] `.venv/bin/pytest tests/test_workspace_fat.py tests/test_platform.py -q`와 해당 UI 테스트 후 커밋한다.

## Task 6: 구매조달 5개 화면

**Files:** 생성 `app/api/workspace/procurement.py`, `app/services/workspace/procurement.py`, `client/src/pages/procurement.tsx`, `tests/test_workspace_procurement.py`, `client/src/workspace/procurement.test.tsx`; 수정 모델·마이그레이션.

**Interfaces:** 기존 구매/입고 API 유지. 신규 `/api/workspace/procurement/material-history`, `/risks` GET, `/substitutes` GET/POST, `/substitutes/{id}` PUT, `/orders/{id}` PUT, `/orders/{id}/cancel` POST.

- [ ] 부분입고 뒤 발주량을 입고량 미만으로 줄이는 409와 발주 취소 시 이력 보존을 테스트한다.

```python
from tests.test_platform import new_project, order, receipt
def test_order_cannot_shrink_below_receipts(client):
    pid = new_project(client)
    oid = order(client, pid).json()['id']
    receipt(client, oid, '5')
    r = client.put(f'/api/workspace/procurement/orders/{oid}',
                   json={'quantity': '4', 'version': 1})
    assert r.status_code == 409
```

- [ ] 수량 변경은 `SELECT FOR UPDATE`로 입고 합계와 비교한다. 상태·버전 열을 기존 발주에 추가하고 기존 조회가 취소 건을 잘못 미입고로 집계하지 않도록 조정한다. 취소/변경은 OperationAudit에 남긴다.
- [ ] 대체 관계는 original_code/candidate_code/spec_comparison/evidence_document_version_id/status/reviewer/reviewed_at를 저장한다. 승인되지 않은 문서·비활성 코드·자기 자신 후보를 거부한다.
- [ ] P01 발주/부분입고와 수정·취소, P02 LOT 흐름과 사용 실적, P03 약속일·필요일·잔량·지연 규칙, P04 규격 차이·검토 폼을 만든다. P05는 Task 12 질의 기능을 사용한다.
- [ ] 필터 변경 시 입고/발주/잔량이 같은 프로젝트 범위를 사용하는지 검증한다. `.venv/bin/pytest tests/test_workspace_procurement.py tests/test_platform.py -q`와 해당 UI 테스트 후 커밋한다.

## Task 7: 근거 있는 집계와 대시보드 4개 화면

**Files:** 생성 `app/services/workspace/metrics.py`, `app/api/workspace/analytics.py`, `client/src/pages/dashboard.tsx`, `tests/test_workspace_metrics.py`, `client/src/workspace/dashboard.test.tsx`.

**Interfaces:** `percentage(numerator: float, denominator: float) -> float | None`; `/api/workspace/analytics/{production,quality,equipment,projects,failures,process}` GET returns Analysis와 도메인별 Page. 날짜 기준은 관측·시험·작업 발생일이며 프로젝트 생성일을 대체 사용하지 않는다.

- [ ] 다음 순수 계산 테스트와 재시험 체인 집계 테스트를 작성한다.

```python
from app.services.workspace.metrics import percentage
def test_missing_denominator_is_not_zero_percent():
    assert percentage(0, 0) is None
    assert percentage(0, 4) == 0
    assert percentage(3, 4) == 75
```

- [ ] 위 함수를 구현하고 초회 PASS/전체 최초 시험, 최종 PASS/전체 체인 지표를 분리한다. 기간으로 선택한 시험 체인의 최종 결과는 end 기준 시점까지 조회한다. 기간 이후 재시험 결과를 과거 보고에 섞지 않는다.

```python
def percentage(numerator: float, denominator: float) -> float | None:
    return None if denominator <= 0 else round(numerator / denominator * 100, 2)
```

- [ ] 계획이 없는 진척률은 null, 단위가 다른 계획/실적은 별도 그룹, stale 설비는 상태 미확인으로 처리한다. 취소 실적·발주는 제외한다. 공정 비교는 동일 단위·같은 기간만 사용한다.
- [ ] D01 공정 진행·지연 작업, D02 품질 추이·실패 분포, D03 설비 카드·상태 타임라인, D04 프로젝트별 원가/납기/진척/품질 목록을 작성한다. 원가 권한 없는 사용자는 원가 필드 자체를 응답에서 제외한다.
- [ ] 3회 재시험 한 체인이 3개 제품처럼 집계되지 않는지, 타 프로젝트가 count/evidence에 섞이지 않는지 시험한다. `.venv/bin/pytest tests/test_workspace_metrics.py -q`와 해당 UI 테스트 후 커밋한다.

## Task 8: 수주견적 5개 화면

**Files:** 생성 `client/src/pages/estimating.tsx`, `client/src/workspace/estimating.test.tsx`; 수정 `client/src/pages/business.tsx` 중 재사용 컴포넌트 추출. 필요한 서버 필터는 `app/api/main.py`·`app/services/quotes.py`에 기존 계약을 보존해 추가한다.

**Interfaces:** 기존 `/api/quotes`, `/{id}/similar`, `/{id}/predict`, `/{id}/confirm`, `/{id}/export`, `/api/analytics/profitability`, `/risky-quotes`, `/prediction-vs-actual` 사용. 새 페이지 `SimilarProjects`, `PredictionWorkspace`, `QuoteAutomation`; 기존 Quotes/QuoteDetail/Profitability 재사용.

- [ ] Q01 기준 견적 변경 후 후보 재조회, Q02 예측 전 저장 요구·모델 없는 오류, Q05 미저장 확정 차단·저장 후 Excel 출력 흐름을 테스트한다. 기존 workspace.test.tsx fetch mock 방식을 재사용한다.

```tsx
// 기존 QuoteDetail 테스트에서 저장 전 확정과 예측 버튼에 적용
expect((screen.getByRole('button', {name: '견적 확정'}) as HTMLButtonElement).disabled).toBe(true);
expect((screen.getByRole('button', {name: 'AI 예측 실행'}) as HTMLButtonElement).disabled).toBe(true);
```

- [ ] Q01 후보별 설비/규모/BOM/실적과 특징값 비교 근거, Q02 모델 버전·실행 시각·원가/납기/위험, Q03 목록/개정/승인, Q04 예상/정산/목표마진, Q05 조건→품목→산출→검토 단계를 구성한다.
- [ ] 통계 엔드포인트에 기존 access.py가 견적 역할 제한을 빠뜨리지 않는지 확인하고 `/api/analytics`의 비용·예측 관련 조회도 동일 제한을 추가한다. 해당 보안 회귀 테스트를 작성한다.
- [ ] `npm test --prefix client -- src/workspace/estimating.test.tsx src/workspace.test.tsx`와 `.venv/bin/pytest tests/test_api.py tests/test_quote_calc.py tests/test_export.py tests/test_access.py -q` 후 커밋한다.

## Task 9: 사용자·로그·알림·시스템 4개 화면

**Files:** 생성 `app/api/workspace/system.py`, `app/services/workspace/system.py`, `client/src/pages/system.tsx`, `tests/test_workspace_system.py`, `client/src/workspace/system.test.tsx`; 수정 모델·마이그레이션.

**Interfaces:** `/api/workspace/system/{logs,notifications,settings,connections}` GET; notifications POST와 `/{id}` PUT; settings PUT. 기존 users와 security-audit 사용. 연결 목록은 service/status/last_seen/description만 반환한다.

- [ ] 관리자 아닌 설정 저장 403, 알 수 없는 설정 키 422, 로그 PUT/DELETE 405, 비밀값 응답 미노출을 테스트한다.

```python
def test_unknown_settings_are_rejected(client):
    r = client.put('/api/workspace/system/settings', json={'values': {'DATABASE_URL': 'secret'}})
    assert r.status_code == 422
```

- [ ] 허용 설정은 equipment_stale_minutes(1..1440), default_page_size(10/25/50/100), notification_retention_days(1..365)로 제한한다. DB/모델 자격정보는 이 API에서 받거나 반환하지 않는다.
- [ ] NotificationRule은 kind/threshold/project_id/recipient_role/channel/enabled/version을 가진다. channel은 in_app 또는 미연결 외부 채널 상태만 저장한다. S03 미리보기는 실제 발송을 수행하지 않는다.
- [ ] S01 기존 계정·배정 폼, S02 보안/업무 로그 탭과 변경 전후 상세, S03 규칙·대상·미리보기, S04 설정·연계 현황을 제공한다.
- [ ] 관련 API/UI 테스트와 기존 접근 제어 테스트 후 커밋한다.

## Task 10: 데이터 관리 5개 화면과 출력

**Files:** 생성 `app/api/workspace/data.py`, `app/services/workspace/data.py`, `client/src/pages/data.tsx`, `tests/test_workspace_data.py`, `client/src/workspace/data.test.tsx`; 기존 documents.tsx/ingestion.tsx/Models 재사용.

**Interfaces:** `/api/workspace/data/search` GET, `/data/exports` POST with area/project_id/start/end/fields/format; 반환은 CSV/Excel 다운로드. 기존 자료실·문서 검색·배치·학습 API 계약 유지.

- [ ] 미승인 문서 검색 제외, LOT 다른 프로젝트 미노출, 필드 허용목록·수식 방어·출력 건수 제한·원가 권한 테스트를 작성한다.

```python
from app.services.workspace.data import spreadsheet_text
def test_export_cells_cannot_execute_formulas():
    assert spreadsheet_text('=1+1') == "'=1+1"
    assert spreadsheet_text('모터') == '모터'
```

- [ ] 문자열 출력 함수를 구현한다. 숫자 필드는 문자열 방어를 적용하지 않고 숫자로 출력한다. 공백 뒤 수식 문자도 검사한다.

```python
def spreadsheet_text(value: str) -> str:
    return "'" + value if value.lstrip().startswith(('=', '+', '-', '@')) else value
```

- [ ] export area는 purchases/fat/process만 신규 지원하며 견적 Excel은 기존 API를 연결한다. fields는 영역별 허용 필드에서만 고르고 미허용 필드는 422, 조회 범위 초과는 422다. 파일 제목/시트에 조회 조건·기준 시각·가상 포함 여부를 기록한다.
- [ ] T01 원천/수집/검수 작업, T02 LOT/문서 통합 결과와 원문, T03 영역별 지표 선택·차트·원자료, T04 포맷/필드/조건과 건수 확인, T05 결측/정답/가상 데이터·모델 버전·명시적 학습을 제공한다.
- [ ] `.venv/bin/pytest tests/test_workspace_data.py tests/test_documents.py tests/test_cloud_foundation.py -q`와 해당 UI 테스트 후 커밋한다.

## Task 11: KPI 3개 화면과 목표 버전

**Files:** 생성 `app/api/workspace/kpi.py`, `app/services/workspace/kpi.py`, `client/src/pages/kpi.tsx`, `tests/test_workspace_kpi.py`, `client/src/workspace/kpi.test.tsx`; 수정 모델·마이그레이션.

**Interfaces:** `/api/workspace/kpi/{productivity,quality}` GET, `/kpi/targets` GET/POST, `/kpi/targets/{id}` PUT. `achievement(actual: float | None, target: float, direction: str) -> float | None`은 상향 actual/target, 하향 target/actual로 계산한다. 하향 actual=0일 때 달성률 무한대 대신 달성 상태와 null 비율을 반환한다.

- [ ] 목표 미설정, 분모 0, 실제 0, 기간 중첩, 가상 데이터 제외 테스트를 작성한다.

```python
from app.services.workspace.kpi import achievement
def test_kpi_missing_and_direction():
    assert achievement(None, 80, 'higher') is None
    assert achievement(40, 80, 'higher') == 50
    assert achievement(4, 2, 'lower') == 50
    assert achievement(0, 2, 'lower') is None
```

- [ ] KPI 정의는 key/name/unit/direction/formula_key/active, 목표는 definition_id/process_code/project_id/target/valid_from/valid_to/revision을 저장한다. formula_key는 서버 등록 산식만 허용하고 사용자가 보낸 수식을 eval하지 않는다.
- [ ] 가동률은 확인 가능한 관측 구간만 분모로 사용하고 미수집 구간을 표시한다. FAT 합격률과 출하 합격률을 구분한다. 출하 검사 없는 출하 지표는 null과 사유를 표시한다.
- [ ] K01 생산·공수·리드타임 목표 비교, K02 품질 지표·근거·분모, K03 목표 개정·유효기간·담당자 폼을 작성한다. 품질 합격률은 Task 7 산식을 사용한다.
- [ ] API/UI 테스트 후 커밋한다.

## Task 12: 근거 기반 질문·추천·판단 7개 화면

**Files:** 생성 `app/api/workspace/agents.py`, `app/services/workspace/agents.py`, `client/src/pages/agents.tsx`, `tests/test_workspace_agents.py`, `client/src/workspace/agents.test.tsx`; P05/F05에서 공통 질의 컴포넌트 연결; 모델·마이그레이션 수정.

**Interfaces:** `/api/workspace/agents/questions` POST/GET, `/agents/questions/{id}` GET, `/agents/decisions` GET/POST, `/agents/recommendations` GET, `/agents/recommendations/{id}` PUT. 질문 POST는 project_id/area/question/query_type를 받는다. query_type은 purchase_delays/fat_failures/process_progress/quality_summary 중 하나 또는 null이다.

- [ ] 지원되지 않는 자유 질의가 생성 답변을 꾸며내지 않는지, 질문 소유권과 근거 재조회 시 프로젝트 권한 변경을 검사하는 테스트를 작성한다.

```python
from tests.test_platform import new_project
def test_unconnected_generation_is_explicit(client):
    pid = new_project(client)
    r = client.post('/api/workspace/agents/questions', json={
        'project_id': pid, 'area': 'all', 'question': '내일 어떤 일이 생길까?',
        'query_type': None})
    assert r.status_code == 201
    assert r.json()['mode'] == 'unconnected'
    assert r.json()['evidence'] == []
```

- [ ] query_type이 명시된 구조화 조회는 Task 6/7 집계를 호출하여 mode=structured, 수치·기준일·근거 ID를 반환한다. 자유 문장 임의 분류는 하지 않고 지원 질문 선택으로 유도한다. LLM 응답으로 표시하지 않는다.
- [ ] Question은 user_id/project_id/area/question/query_type/mode/answer/evidence_ids/created_at를 저장한다. Decision은 project_id/issue/options/evidence_ids/selected_option/rationale/actor를 저장한다. Recommendation은 project_id/rule_id/entity_kind/entity_id/occurrence_key/status/assignee를 저장하고 occurrence_key를 고유하게 둔다.
- [ ] A01 질의·근거, A02 생산/품질 분석, A03 대안 비교·검토 기록, A04 알림 확인/보류/완료, A05 질문 검색·재조회, P05 조달 질의, F05 FAT 질의 화면을 연결한다. 과거 질문의 근거는 응답 시 현재 권한을 다시 검사한다.
- [ ] 질문으로 업무 데이터를 자동 수정하지 않는다. 판단 기록과 실제 발주/설비 제어는 분리한다. 권한·질문 이력·중복 추천·미연결 모드 API/UI 테스트 후 커밋한다.

## Task 13: 전체 메뉴 연결·회귀·브라우저 확인·로컬 반영

**Files:** 수정 `client/src/App.tsx`, `app/web.py`, `README.md`; 생성 `client/src/workspace/routes.test.tsx`, `tests/test_workspace_routes.py`, `docs/검증/2026-12-05-business-plan-screens.md`.

**Interfaces:** 완성된 44개 화면 모두 navigation.path와 Route element를 1:1 연결한다. 기존 `/projects/:id`, `/quotes/:id`, `/models`, `/purchases`, `/fat`, `/users`, `/audit` 동작을 유지한다.

- [ ] 메뉴 항목 클릭→제목→필터/주요 행동→새로고침의 44행 검증표를 작성한다. route 테스트는 각 화면의 고유 제목·주요 행동과 네트워크 요청을 확인하며 단순 렌더 존재 검사로 끝내지 않는다.
- [ ] 전체 테스트와 빌드를 실행한다.

```sh
npm test --prefix client
npm run build --prefix client
.venv/bin/pytest
.venv/bin/python scripts/check_starter_kit.py
```

- [ ] 실패가 기존 문제인지 변경 문제인지 구분해 기록하고 변경으로 생긴 실패는 수정한다. 권한 없는 URL·API, 401 세션 만료, 저장 실패 시 입력 유지, 충돌 시 재조회 흐름을 확인한다.
- [ ] 브라우저에서 1440px와 390px 폭으로 10개 그룹의 대표 화면, 긴 표, 입력 폼, 오류, 메뉴 서랍을 점검한다. 44개 경로는 전부 열어 흰 화면·일반 준비 중 화면이 없는지 확인한다. 로그인 세션이 없으면 기존 세션/사용자 로그인으로 확인하며 계정 비밀번호를 임의 초기화하지 않는다.
- [ ] 현재 실행 프로세스를 확인하고 새 빌드를 반영한다. 필요한 경우 같은 로컬 실행기를 재시작한다. `curl --max-time 10 -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8511/dashboard/production`으로 200과 브라우저 화면을 모두 확인한다.
- [ ] 검증표에 각 화면의 데이터 소스·동작한 행동·테스트·연계 미완료 상태를 남긴다. 최종 응답에는 접속 URL, 구현된 범위, 검증 결과, 실제 미연결 항목을 보고한다. 관련 변경만 커밋한다.

## 자체 검토 및 실행 선택

화면 대응: D01~04 Task 7; Q01~05 Task 8; P01~04 Task 6와 P05 Task 12; F01~04 Task 5와 F05 Task 12; O01~05 Task 4/5/7; S01~04 Task 9; M01~03 Task 3; T01~05 Task 10; A01~05 Task 12; K01~03 Task 11. 총 44개다. 공통 UX/권한/마이그레이션/기존 URL은 Task 1/2, 전체 검증은 Task 13에 대응한다.

테스트 예시는 실행 시 작성할 계약 테스트이며 지금 통과했다고 간주하지 않는다. 도메인별 구현 파일과 요청/응답, 실패 코드, 화면 구성, 검증 명령을 지정했다. 기존 모델의 실제 필드·API 응답을 실행 시 다시 확인하고 호환 어댑터를 작성한다.

실행 방식은 사용자 선택을 기다린다: (1) 작업별 서브에이전트와 리뷰, (2) 현재 세션에서 순차 구현. 선택 후 해당 실행 스킬을 읽고 진행한다. 이 계획 자체는 서브에이전트를 실행한 기록이 아니다.
