# 04. API 설계

FastAPI. 주소는 모두 `/api` 아래. 주고받는 형식은 JSON이고 파일 올리기만 multipart, 엑셀 내려받기만 파일이다. 로그인은 범위 밖이라 인증이 없다. 화면(Streamlit)은 이 API만 부른다.

## 공통

- 금액은 원 단위 정수, 날짜는 `YYYY-MM-DD`, 시각은 ISO 8601.
- 프로젝트·견적·유사 프로젝트를 돌려줄 때는 항상 `is_synthetic`을 함께 준다.
- 예측 결과에는 항상 `model`(버전, `data_stage`, `eval_data`)을 함께 준다. 화면이 "가상 데이터 학습 모델" 표시를 빠뜨리지 않게 하려는 것이다.
- 오류 형식: `{"error": {"code": "...", "message": "한글 설명", "details": [...]}}`

| 상태 | code | 언제 |
|---|---|---|
| 400 | `validation` | 입력값이 틀림. details에 항목별 이유 |
| 404 | `not_found` | 없는 프로젝트·견적·모델 |
| 409 | `quote_confirmed` | 확정된 견적을 고치려 함 |
| 409 | `quote_not_confirmed` | 확정 전 견적을 출력하려 함 |
| 409 | `no_active_model` | 운영 모델이 없는데 예측을 요청함 |
| 409 | `not_enough_data` | 학습 가능한 프로젝트가 30건 미만 |
| 422 | `ingest_failed` | 적재 파일 검증 실패. details에 시트·행·열·이유 |

## 견적 작성 (화면 1)

| 방법 | 주소 | 하는 일 |
|---|---|---|
| POST | `/quotes` | 새 견적 시작. 프로젝트 정보와 품목을 받아 프로젝트(상태 `quote`)와 견적 초안(version 1)을 만든다. 이때 `started_at`을 기록한다. 기존 프로젝트의 `project_id`를 주면 그 프로젝트에 다음 version을 만든다 |
| GET | `/quotes/{id}` | 견적 전체: 프로젝트, 품목, 내역, 계산 결과, 가장 최근 예측 |
| PUT | `/quotes/{id}` | 초안 저장. 프로젝트 정보·품목·내역·요율·NEGO·납품기한·특기사항을 통째로 받는다. 저장하면서 금액을 다시 계산해 돌려준다 |
| POST | `/quotes/calculate` | 저장 없이 계산만. 입력은 PUT과 같고 품목별 ⑥ 합계·이윤·공과잡비·단가와 견적금액을 돌려준다. 화면에서 값을 고칠 때마다 부른다 |
| POST | `/quotes/{id}/suggest-lines` | 품목 초기값 제안. 입력 `{item: {equipment_type, width_mm, length_mm, payload_ton, quantity}}`. 출력은 재료·인건비·운송 내역과 기준(프로젝트, 품목, 유사도, 보정 배율, 가상 여부). 후보가 없으면 `lines: []` |
| POST | `/quotes/{id}/bom` | 구매BOM 엑셀 올리기. `file`과 `sheet_map`(시트 이름 → 품목 순번). `sheet_map` 없이 부르면 시트 이름과 행 수만 돌려줘 화면이 연결을 고르게 한다 |
| POST | `/quotes/{id}/predict` | 저장된 초안으로 예측을 실행하고 `prediction`에 남긴다 |
| POST | `/quotes/{id}/confirm` | 확정. 입력 `{confirmed_by}`. `confirmed_at`을 기록하고 이후 수정을 막는다. 예측을 한 번도 하지 않은 견적도 확정할 수 있다(모델이 없을 때를 위해) |
| POST | `/quotes/{id}/revise` | 확정 견적을 복사해 다음 version 초안을 만든다 |
| GET | `/quotes/{id}/export` | 견적서 엑셀. `?internal=true`면 사내용 리포트 시트 포함. 확정 전이면 409 |

### 예측 응답

```json
{
  "model": {"version": 3, "data_stage": "synthetic", "eval_data": "synthetic", "trained_at": "..."},
  "bom_used": false,
  "formula": {"cost": 410714286, "quote_amount": 460000000},
  "cost": {"pred": 352000000, "low": 334000000, "high": 378000000},
  "days": {"pred": 212, "low": 201, "high": 231, "requested": 200},
  "margin": {"expected": 0.235, "conservative": 0.178, "target": 0.10},
  "risk": {"overall": "주의", "profit": "정상", "delivery": "주의", "gap": "정상",
           "delivery_over_days": 12, "gap_rate": -0.143},
  "factors": {
    "cost": [{"feature": "material_amount", "label": "재료비", "effect": 0.21, "unit": "ratio", "value": 272914286}],
    "days": [{"feature": "md_total", "label": "총 공수(M/D)", "effect": 14.0, "unit": "days", "value": 510}]
  },
  "similar": [
    {"project_code": "SYN-0142", "name": "...", "is_synthetic": true, "similarity": 0.87,
     "quote_amount": 310000000, "actual_cost": 270000000, "actual_days": 188,
     "closest": ["설비유형", "평균 면적"], "farthest": ["총 대수"]}
  ]
}
```

