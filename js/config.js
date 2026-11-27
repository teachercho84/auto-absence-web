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

export function saveConfig(cfg) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cfg));
    return true;
  } catch {
    return false;
  }
}
