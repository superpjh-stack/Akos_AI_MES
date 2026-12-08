"""Read-only extraction in a bounded subprocess; never executes formulas or macros."""
import csv
import io
import json
import sys
import zipfile
from pathlib import Path

PARSER_VERSION = 'acos-extract-v2-ocr'
MAX_ELEMENTS = 2000
MAX_TEXT = 1_000_000


def extract(path, extension):
    elements, warnings = [], []
    total = 0

    def add(kind, location, text):
        nonlocal total
        if not text.strip():
            return
        if len(text) > 100000:
            raise ValueError('단일 항목이 10만 글자를 초과했습니다. 원본을 더 작은 단위로 나누어 올리세요.')
        total += len(text)
        if len(elements) >= MAX_ELEMENTS or total > MAX_TEXT:
            raise ValueError('추출 범위 초과: 문서를 2,000개 항목·100만 글자 이하로 나누어 올리세요. 일부만 승인하지 않습니다.')
        elements.append({'kind': kind, 'location': location, 'text': text})

    if extension in {'.xlsx', '.docx'}:
        with zipfile.ZipFile(path) as z:
            entries = z.infolist()
            if len(entries) > 3000 or sum(x.file_size for x in entries) > 60_000_000:
                raise ValueError('압축 해제 크기가 제한을 초과했습니다.')
            if any(x.flag_bits & 1 for x in entries):
                raise ValueError('암호화된 파일은 해제 후 업로드하세요.')
    if extension == '.pdf':
        from pypdf import PdfReader
        reader = PdfReader(path)
        if reader.is_encrypted:
            raise ValueError('암호화된 PDF는 암호를 해제한 뒤 업로드하세요.')
        if len(reader.pages) > 300:
            raise ValueError('PDF는 파일당 300페이지 이하로 나누어 올리세요.')
        blank = []
        for number, page in enumerate(reader.pages, 1):
            text = page.extract_text() or ''
            ocr = False
            if not text.strip():
                from app.documents.ocr import recognize
                text = recognize(path, number)
                ocr = True
                warnings.append('OCR로 읽은 페이지가 있습니다. 숫자·단위·표 구조를 원본과 대조한 뒤 승인하세요.')
            if not text.strip(): blank.append(number)
            add('page', ({'page': number, 'ocr': True} if ocr else {'page': number}), text)
        if blank:
            raise ValueError(f'텍스트가 없는 페이지 {blank[:20]}: 스캔/도면은 OCR 또는 수동 정리가 필요합니다. 원본은 보관됩니다.')
        warnings.append('PDF 표는 본문 형태로 추출합니다. 셀 구조·수치·단위를 원본과 대조하세요.')
    elif extension in {'.png', '.jpg', '.jpeg'}:
        from app.documents.ocr import recognize
        text = recognize(path)
        add('page', {'page': 1, 'ocr': True}, text)
        warnings.append('이미지 OCR 결과입니다. 숫자·단위·표 구조를 원본과 대조한 뒤 승인하세요.')
    elif extension == '.xlsx':
        from openpyxl import load_workbook
        wb = load_workbook(path, read_only=True, data_only=False, keep_links=False)
        values = load_workbook(path, read_only=True, data_only=True, keep_links=False)
        scanned = 0
        try:
            for sheet in wb:
                if sheet.sheet_state != 'visible':
                    warnings.append(f'숨김 시트 포함: {sheet.title}')
                if sheet.max_row and sheet.max_row > 10000 or sheet.max_column and sheet.max_column > 200:
                    raise ValueError('시트 범위 초과: 10,000행·200열 이하로 분리하세요.')
                for row, cached in zip(sheet.iter_rows(), values[sheet.title].iter_rows()):
                    scanned += len(row)
                    if scanned > 200000:
                        raise ValueError('셀 검사 범위 200,000개를 초과했습니다.')
                    cells = []
                    for cell, value in zip(row, cached):
                        if cell.value is None:
                            continue
                        item = {'cell': cell.coordinate, 'value': str(cell.value)}
                        if cell.data_type == 'f':
                            item['formula'] = str(cell.value)
                            item['cached_value'] = str(value.value) if value.value is not None else None
                            warnings.append('수식은 실행하지 않습니다. 저장된 계산값이 없는 셀은 원본에서 확인하세요.')
                        cells.append(item)
                    if cells:
                        add('row', {'sheet': sheet.title, 'row': row[0].row, 'cells': cells},
                            ' | '.join(f"{x['cell']}: {x['value']}" + (f" [저장값: {x['cached_value']}]" if 'formula' in x else '') for x in cells))
        finally:
            wb.close(); values.close()
    elif extension == '.xls':
        import xlrd
        wb = xlrd.open_workbook(path, on_demand=True)
        try:
            for sheet in wb.sheets():
                if sheet.nrows > 10000 or sheet.ncols > 200 or sheet.nrows * sheet.ncols > 200000:
                    raise ValueError('XLS 검사 범위를 초과했습니다. 시트를 나누어 올리세요.')
                for r in range(sheet.nrows):
                    text = ' | '.join(f'{xlrd.formula.colname(c)}{r+1}: {sheet.cell_value(r,c)}' for c in range(sheet.ncols) if sheet.cell_value(r,c) != '')
                    add('row', {'sheet': sheet.name, 'row': r+1}, text)
            warnings.append('XLS는 저장된 값을 추출합니다. 수식과 날짜 형식은 원본에서 확인하세요.')
        finally:
            wb.release_resources()
    elif extension == '.docx':
        from defusedxml.ElementTree import fromstring
        with zipfile.ZipFile(path) as z:
            root = fromstring(z.read('word/document.xml'))
        ns = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
        body = root.find(ns+'body')
        for i, block in enumerate(body, 1):
            if block.tag == ns+'tbl':
                for rownum, row in enumerate(block.findall(ns+'tr'), 1):
                    text = ' | '.join(''.join(t.text or '' for t in cell.iter(ns+'t')) for cell in row.findall(ns+'tc'))
                    add('table_row', {'block': i, 'row': rownum}, text)
            else:
                add('paragraph', {'block': i}, ''.join(t.text or '' for t in block.iter(ns+'t')))
        warnings.append('Word 본문의 문단·표를 추출합니다. 페이지 번호·머리말·주석·삽입 이미지는 원본에서 확인하세요.')
    elif extension in {'.txt', '.csv'}:
        raw = Path(path).read_text(encoding='utf-8-sig')
        if extension == '.csv':
            for i, row in enumerate(csv.reader(io.StringIO(raw)), 1):
                add('row', {'row': i}, ' | '.join(f'{j}: {x}' for j, x in enumerate(row, 1)))
        else:
            for i, block in enumerate(raw.split('\n\n'), 1):
                add('paragraph', {'block': i}, block)
    else:
        raise ValueError('원본 보관 완료. 이 파일은 자동 추출을 지원하지 않습니다. PDF·Excel·Word·UTF-8 텍스트로 정리한 새 개정을 올리세요.')
    if not elements:
        raise ValueError('추출할 텍스트가 없습니다. 원본을 확인하거나 OCR 처리한 파일을 올리세요.')
    return {'elements': elements, 'warnings': list(dict.fromkeys(warnings)), 'parser_version': PARSER_VERSION}


if __name__ == '__main__':
    try:
        result = extract(sys.argv[1], sys.argv[2])
    except ValueError as e:
        result = {'error': str(e)}
    except Exception:
        result = {'error': '추출 또는 OCR 처리에 실패했습니다. OCR 엔진·언어팩과 파일을 확인하세요. 손상·암호·형식을 확인하고 새 개정을 올리세요.'}
    print(json.dumps(result, ensure_ascii=False))
