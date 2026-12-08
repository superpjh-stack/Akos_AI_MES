"""아코스 킷의 참조와 일관성 검사. DB·네트워크에 접근하지 않는다."""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT / 'develop/acos-starter-kit'
errors = []
files = list(KIT.rglob('*.md'))
for p in files:
    text = p.read_text()
    for token in ('SF26179106', 'ONETOUCH_', 'src/onetouch', 'MES-TD3', 'onetouch_db', '477건'):
        if token in text:
            errors.append(f'{p.relative_to(ROOT)}: 타사업 잔재 {token}')
    for link in re.findall(r'\]\(([^)]+)\)', text):
        if '://' not in link and not (p.parent / link.split('#')[0]).exists():
            errors.append(f'{p.relative_to(ROOT)}: 없는 링크 {link}')
if (ROOT/'develop/아코스AI_바이브코딩_가이드.md').read_text().strip() != (KIT/'docs/guide.md').read_text().strip():
    errors.append('상위 가이드와 킷 가이드가 다릅니다')
for rel in ('run-platform.sh','app/api/platform.py','app/services/operations.py','app/web.py','client/src/pages/operations.tsx'):
    if not (ROOT/rel).is_file(): errors.append(f'구현 파일 없음: {rel}')
if errors:
    raise SystemExit('\n'.join(errors))
print(f'아코스 스타터킷 {len(files)}개 Markdown 검사 통과')
