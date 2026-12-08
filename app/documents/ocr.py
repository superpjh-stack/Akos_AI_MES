"""Bounded local OCR; no network or shell command interpolation."""
import shutil
import subprocess
import tempfile
from pathlib import Path


def recognize(path, page=None):
    if not shutil.which('tesseract'):
        raise ValueError('OCR 엔진이 설치되지 않았습니다. Tesseract와 한국어 언어팩을 설치하세요.')
    with tempfile.TemporaryDirectory(prefix='acos-ocr-') as folder:
        image = Path(path)
        if page is not None:
            if not shutil.which('pdftoppm'):
                raise ValueError('PDF OCR 변환기 pdftoppm이 설치되지 않았습니다.')
            prefix = str(Path(folder) / 'page')
            subprocess.run(['pdftoppm','-f',str(page),'-l',str(page),'-scale-to','2400','-singlefile','-png',str(path),prefix],
                check=True, capture_output=True, timeout=25)
            image = Path(prefix + '.png')
        from PIL import Image
        with Image.open(image) as check:
            if check.width * check.height > 40_000_000:
                raise ValueError('OCR 이미지는 4천만 화소 이하로 나누어 올리세요.')
        result = subprocess.run(['tesseract',str(image.resolve()),'stdout','-l','kor+eng','--psm','3'],
            check=True, capture_output=True, timeout=30)
        return result.stdout.decode('utf-8').strip()
