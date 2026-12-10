# 프로젝트 10개 업무 연계 샘플 검증 (2026-12-11)

대상: 기존 `SAMPLE-FLOW-01`~`SAMPLE-FLOW-10`. 기존 다른 프로젝트와 사용자 수정 데이터는 유지한다.

## 생성 및 보완

- 견적·BOM·예산·구매·입고·LOT 투입·공정·품질·정산의 기존 자료를 유지하고 부족한 작업계획, 조건, 품질 점검, 설비 관측, 대체품 제안, KPI 목표, AI 질문·추천·의사결정을 추가했다.
- 완료 프로젝트 3개에만 정산이 존재한다. 입고 대기 프로젝트는 계획만 있으며 가공 실적을 임의로 만들지 않았다.
- AI 예측은 기존 활성 모델로 계산했다. AI 질문은 실제 샘플 DB 조회 결과와 근거 ID로 생성했다.
- 문서 수집은 기존 문서 파일의 해시를 검증하고 실제 수집 API로 중복 업로드하여 기존 버전에 연결했다. 새 문서나 가짜 파싱 완료 이력을 만들지 않았다.
- 샘플 데이터는 `is_synthetic=true`. 계정은 기존 비활성 viewer를 사용하며 로그인 권한을 추가하지 않았다.

## 전체 50개 테이블 점검

아래 건수는 프로젝트 귀속 테이블은 대상 10개 합계, 공통 테이블은 DB 전체 건수다.

| 테이블 | 건수 | 범위 |
|---|---:|---|
| agent_decision | 10 | 샘플 10개 |
| agent_question | 40 | 샘플 10개 |
| agent_recommendation | 22 | 샘플 10개 |
| alarm_event | 10 | 샘플 10개 |
| app_user | 5 | 공통/시스템 전체 |
| auth_session | 2 | 공통/시스템 전체 |
| bom_line | 50 | 샘플 10개 |
| budget | 10 | 샘플 10개 |
| code | 11 | 공통/시스템 전체 |
| document_blob | 40 | 샘플 10개 |
| document_element | 130 | 샘플 10개 |
| document_review | 40 | 샘플 10개 |
| document_run | 40 | 샘플 10개 |
| document_version | 40 | 샘플 10개 |
| document_worker | 5 | 공통/시스템 전체 |
| equipment_observation | 10 | 샘플 10개 |
| expert_factor | 0 | 공통/시스템 전체 |
| fat_precheck | 10 | 샘플 10개 |
| fat_result | 18 | 샘플 10개 |
| goods_receipt | 36 | 샘플 10개 |
| ingestion_batch | 10 | 샘플 10개 |
| ingestion_item | 30 | 샘플 10개 |
| kpi_definition | 6 | 공통/시스템 전체 |
| kpi_target | 10 | 샘플 10개 |
| master_code | 180 | 공통/시스템 전체 |
| material_substitute | 10 | 샘플 10개 |
| material_usage | 36 | 샘플 10개 |
| model_version | 2 | 공통/시스템 전체 |
| notification_rule | 30 | 샘플 10개 |
| operation_audit | 250 | 샘플 10개 |
| prediction | 10 | 샘플 10개 |
| process_result | 36 | 샘플 10개 |
| project | 10 | 샘플 10개 |
| project_code_counter | 0 | 공통/시스템 전체 |
| project_code_issued | 0 | 공통/시스템 전체 |
| project_document | 40 | 샘플 10개 |
| project_item | 10 | 샘플 10개 |
| project_member | 10 | 샘플 10개 |
| purchase_order | 50 | 샘플 10개 |
| quality_standard | 54 | 공통/시스템 전체 |
| quote | 10 | 샘플 10개 |
| quote_line | 70 | 샘플 10개 |
| security_audit | 80 | 공통/시스템 전체 |
| setting | 1 | 공통/시스템 전체 |
| settlement | 3 | 샘플 10개 |
| work_condition | 10 | 샘플 10개 |
| work_plan | 37 | 샘플 10개 |
| work_standard | 23 | 공통/시스템 전체 |
| workspace_schema_version | 9 | 공통/시스템 전체 |
| workspace_settings | 1 | 공통/시스템 전체 |

## 시스템 및 공통 기준 처리

- `auth_session`, `security_audit`, `document_worker`, `workspace_schema_version`: 실제 시스템 기록을 보존하며 가상 행을 삽입하지 않는다.
- `project_code_counter`, `project_code_issued`: 실제 자동 번호 발급에 사용하므로 SAMPLE-FLOW 코드에 대해 가짜 발급 이력을 넣지 않는다.
- `expert_factor`: 전문가가 승인한 모델 평가 기준이다. 샘플을 위해 전문가 판단을 꾸며 넣지 않고 기존 0건을 유지한다.
- `model_version`: 기존 학습 모델 2개를 사용하며 가짜 모델을 등록하거나 재학습하지 않는다.
- `setting`, `workspace_settings`: 현재 코드의 기본값을 그대로 저장해 적용 동작을 유지한다.

## 재현과 검증

```bash
.venv/bin/python -m scripts.seed_full_flow_demo          # 검증 후 롤백
.venv/bin/python -m scripts.seed_full_flow_demo --apply  # 백업 후 반영
```

운영은 `--allow-production`을 추가한다. 반복 실행은 완료 마커를 확인하여 사용자 수정값을 유지한다. 10개 프로젝트의 추가 작업은 하나의 트랜잭션으로 처리한다.

검증: 50개 테이블 건수, 프로젝트 간 잘못된 참조 없음, 입고 초과 투입 없음, 발주 초과 입고 없음, 확정 견적 스냅샷 일치, 반복 실행 중복 없음. 초과 투입을 주입한 부정 테스트에서 검증 실패를 확인한 뒤 롤백했다.

개발환경: 관련 API 80개 정상 응답, 샘플 제외 조회 10개 0건, 전체 문서 버전 261개 파일 검증 통과.

백업: 개발 `backups/20261210T162048.241130Z`, 운영 `/docker/akos-ai-mes/backups/before-full-flow-20261210T162240Z` (DB dump + data.tar + SHA256).

운영 반영 완료: 10개 프로젝트 모두 적용. 관련 API 80개 정상 응답, 샘플 제외 조회 10개 0건, 문서 버전 261개 파일 검증 통과. 운영 재실행 생성 건수 0개. 개발·운영 업무 건수 일치(로그인 세션은 환경별 유지).

화면 확인: https://akos.187.52.127.215.sslip.io/process/results?project_id=415&include_synthetic=true&tab=plans

화면 상단의 `샘플 데이터 포함`을 켜고 `연계 샘플 프로젝트`에서 SAMPLE-FLOW-01~10을 선택한다. 왼쪽 메뉴와 메뉴 검색으로 이동할 때 선택한 샘플 조회 범위가 유지된다.

정정: 최초 안내의 `/process/plans`는 존재하지 않는 UI 경로로 404가 발생했다. 위 링크를 실제 `/process/results`의 `tab=plans` 경로로 수정하고 운영 HTTP 200을 확인했다. API `/api/workspace/process/plans`와 화면 주소는 서로 다르다.
