"""Local multilingual embeddings. Runtime never downloads models or transmits documents."""
import os
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
import threading
from functools import lru_cache
import numpy as np
from app import config
from app.services.quotes import QuoteError

MODEL_ID = 'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2'
MODEL_REVISION = 'e8f8c211226b894fcb81acc59f3b34ba3efd5f42'
MODEL_PATH = config.MODEL_DIR / 'document-encoder'
_lock = threading.RLock()

@lru_cache(maxsize=1)
def model():
    if not (MODEL_PATH / 'modules.json').exists():
        raise QuoteError('ai_unavailable', '로컬 문서 AI 모델이 준비되지 않았습니다. 관리자에게 모델 설치를 요청하세요.', 503)
    import torch
    torch.set_num_threads(1)
    from sentence_transformers import SentenceTransformer
    return SentenceTransformer(str(MODEL_PATH), device='cpu', local_files_only=True, trust_remote_code=False)


def encode(texts):
    # Bound model tokenization; callers split content and keep source locations.
    with _lock:
        return model().encode(texts, normalize_embeddings=True, show_progress_bar=False, batch_size=32)


def chunks(text):
    return [text[i:i+180] for i in range(0, len(text), 140) if text[i:i+180].strip()]


def rank(query, records):
    passages = []
    for row in records:
        for part in chunks(row['content']):
            if len(passages) >= 10000:
                raise QuoteError('search_scope', '검색 대상이 10,000개 구간을 초과했습니다. 프로젝트 자료를 나누어 조회하세요.', 422)
            passages.append((row, part))
    if not passages: return []
    embeddings = encode([part for _, part in passages])
    scores = embeddings @ encode([query])[0]
    best = {}
    for (row, part), score in zip(passages, scores):
        key = row['element_id']
        if key not in best or score > best[key]['score']:
            best[key] = {k:v for k,v in row.items() if k != 'content'} | {'text': part, 'score': round(float(score), 4)}
    return sorted(best.values(), key=lambda hit: (-hit['score'], hit['element_id']))[:30]

PROTOTYPES = {
 '고객 요구사항': '고객 요구사항 요구사양 설비 성능 조건 요청서 technical requirements specifications request for quotation',
 '견적·계약': '견적서 공급 가격 견적 금액 계약 조건 quotation contract price payment terms',
 '설계·BOM': '설계 도면 부품 목록 재질 규격 수량 BOM bill of materials engineering drawing',
 '구매·조달': '구매 발주서 공급 업체 자재 구매 단가 purchase order supplier procurement',
 '제작·조립': '제작 가공 조립 작업 절차 공정 작업시간 manufacturing assembly fabrication process',
 'FAT·품질': '시험 검사 품질 합격 불합격 시험 성적서 FAT inspection quality test results',
 '설치·인수': '현장 설치 시운전 인수 인계 installation commissioning acceptance handover',
 '정산·회고': '실제 원가 정산 비용 결산 손익 프로젝트 회고 actual cost settlement lessons learned',
}

def classify(text):
    parts = chunks(text)
    if not parts: raise QuoteError('no_content', '분류할 추출 본문이 없습니다.', 409)
    # Sample across the document, not only its first page.
    selected = [parts[i] for i in np.linspace(0, len(parts)-1, min(40, len(parts)), dtype=int)]
    labels = list(PROTOTYPES)
    scores = encode(selected) @ encode(list(PROTOTYPES.values())).T
    averages = scores.mean(axis=0)
    order = np.argsort(-averages)[:3]
    return {'candidates': [{'category': labels[i], 'score': round(float(averages[i]),4),
        'evidence': selected[int(np.argmax(scores[:,i]))]} for i in order],
        'notice': '본문과 분류 설명의 의미 유사도이며 정확도 확률이 아닙니다. 원문을 확인한 뒤 적용하세요.',
        'sampled_chunks': len(selected), 'total_chunks': len(parts), 'model': MODEL_ID}

if __name__ == '__main__':
    from sentence_transformers import SentenceTransformer
    MODEL_PATH.mkdir(parents=True, exist_ok=True)
    SentenceTransformer(MODEL_ID, revision=MODEL_REVISION, trust_remote_code=False).save(str(MODEL_PATH))
    print('Local document model installed.')
