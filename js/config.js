// 설정 저장/불러오기 (브라우저 localStorage — 서버로 전송되지 않음)
const KEY = 'auto-absence-web:config:v1';

// 설정 표의 행(출결구분)과 열(종류). 나이스의 실제 표기는 확인되면 여기만 고치면 된다.
export const ROWS = ['질병', '미인정', '기타', '출석인정'];
export const COLS = ['결석', '지각', '조퇴', '결과'];

export function kindKey(row, col) {
  return row + col;           // 예: '질병결석', '출석인정조퇴'
}

export function emptyConfig() {
  return { school: '', grade: '1', classNum: '', teacher: '', kinds: {}, keywords: [] };
}

export function loadConfig() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const cfg = JSON.parse(raw);
    return { ...emptyConfig(), ...cfg };
  } catch {
    return null;
  }
}

// ── 내보내기 / 가져오기 (JSON 파일) ────────────────────────────────────────
const APP_ID = 'auto-absence-web';
const VALID_KINDS = new Set(ROWS.flatMap((r) => COLS.map((c) => kindKey(r, c))));

export function exportConfig(cfg) {
  const c = { ...emptyConfig(), ...cfg };
  return JSON.stringify({
    app: APP_ID,
    version: 1,
    school: c.school,
    grade: c.grade,
    classNum: c.classNum,
    teacher: c.teacher,
    kinds: c.kinds,
    keywords: c.keywords,
  }, null, 2);
}

/** 내보낸 파일의 글자를 검증해 설정 객체로 돌려준다. 잘못된 파일이면 한국어 메시지로 throw. */
export function parseImportedConfig(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('설정 파일을 읽을 수 없어요. 이 사이트에서 내보낸 .json 파일이 맞는지 확인해 주세요.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.app !== APP_ID) {
    throw new Error('이 사이트에서 내보낸 설정 파일이 아닌 것 같아요.');
  }
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const kinds = {};
  if (data.kinds && typeof data.kinds === 'object' && !Array.isArray(data.kinds)) {
    for (const [k, v] of Object.entries(data.kinds)) {
      if (v === true && VALID_KINDS.has(k)) kinds[k] = true;
    }
  }
  const keywords = [];
  if (Array.isArray(data.keywords)) {
    for (const k of data.keywords) {
      const s = str(k);
      if (s && !keywords.includes(s)) keywords.push(s);
    }
  }
  const grade = str(data.grade);
  return {
    ...emptyConfig(),
    school: str(data.school),
    grade: ['1', '2', '3'].includes(grade) ? grade : '1',
    classNum: str(data.classNum),
    teacher: str(data.teacher),
    kinds,
    keywords,
  };
}

export function saveConfig(cfg) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cfg));
    return true;
  } catch {
    return false;
  }
}
