"""골든 테스트용 자료 생성.

기존 파이썬 프로그램(v2.2)의 parser/builder 복사본(reference_py/)으로 결과를 만들어 둔다.
JS 결과가 이와 같은지 tests/golden.test.mjs가 비교한다.
학생 정보는 모두 가짜(학생03 등)이며 실제 나이스 파일은 쓰지 않는다.

사용: python3 tests/gen_fixture.py <출력 폴더>
"""
import json
import sys
from datetime import date
from pathlib import Path

import openpyxl

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / 'reference_py'))

import ref_builder  # noqa: E402
import ref_parser  # noqa: E402

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)

# 원본 빌더는 실행 파일 기준 경로를 쓰므로 웹 프로젝트의 양식 파일을 가리키게 한다
TEMPLATE = HERE.parent / 'assets' / 'template.hwpx'
ref_builder._resource = lambda *parts: str(TEMPLATE)

HEADER = ['번호', '성명', '출결구분', '일자', '결시교시', '사유', '증빙서류']
ROWS = [
    [3,  '학생03', '질병결석',     '2026.03.04.(수)', None, '감기', '진단서'],
    [3,  '학생03', '질병결석',     '2026.03.05.(목)', None, '감기', '진단서'],
    [7,  '학생07', '출석인정조퇴', '2026.03.10.(화)', '조회,1교시,3교시,7교시,종례', '대회 참가', '공문'],
    [11, '학생11', '출석인정결석', '2026.03.12.(목)', None, '현장체험학습(제주)', None],
    [14, '학생14', '출석인정지각', '2026.03.17.(화)', '조회,1교시', '병원 진료', '진료 확인서'],
    [18, '학생18', '미인정결석',   '2026.03.19.(목)', None, '무단', None],
    [21, '학생21', '출석인정결석', '2026.03.24.(화)', None, '가정 행사', '기타'],
    [25, '학생25', '출석인정결과', '2026.03.26.(목)', '4교시', '학교 행사', '담임교사 확인서'],
    [30, '학생30', '질병결석',     '2026.03.13.(금)', None, '독감', '소견서'],
    [30, '학생30', '질병결석',     '2026.03.16.(월)', None, '독감', '소견서'],
    [None, None, None, None, None, None, None],            # 빈 줄
]

wb = openpyxl.Workbook()
ws = wb.active
ws.append(HEADER)
for r in ROWS:
    ws.append(r)
wb.save(out / 'sample.xlsx')


def to_json(students):
    return [
        {k: (v.isoformat() if isinstance(v, date) else v) for k, v in s.items() if not k.startswith('_')}
        for s in students
    ]


plain = ref_parser.parse_neis(str(out / 'sample.xlsx'))

# 연속 결석을 수동 병합한 경우(종료일이 시작일과 다름)도 비교한다
merged = []
skip = set()
for i, s in enumerate(plain):
    if i in skip:
        continue
    s = dict(s)
    if s['유형'] == '결석' and i + 1 < len(plain):
        nx = plain[i + 1]
        if nx['이름'] == s['이름'] and nx['결석종류'] == s['결석종류']:
            s['종료일'] = nx['시작일']
            skip.add(i + 1)
    merged.append(s)

(out / 'students_plain.json').write_text(json.dumps(to_json(plain), ensure_ascii=False, indent=1), encoding='utf-8')
(out / 'students_merged.json').write_text(json.dumps(to_json(merged), ensure_ascii=False, indent=1), encoding='utf-8')

ref_builder.build_hwpx(merged, '2', '3', '홍길동', str(out / 'out_merged.hwpx'))
ref_builder.build_hwpx(plain, '1', '12', '', str(out / 'out_plain.hwpx'))
print('ok', len(plain), len(merged))