운영 모델이 없으면 `predict`는 409를 주고, 화면은 `GET /similar`로 유사 프로젝트만 보여준다.

## 유사 프로젝트

| 방법 | 주소 | 하는 일 |
|---|---|---|
| GET | `/quotes/{id}/similar?limit=5` | 이 견적과 비슷한 프로젝트. 모델 없이도 동작한다 |

## 견적 목록 (화면 2)

| 방법 | 주소 | 하는 일 |
|---|---|---|
| GET | `/quotes?status=&q=&include_synthetic=false` | 견적 목록. 행마다 프로젝트, version, 상태, 견적금액, 예측 원가·마진·리스크, 소요 시간(분) |
| DELETE | `/quotes/{id}` | 초안만 지울 수 있다. 확정 견적은 409 |

## 프로젝트 데이터 (화면 3)

| 방법 | 주소 | 하는 일 |
|---|---|---|
| GET | `/projects?status=&industry=&equipment_type=&synthetic=&q=&page=` | 프로젝트 목록. `synthetic`은 `all` / `real` / `synthetic` |
| GET | `/projects/{id}` | 프로젝트 전체: 품목, 견적들, 실행예산, BOM 요약, 정산 |
| PUT | `/projects/{id}` | 프로젝트 기본 정보 수정 |
| PUT | `/projects/{id}/settlement` | 정산 원가·납품일·실제 공수 등록. 등록하면 상태가 `done`이 된다 |
| POST | `/projects/{id}/budget` | 실행 품의 엑셀(총괄장) 올리기 |
| GET | `/ingest/template` | 표준 적재 양식 엑셀 내려받기(빈 양식과 예시 한 건) |
| POST | `/ingest/standard` | 표준 적재 양식 올리기. `?dry_run=true`면 검증만 하고 요약(프로젝트 수, 경고)을 돌려준다. `?overwrite=true`가 없는데 같은 프로젝트ID가 있으면 400 |
| DELETE | `/projects/{id}` | 실제 프로젝트 삭제. 확정 견적이 있으면 409 |

## 수익성 현황 (화면 4)

| 방법 | 주소 | 하는 일 |
|---|---|---|
| GET | `/analytics/profitability?group=industry\|equipment_type` | 묶음별 견적 건수, 견적금액 합, 평균 예상 마진. 대상은 실제 프로젝트의 견적(초안 포함) |
| GET | `/analytics/risky-quotes` | 저수익·납기 위험 견적 목록 |
| GET | `/analytics/quote-time` | 확정 견적의 평균 소요 시간, 도입 전 기준값, 단축률. 기준값이 없으면 단축률은 null |
| GET | `/analytics/prediction-vs-actual` | 예측을 했고 정산이 등록된 실제 프로젝트의 예측 원가·일수와 실제값. 현장 검증용 |

## 모델 관리 (화면 5)

| 방법 | 주소 | 하는 일 |
|---|---|---|
| GET | `/models/dataset` | 학습 가능한 프로젝트 수(실제 / 가상), 정답값이 없어 빠진 프로젝트 수, 지금 해당하는 단계 |
| POST | `/models/train` | 재학습. 입력 `{include_synthetic: bool}`(real 단계에서만 의미 있음). 끝나면 새 모델 버전을 돌려주고 운영 모델로 바꾼다. 가상 300건 기준 1분 이내라 요청이 끝날 때까지 기다린다 |
| GET | `/models` | 모델 버전 목록과 지표 |
| GET | `/models/{version}` | 한 버전의 지표, 가중치, 변수 중요도 |
| POST | `/models/{version}/activate` | 이전 버전으로 되돌리기 |
| GET, PUT | `/models/expert-factors` | 전문가 선정 변수와 순위. 저장하면 운영 모델의 설명가능성 지표를 다시 계산한다 |
| POST | `/synthetic/generate` | 가상 프로젝트 300건 만들기. 이미 있으면 400. `?replace=true`면 가상 프로젝트만 지우고 다시 만든다. 실제 프로젝트는 건드리지 않는다 |

## 기준정보

| 방법 | 주소 | 하는 일 |
|---|---|---|
| GET, PUT | `/settings` | 요율, M/D 단가, 목표 마진, 괴리 기준, 안전관리비 기본 적용 여부, 도입 전 평균 견적 소요시간 |
| GET | `/codes` | 산업군·설비유형 목록 |
| GET | `/health` | DB 연결과 운영 모델 유무 |
