# 백엔드 구현 지침
app/api/platform.py → app/services/operations.py → app/db/models.py 흐름을 따른다.
DB 의존성은 app/api/dependencies.py의 get_db를 공유한다. 요청 성공 시 commit, 오류 시 rollback한다.
수량·날짜·상태 검증, 동시 입고 잠금, FAT 재시험 연속성, 프로젝트 이력 보존을 테스트한다.
업무 오류는 QuoteError 기반 error.code/message 계약을 사용한다. 모델 미구성·DB 오류를 빈 정상 응답으로 숨기지 않는다.
