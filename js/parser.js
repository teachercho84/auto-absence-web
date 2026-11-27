// 나이스 월별 출결 현황 Excel 파서 (parser.py 포팅)
// 날짜는 'YYYY-MM-DD' 문자열로 다룬다 (시간대 문제 없이 평일 계산).

const TYPES = ['결석', '지각', '조퇴', '결과'];

// ── 날짜 유틸 ───────────────────────────────────────────────────────────────
export function isoToUTC(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function utcToIso(dt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(iso, n) {
  const dt = isoToUTC(iso);
  dt.setUTCDate(dt.getUTCDate() + n);
  return utcToIso(dt);
}

export function isWeekday(iso) {
  const w = isoToUTC(iso).getUTCDay();   // 0=일, 6=토
  return w >= 1 && w <= 5;
}

export function nextWeekday(iso) {
  let next = addDays(iso, 1);
  while (!isWeekday(next)) next = addDays(next, 1);
  return next;
}

export function countWeekdays(startIso, endIso) {
  let n = 0;
  for (let cur = startIso; cur <= endIso; cur = addDays(cur, 1)) {
    if (isWeekday(cur)) n += 1;
  }
  return n;
}

// '2026.03.11.(화)' → '2026-03-11'
export function parseDate(val) {
  if (val === null || val === undefined || val === '') return null;
  const m = /^(\d{4})\.(\d{2})\.(\d{2})\./.exec(String(val).trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  // 2026.02.31 같은 없는 날짜는 건너뛴다
  return utcToIso(isoToUTC(iso)) === iso ? iso : null;
}

// '조회,1교시,3교시,7교시,종례' → ['1', '7'] — 숫자 교시만 추출
export function parsePeriods(val) {
  if (val === null || val === undefined || val === '') return ['', ''];
  const nums = [];
  for (const part of String(val).split(',')) {
    const m = /^(\d+)교시/.exec(part.trim());
    if (m) nums.push(parseInt(m[1], 10));
  }
  if (!nums.length) return ['', ''];
  return [String(Math.min(...nums)), String(Math.max(...nums))];
}

// 지각이 조회에만 해당하는 경우(결시교시에 숫자 교시 없이 '조회'만 있음)의 표시값.
// 시작교시·종료교시 둘 다 이 값을 넣어 두고, 양식에는 교시 없이 '조회'만 적는다.
export const JOHOE = '조회';

export function isOnlyJohoe(val) {
  if (val === null || val === undefined || val === '') return false;
  const parts = String(val).split(',').map((p) => p.trim());
  return parts.includes(JOHOE) && !parts.some((p) => /^\d+교시/.test(p));
}

// ── 출결구분 → 양식 칸 매핑 ─────────────────────────────────────────────────
// 출결구분 문자열(예: '질병결석', '출석인정조퇴')의 끝 두 글자가 유형(결석/지각/조퇴/결과),
// 앞부분이 분류(질병/미인정/기타/출석인정)다. 양식에는 다음 칸만 있다.
//   결석: 인정결석 / 질병결석 / 기타결석
//   지각·조퇴·결과: 인정○○ / 기타○○
export function describeKind(kind) {
  const type = TYPES.find((t) => kind.endsWith(t));
  if (!type) return null;
  const head = kind.slice(0, kind.length - type.length);
  if (type === '결석') {
    const 결석종류 = head === '출석인정' ? '인정' : head === '질병' ? '질병' : '기타';
    return { type, 결석종류, 조퇴종류: '' };
  }
  const prefix = head === '출석인정' ? '인정' : '기타';
  return { type, 결석종류: '', 조퇴종류: prefix + type };
}

function sortKey(s) {
  const n = parseInt(s['번호'], 10);
  return Number.isNaN(n) ? 0 : n;
}

export function sortStudents(list) {
  return [...list].sort((a, b) => {
    const d = sortKey(a) - sortKey(b);
    if (d) return d;
    return a['시작일'] < b['시작일'] ? -1 : a['시작일'] > b['시작일'] ? 1 : 0;
  });
}

// ── 본체 ────────────────────────────────────────────────────────────────────
/**
 * rows: 2차원 배열(첫 줄은 머리글). config: { kinds: {'질병결석': true, ...}, keywords: [...] }
 * 반환: { students, excluded, skipped }
 *   students: 결석계 작성 대상 (builder 호환 형식)
 *   excluded: 대상이지만 사유 키워드 때문에 빠진 건 ({...student, 키워드})
 *   skipped:  결석계 대상이 아닌 출결구분이라 건너뛴 줄 수
 *   skippedRows: 건너뛴 줄 중 일자를 읽을 수 있는 것의 목록 (번호·이름·출결구분·시작일·사유)
 */
export function parseRows(rows, config) {
  const kinds = config.kinds || {};
  const keywords = (config.keywords || []).map((k) => k.trim()).filter(Boolean);

  // 머리글: '출결구분'이 들어 있는 첫 줄 (제목 줄이 위에 있어도 동작)
  let headerIdx = rows.findIndex((r) => r.some((c) => String(c ?? '').trim() === '출결구분'));
  if (headerIdx < 0) {
    throw new Error('나이스 출결 파일이 아닌 것 같습니다. “출결구분” 열을 찾을 수 없어요.');
  }
  const header = rows[headerIdx].map((c) => (c === null || c === undefined ? '' : String(c).trim()));
  const col = (row, name) => {
    const idx = header.indexOf(name);
    if (idx < 0) return '';
    const val = row[idx];
    return val === null || val === undefined ? '' : String(val).trim();
  };

  const students = [];
  const excluded = [];
  const skippedRows = [];
  let skipped = 0;

  // 건너뛴 줄을 목록에도 남긴다. 일자를 읽을 수 없는 줄은 목록에서만 뺀다(개수는 그대로 센다).
  const skip = (row, 출결구분) => {
    skipped += 1;
    const 일자 = parseDate(col(row, '일자'));
    if (!일자) return;
    skippedRows.push({
      '번호': col(row, '번호'),
      '이름': col(row, '성명'),
      '출결구분': 출결구분,
      '시작일': 일자,
      '사유': col(row, '사유'),
    });
  };

  for (const row of rows.slice(headerIdx + 1)) {
    if (!row.some((c) => c !== null && c !== undefined && !['', 'None'].includes(String(c).trim()))) continue;

    const 출결구분 = col(row, '출결구분');
    if (!kinds[출결구분]) { skip(row, 출결구분); continue; }
    const info = describeKind(출결구분);
    if (!info) { skip(row, 출결구분); continue; }

    const 시작일 = parseDate(col(row, '일자'));
    if (!시작일) continue;

    const 사유 = col(row, '사유');
    let 시작교시 = '';
    let 종료교시 = '';
    if (info.type !== '결석') {
      const raw = col(row, '결시교시');
      if (info.type === '지각' && isOnlyJohoe(raw)) 시작교시 = 종료교시 = JOHOE;
      else [시작교시, 종료교시] = parsePeriods(raw);
    }

    const student = {
      '번호': col(row, '번호'),
      '이름': col(row, '성명'),
      '학부모': '',
      '유형': info.type,
      '시작일': 시작일,
      '종료일': 시작일,
      '시작교시': 시작교시,
      '종료교시': 종료교시,
      '결석종류': info.결석종류,
      '조퇴종류': info.조퇴종류,
      '출결구분': 출결구분,
      '사유': 사유,
      '증빙서류': col(row, '증빙서류'),
    };

    const hit = keywords.find((k) => 사유.includes(k));
    if (hit) excluded.push({ ...student, '키워드': hit });
    else students.push(student);
  }

  return {
    students: sortStudents(students),
    excluded: sortStudents(excluded),
    skipped,
    skippedRows: sortStudents(skippedRows),
  };
}

/** 브라우저에서 파일(ArrayBuffer)을 읽는다. SheetJS(XLSX)가 전역으로 로드되어 있어야 한다. */
export function readSheetRows(arrayBuffer, XLSXlib = globalThis.XLSX) {
  if (!XLSXlib) throw new Error('엑셀 읽기 도구를 불러오지 못했습니다. 페이지를 새로고침해 주세요.');
  let wb;
  try {
    wb = XLSXlib.read(arrayBuffer, { type: 'array', cellDates: false });
  } catch {
    throw new Error('엑셀 파일을 열 수 없습니다. 나이스에서 내려받은 .xlsx 파일이 맞는지 확인해 주세요.');
  }
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return XLSXlib.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
}

// ── 연속 결석 병합 / 해제 (app.py의 수동 병합과 같은 규칙) ───────────────────
export function mergeStudents(list) {
  if (list.length < 2) throw new Error('2개 이상 선택해 주세요.');
  if (new Set(list.map((s) => s['이름'])).size > 1) throw new Error('같은 학생의 항목만 병합할 수 있어요.');
  if (new Set(list.map((s) => s['유형'] + '|' + s['결석종류'])).size > 1) {
    throw new Error('같은 유형의 항목만 병합할 수 있어요.');
  }
  const sorted = [...list].sort((a, b) => (a['시작일'] < b['시작일'] ? -1 : 1));
  return {
    ...sorted[0],
    '종료일': sorted[sorted.length - 1]['시작일'],
    '_원본': sorted.map((s) => ({ ...s })),
  };
}

export function splitStudent(student) {
  if (!student['_원본']) throw new Error('병합된 항목이 아닙니다.');
  return student['_원본'].map((s) => ({ ...s }));
}
