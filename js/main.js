// 화면 연결: 설정 → 파일 올리기 → 미리보기(수정·병합) → 생성 후 내려받기.
// 파일은 이 브라우저 안에서만 읽고 처리하며 어디로도 전송하지 않는다.
import { ROWS, COLS, kindKey, emptyConfig, loadConfig, saveConfig, exportConfig, parseImportedConfig } from './config.js';
import { parseRows, readSheetRows, mergeStudents, splitStudent, isoToUTC, utcToIso, JOHOE } from './parser.js';
import { buildHwpx } from './builder.js';

const $ = (id) => document.getElementById(id);
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const PROOFS = ['', '진단서', '소견서', '진료 확인서', '처방전', '공문', '담임교사 확인서', '기타'];
const TEMPLATE_URL = 'assets/template.hwpx';

let config = loadConfig();
let students = [];               // 미리보기 표의 현재 내용
let excluded = [];               // 제외 키워드 때문에 빠진 건
let skipped = 0;                 // 결석계 대상이 아닌 출결구분이라 건너뛴 줄 수
let skippedRows = [];            // 건너뛴 줄 중 목록으로 보여줄 것 (일자를 읽은 줄)
let selected = new Set();        // 선택된 행 (학생 객체)
let loaded = null;               // { name, buffer } 마지막으로 올린 파일
let sortCol = null;
let sortAsc = true;
let templateBytes = null;
let kwDraft = [];

// ── 메시지 ─────────────────────────────────────────────────────────────────
function showError(msg) {
  const b = $('errorBanner');
  b.textContent = msg;
  b.hidden = !msg;
}

function toolbarMsg(msg, isError = false) {
  const el = $('toolbarMsg');
  el.textContent = msg;
  el.hidden = !msg;
  el.classList.toggle('is-error', isError);
}

function genStatus(msg, isError = false) {
  const el = $('genStatus');
  el.textContent = msg;
  el.hidden = !msg;
  el.classList.toggle('is-error', isError);
}

// ── 설정 창 ────────────────────────────────────────────────────────────────
const dlg = $('settingsDialog');

function buildMatrix() {
  const body = $('kindMatrix').querySelector('tbody');
  body.innerHTML = '';
  for (const row of ROWS) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = row;
    tr.append(th);
    for (const col of COLS) {
      const td = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.key = kindKey(row, col);
      input.setAttribute('aria-label', row + ' ' + col);
      td.append(input);
      tr.append(td);
    }
    body.append(tr);
  }
}

function renderChips() {
  const box = $('kwChips');
  box.innerHTML = '';
  kwDraft.forEach((kw, i) => {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.append(document.createTextNode(kw));
    const x = document.createElement('button');
    x.type = 'button';
    x.textContent = '×';
    x.setAttribute('aria-label', kw + ' 삭제');
    x.addEventListener('click', () => { kwDraft.splice(i, 1); renderChips(); });
    chip.append(x);
    box.append(chip);
  });
}

function addKeyword() {
  const v = $('kwInput').value.trim();
  if (v && !kwDraft.includes(v)) kwDraft.push(v);
  $('kwInput').value = '';
  renderChips();
  $('kwInput').focus();
}

// 설정 값을 폼에 채운다 (열 때와 가져오기에서 같이 쓴다)
function fillSettingsForm(c) {
  $('cfgSchool').value = c.school;
  $('cfgGrade').value = c.grade;
  $('cfgClass').value = c.classNum;
  $('cfgTeacher').value = c.teacher;
  $('kindMatrix').querySelectorAll('input').forEach((el) => { el.checked = !!c.kinds[el.dataset.key]; });
  kwDraft = [...c.keywords];
  renderChips();
  $('settingsError').hidden = true;
  $('settingsNotice').hidden = true;
  $('cfgSchool').removeAttribute('aria-invalid');
}

// 폼에 지금 적혀 있는 값 (저장 전이라도 내보내기에 그대로 쓴다)
function readSettingsForm() {
  const kinds = {};
  $('kindMatrix').querySelectorAll('input').forEach((el) => { if (el.checked) kinds[el.dataset.key] = true; });
  const keywords = [...kwDraft];
  const pending = $('kwInput').value.trim();
  if (pending && !keywords.includes(pending)) keywords.push(pending);
  return {
    school: $('cfgSchool').value.trim(),
    grade: $('cfgGrade').value,
    classNum: $('cfgClass').value.trim(),
    teacher: $('cfgTeacher').value.trim(),
    kinds,
    keywords,
  };
}

function openSettings() {
  fillSettingsForm(config || emptyConfig());
  $('settingsCancel').hidden = !config;       // 설정이 없으면 닫기 없이 반드시 저장하게 한다
  if (!dlg.open) dlg.showModal();
}

function settingsFileName() {
  return '결석신고서_설정.json';
}

function exportSettings() {
  saveBlob(exportConfig(readSettingsForm()), settingsFileName());
  const err = $('settingsError');
  err.textContent = '';
  err.hidden = true;
}

async function importSettings(file) {
  if (!file) return;
  const err = $('settingsError');
  try {
    const imported = parseImportedConfig(await file.text());
    fillSettingsForm(imported);
    err.hidden = true;
    $('settingsNotice').textContent = '설정 파일을 불러왔어요. 내용을 확인하고 저장을 눌러 주세요.';
    $('settingsNotice').hidden = false;
  } catch (e) {
    $('settingsNotice').hidden = true;
    err.textContent = e.message || '설정 파일을 불러오지 못했어요.';
    err.hidden = false;
  }
}

function saveSettings(e) {
  e.preventDefault();
  const school = $('cfgSchool').value.trim();
  const kinds = {};
  $('kindMatrix').querySelectorAll('input').forEach((el) => { if (el.checked) kinds[el.dataset.key] = true; });

  const problems = [];
  if (!school) problems.push('학교 이름을 입력해 주세요.');
  if (!Object.keys(kinds).length) problems.push('결석계를 작성하는 경우를 하나 이상 선택해 주세요.');
  if (problems.length) {
    $('settingsError').textContent = problems.join('\n');
    $('settingsError').hidden = false;
    if (!school) { $('cfgSchool').setAttribute('aria-invalid', 'true'); $('cfgSchool').focus(); }
    return;
  }
  const pending = $('kwInput').value.trim();          // 입력칸에 남은 키워드도 저장
  if (pending && !kwDraft.includes(pending)) kwDraft.push(pending);
  $('kwInput').value = '';

  const before = config ? JSON.stringify([config.kinds, config.keywords]) : null;
  config = {
    school,
    grade: $('cfgGrade').value,
    classNum: $('cfgClass').value.trim(),
    teacher: $('cfgTeacher').value.trim(),
    kinds,
    keywords: [...kwDraft],
  };
  if (!saveConfig(config)) {
    showError('이 브라우저에서는 설정을 저장할 수 없어요. 비공개 창이거나 저장이 차단되어 있는지 확인해 주세요. 이번 방문 동안에만 적용됩니다.');
  }
  dlg.close();
  syncMainFields();
  refreshSummary();

  // 기준이 바뀌었는데 이미 파일을 올렸다면 새 기준으로 다시 읽는다
  if (loaded && before !== JSON.stringify([config.kinds, config.keywords])) {
    if (parseLoaded()) {
      toolbarMsg('설정이 바뀌어 파일을 다시 읽었어요. 직접 수정하거나 병합한 내용은 초기화됐습니다.');
    }
  }
}

// ── 메인 화면의 학급 정보 ──────────────────────────────────────────────────
function syncMainFields() {
  const on = !!config;
  for (const id of ['mainGrade', 'mainClass', 'mainTeacher']) $(id).disabled = !on;
  if (!on) return;
  $('mainGrade').value = config.grade;
  $('mainClass').value = config.classNum;
  $('mainTeacher').value = config.teacher;
}

function persistMainFields() {
  if (!config) return;
  config = {
    ...config,
    grade: $('mainGrade').value,
    classNum: $('mainClass').value.trim(),
    teacher: $('mainTeacher').value.trim(),
  };
  if (!saveConfig(config)) showError('학급 정보를 이 브라우저에 저장하지 못했어요. 이번 방문 동안에만 적용됩니다.');
  refreshSummary();
}

function refreshSummary() {
  let text = '설정을 먼저 입력해 주세요.';
  if (config) {
    const parts = [config.school];
    if (config.classNum) parts.push(`${config.grade}학년 ${config.classNum}반`);
    if (config.teacher) parts.push(`담임 ${config.teacher}`);
    text = parts.join(' · ');
  }
  $('schoolSummary').textContent = text;
  const locked = !config;
  $('dropzone').classList.toggle('is-disabled', locked);
  $('fileInput').disabled = locked;
}

// ── 표시용 변환 ────────────────────────────────────────────────────────────
function fmtDay(iso) {
  const d = isoToUTC(iso);
  return `${d.getUTCMonth() + 1}.${d.getUTCDate()}(${WEEK[d.getUTCDay()]})`;
}
const isMerged = (s) => !!s['_원본'];
const fmtDate = (s) => (s['종료일'] && s['종료일'] !== s['시작일']
  ? `${fmtDay(s['시작일'])} ~ ${fmtDay(s['종료일'])}` : fmtDay(s['시작일']));
const fmtPeriods = (s) => (s['시작교시'] === JOHOE ? JOHOE : s['시작교시'] ? `${s['시작교시']}~${s['종료교시']}` : '');
const kindLabel = (s) => s['출결구분'] || s['유형'];

// ── 파일 읽기 ──────────────────────────────────────────────────────────────
function parseLoaded() {
  try {
    const result = parseRows(readSheetRows(loaded.buffer), config);
    students = result.students;
    excluded = result.excluded;
    skipped = result.skipped;
    skippedRows = result.skippedRows;
    selected = new Set();
    sortCol = null;
    toolbarMsg('');
    genStatus('');
    showError('');
    renderAll();
    return true;
  } catch (e) {
    clearLoaded();
    showError(e.message);
    return false;
  }
}

async function loadFile(file) {
  if (!file) return;
  if (!config) { openSettings(); return; }
  if (!/\.(xlsx|xls|xlsm)$/i.test(file.name)) {
    showError('엑셀 파일(.xlsx, .xls)만 올릴 수 있어요.');
    return;
  }
  try {
    loaded = { name: file.name, buffer: await file.arrayBuffer() };
  } catch {
    showError('파일을 읽지 못했어요. 파일이 열려 있거나 이동되지 않았는지 확인한 뒤 다시 올려 주세요.');
    return;
  }
  parseLoaded();
}

function clearLoaded() {
  loaded = null;
  students = [];
  excluded = [];
  skipped = 0;
  skippedRows = [];
  selected = new Set();
  sortCol = null;
  $('previewCard').hidden = true;
  $('generateCard').hidden = true;
  renderDropzone();
}

function resetAll() {
  if (!confirm('불러온 파일과 수정한 내용이 모두 지워집니다. 초기화할까요?')) return;
  clearLoaded();
  toolbarMsg('');
  genStatus('');
  showError('');
}

function renderDropzone() {
  $('resetAll').hidden = !loaded;
  const main = document.querySelector('#dropzone .dropzone-main');
  main.textContent = '';
  if (loaded) {
    const name = document.createElement('span');
    name.className = 'dropzone-file';
    name.textContent = loaded.name;
    main.append(name, document.createTextNode(' — 다른 파일을 끌어다 놓거나 클릭하면 바꿀 수 있어요'));
  } else {
    main.textContent = '나이스 월별 출결 현황 Excel을 끌어다 놓거나 클릭해서 선택하세요';
  }
}

// ── 미리보기 표 ────────────────────────────────────────────────────────────
function renderAll() {
  renderDropzone();
  renderExcluded();
  renderTable();
  $('previewCard').hidden = false;
}

function renderExcluded() {
  const box = $('excludedBox');
  const list = $('excludedList');
  const skipList = $('skippedList');
  list.innerHTML = '';
  skipList.innerHTML = '';
  const total = excluded.length + skippedRows.length;
  box.classList.toggle('is-empty', total === 0);
  box.open = total > 0;                       // 빠진 건이 있으면 펼쳐서 바로 보여준다

  const parts = [];
  if (excluded.length) parts.push(`키워드로 제외 ${excluded.length}건`);
  if (skippedRows.length) parts.push(`대상 아님 ${skippedRows.length}건`);
  $('excludedSummary').textContent = total ? `제외된 건 · ${parts.join(' · ')}` : '제외된 건이 없습니다';

  $('excludedKwSection').hidden = excluded.length === 0;
  $('excludedKwTitle').textContent = `사유 키워드로 제외 ${excluded.length}건`;
  for (const r of excluded) {
    const li = document.createElement('li');
    const at = r['사유'].indexOf(r['키워드']);
    const mark = document.createElement('mark');
    mark.textContent = r['키워드'];
    li.append(
      `${r['이름']} · ${kindLabel(r)} · ${fmtDay(r['시작일'])} · 사유 “`,
      r['사유'].slice(0, at), mark, r['사유'].slice(at + r['키워드'].length), '”',
    );
    list.append(li);
  }

  $('skippedSection').hidden = skippedRows.length === 0;
  $('skippedTitle').textContent = `결석계 대상이 아닌 출결구분 ${skippedRows.length}건`;
  for (const r of skippedRows) {
    const li = document.createElement('li');
    const reason = r['사유'] ? ` · 사유 “${r['사유']}”` : '';
    li.textContent = `${r['이름']} · ${r['출결구분'] || '(출결구분 없음)'} · ${fmtDay(r['시작일'])}${reason}`;
    skipList.append(li);
  }
}

function makeCell(text, { editField = null, locked = false, tip = '' } = {}) {
  const td = document.createElement('td');
  if (editField) { td.className = 'cell-edit'; td.dataset.field = editField; }
  if (locked) td.classList.add('cell-locked');
  if (tip) td.title = tip;
  if (text) td.textContent = text;
  else { td.textContent = '—'; td.classList.add('empty-cell'); }
  return td;
}

function renderTable() {
  const n = students.length;
  $('countLabel').textContent = skipped ? `${n}건 (결석계 대상이 아닌 ${skipped}줄은 건너뜀)` : `${n}건`;
  $('generateCard').hidden = n === 0;
  $('generateHint').textContent = `${n}건을 한 파일(.hwpx)로 만들어 내려받습니다.`;
  $('mergeBtn').disabled = $('splitBtn').disabled = $('deleteBtn').disabled = n === 0;

  const body = $('previewBody');
  body.innerHTML = '';
  if (!n) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 8;
    td.className = 'empty-state';
    td.textContent = '표시할 결석계 대상이 없습니다. 설정(⚙)에서 결석계를 작성하는 경우를 확인하거나, 파일을 다시 올려 주세요.';
    tr.append(td);
    body.append(tr);
    return;
  }

  for (const s of students) {
    const tr = document.createElement('tr');
    tr._student = s;
    tr.classList.toggle('is-selected', selected.has(s));

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = selected.has(s);
    cb.setAttribute('aria-label', `${s['이름']} ${fmtDate(s)} 선택`);
    cb.addEventListener('change', () => {
      if (cb.checked) selected.add(s); else selected.delete(s);
      tr.classList.toggle('is-selected', cb.checked);
    });
    const tdCb = document.createElement('td');
    tdCb.append(cb);
    tr.append(tdCb);

    tr.append(makeCell(s['번호'], { editField: '번호' }));
    tr.append(makeCell(s['이름'], { editField: '이름' }));

    const tdKind = document.createElement('td');
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = kindLabel(s);
    tdKind.append(tag);
    if (isMerged(s)) {
      const m = document.createElement('span');
      m.className = 'tag tag-merged';
      m.textContent = `병합 ${s['_원본'].length}건`;
      tdKind.append(m);
    }
    tr.append(tdKind);

    tr.append(isMerged(s)
      ? makeCell(fmtDate(s), { locked: true, tip: '병합을 해제한 뒤 날짜를 수정해 주세요' })
      : makeCell(fmtDate(s), { editField: '일자' }));
    tr.append(s['유형'] === '결석'
      ? makeCell('', { locked: true, tip: '결석은 교시를 적지 않아요' })
      : makeCell(fmtPeriods(s), { editField: '결시교시' }));
    tr.append(makeCell(s['사유'], { editField: '사유' }));
    tr.append(makeCell(s['증빙서류'], { editField: '증빙서류' }));
    body.append(tr);
  }
}

// ── 정렬 ───────────────────────────────────────────────────────────────────
function sortValue(s, col) {
  switch (col) {
    case '번호': return parseInt(s['번호'], 10) || 0;
    case '일자': return s['시작일'];
    case '유형': return kindLabel(s);
    case '결시교시': return parseInt(s['시작교시'], 10) || 0;
    default: return s[col] || '';
  }
}

function sortBy(col) {
  if (sortCol === col) sortAsc = !sortAsc;
  else { sortCol = col; sortAsc = true; }
  const dir = sortAsc ? 1 : -1;
  students.sort((a, b) => {
    const x = sortValue(a, col);
    const y = sortValue(b, col);
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  });
  document.querySelectorAll('#previewTable th[data-col]').forEach((th) => {
    const on = th.dataset.col === col;
    th.setAttribute('aria-sort', on ? (sortAsc ? 'ascending' : 'descending') : 'none');
    th.querySelector('.th-sort').textContent = th.dataset.col + (on ? (sortAsc ? ' ▲' : ' ▼') : '');
  });
  renderTable();
}

function initSortHeaders() {
  document.querySelectorAll('#previewTable th[data-col]').forEach((th) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'th-sort';
    btn.textContent = th.textContent;
    btn.title = '눌러서 정렬';
    btn.addEventListener('click', () => sortBy(th.dataset.col));
    th.textContent = '';
    th.append(btn);
  });
}

// ── 병합 / 해제 ────────────────────────────────────────────────────────────
function selectedList() {
  return students.filter((s) => selected.has(s));      // 표에 보이는 순서대로
}

function mergeSelected() {
  const list = selectedList();
  try {
    const flat = list.flatMap((s) => (isMerged(s) ? s['_원본'] : [s]));
    const merged = mergeStudents(flat);
    const at = students.indexOf(list[0]);
    students = students.filter((s) => !selected.has(s));
    students.splice(at, 0, merged);
    selected = new Set();
    toolbarMsg(`${flat.length}건을 하나로 병합했어요.`);
    renderTable();
  } catch (e) {
    toolbarMsg(e.message, true);
  }
}

function deleteSelected() {
  const list = selectedList();
  if (!list.length) { toolbarMsg('삭제할 항목을 선택해 주세요.', true); return; }
  students = students.filter((s) => !selected.has(s));
  selected = new Set();
  toolbarMsg(`${list.length}건을 삭제했어요. 파일을 다시 올리면 복구돼요.`);
  renderTable();
}

function splitSelected() {
  const list = selectedList();
  if (list.length !== 1) { toolbarMsg('해제할 항목을 1개 선택해 주세요.', true); return; }
  try {
    const parts = splitStudent(list[0]);
    const at = students.indexOf(list[0]);
    students.splice(at, 1, ...parts);
    selected = new Set();
    toolbarMsg('병합을 해제했어요.');
    renderTable();
  } catch (e) {
    toolbarMsg(e.message, true);
  }
}

// ── 셀 편집 (더블클릭) ─────────────────────────────────────────────────────
function normalizeDate(text) {
  const m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\.?$/.exec(text.trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return utcToIso(isoToUTC(iso)) === iso ? iso : null;
}

function applyEdit(s, field, raw) {
  const val = raw.trim();
  switch (field) {
    case '번호':
      if (val && !/^\d+$/.test(val)) return '번호는 숫자로 입력해 주세요.';
      s['번호'] = val;
      return null;
    case '이름':
      if (!val) return '이름은 비워 둘 수 없어요.';
      s['이름'] = val;
      return null;
    case '일자': {
      const iso = normalizeDate(val);
      if (!iso) return '날짜는 2026-03-11 형식으로 입력해 주세요.';
      s['시작일'] = iso;
      s['종료일'] = iso;
      return null;
    }
    case '결시교시': {
      if (!val) { s['시작교시'] = ''; s['종료교시'] = ''; return null; }
      if (val === JOHOE) {
        if (s['유형'] !== '지각') return '‘조회’만 적는 건 지각에서만 쓸 수 있어요.';
        s['시작교시'] = JOHOE;
        s['종료교시'] = JOHOE;
        return null;
      }
      const m = /^(\d+)\s*(?:~\s*(\d+))?$/.exec(val);
      if (!m) return '결시교시는 1~6처럼 입력해 주세요. (한 교시만이면 3, 조회만 늦은 지각이면 조회)';
      const a = m[1];
      const b = m[2] || m[1];
      if (parseInt(b, 10) < parseInt(a, 10)) return '결시교시의 끝이 시작보다 앞설 수 없어요.';
      s['시작교시'] = a;
      s['종료교시'] = b;
      return null;
    }
    default:
      s[field] = val;
      return null;
  }
}

function rawValue(s, field) {
  if (field === '일자') return s['시작일'];
  if (field === '결시교시') return fmtPeriods(s);
  return s[field] || '';
}

function startEdit(td) {
  if (td.classList.contains('cell-editing')) return;
  const s = td.parentElement._student;
  const field = td.dataset.field;
  const current = rawValue(s, field);
  let control;
  if (field === '증빙서류') {
    control = document.createElement('select');
    const options = PROOFS.includes(current) ? PROOFS : [...PROOFS, current];   // 파일에 있던 값도 보존
    for (const p of options) {
      const o = document.createElement('option');
      o.value = p;
      o.textContent = p || '(없음)';
      control.append(o);
    }
    control.value = current;
  } else {
    control = document.createElement('input');
    control.type = 'text';
    control.value = current;
  }
  control.setAttribute('aria-label', `${s['이름']} ${field} 수정`);
  td.classList.add('cell-editing');
  td.textContent = '';
  td.append(control);
  control.focus();
  if (control.select) control.select();

  let finished = false;
  const finish = (save) => {
    if (finished) return;
    finished = true;
    if (save) {
      const err = applyEdit(s, field, control.value);
      if (err) toolbarMsg(err, true); else toolbarMsg('');
    }
    renderTable();
  };
  control.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Tab') { if (e.key === 'Enter') e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  control.addEventListener('blur', () => finish(true));
  if (field === '증빙서류') control.addEventListener('change', () => finish(true));
}

// ── 생성 · 내려받기 ────────────────────────────────────────────────────────
async function fetchTemplate() {
  if (templateBytes) return templateBytes;
  let res;
  try {
    res = await fetch(TEMPLATE_URL);
  } catch {
    res = null;
  }
  if (!res || !res.ok) {
    throw new Error('결석신고서 양식 파일을 불러오지 못했어요. 인터넷 연결을 확인하고 페이지를 새로고침해 주세요. (파일을 직접 열었다면 웹 주소로 접속해야 합니다.)');
  }
  templateBytes = await res.arrayBuffer();
  return templateBytes;
}

function downloadName() {
  const first = students.map((s) => s['시작일']).sort()[0];
  const month = first ? Number(first.slice(5, 7)) : null;
  return month ? `결석신고서_출력(${month}월).hwpx` : '결석신고서_출력.hwpx';
}

function saveBlob(bytes, name) {
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function generate() {
  if (!students.length || !config) return;
  const classInput = $('mainClass');
  const classNum = classInput.value.trim();
  if (!/^\d+$/.test(classNum)) {
    classInput.setAttribute('aria-invalid', 'true');
    classInput.focus();
    genStatus('반 번호를 숫자로 입력해 주세요.', true);
    return;
  }
  classInput.removeAttribute('aria-invalid');
  const btn = $('generateBtn');
  btn.disabled = true;
  genStatus('결석신고서를 만드는 중이에요…');
  try {
    const tpl = await fetchTemplate();
    const bytes = await buildHwpx(tpl, students, {
      grade: $('mainGrade').value,
      classNum,
      teacher: $('mainTeacher').value.trim(),
      school: config.school,
    }, (i, total) => { if (total) genStatus(`결석신고서를 만드는 중이에요… ${i}/${total}`); });
    const name = downloadName();
    saveBlob(bytes, name);
    genStatus(`결석신고서 ${students.length}건을 내려받았어요. (${name}) 한글에서 열어 내용을 확인해 주세요.`);
  } catch (e) {
    genStatus(`만들지 못했어요. ${e.message}`, true);
  } finally {
    btn.disabled = false;
  }
}

// ── 이벤트 연결 ────────────────────────────────────────────────────────────
buildMatrix();
initSortHeaders();
$('openSettings').addEventListener('click', openSettings);
$('settingsCancel').addEventListener('click', () => dlg.close());
$('settingsForm').addEventListener('submit', saveSettings);
$('kwAdd').addEventListener('click', addKeyword);
$('kwInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); addKeyword(); }
});
dlg.addEventListener('cancel', (e) => { if (!config) e.preventDefault(); });   // 첫 방문엔 Esc로 못 닫음

$('cfgExport').addEventListener('click', exportSettings);
$('cfgImport').addEventListener('click', () => $('cfgImportFile').click());
$('cfgImportFile').addEventListener('change', () => {
  const file = $('cfgImportFile').files[0];
  $('cfgImportFile').value = '';
  importSettings(file);
});

// 사용법 안내
const helpDlg = $('helpDialog');
$('openHelp').addEventListener('click', () => { if (!helpDlg.open) helpDlg.showModal(); });
$('helpClose').addEventListener('click', () => helpDlg.close());
helpDlg.addEventListener('click', (e) => { if (e.target === helpDlg) helpDlg.close(); });   // 바깥(배경)을 누르면 닫힘

$('mainGrade').addEventListener('change', persistMainFields);
$('mainTeacher').addEventListener('change', persistMainFields);
$('mainClass').addEventListener('change', persistMainFields);
$('mainClass').addEventListener('input', () => $('mainClass').removeAttribute('aria-invalid'));

$('fileInput').addEventListener('change', () => {
  const file = $('fileInput').files[0];
  $('fileInput').value = '';
  loadFile(file);
});
const dz = $('dropzone');
['dragenter', 'dragover'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add('is-over'); }));
['dragleave', 'drop'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.remove('is-over'); }));
dz.addEventListener('drop', (e) => loadFile(e.dataTransfer.files[0]));
// 상자 밖에 놓쳐도 브라우저가 파일을 열어 버리지 않게 막는다
['dragover', 'drop'].forEach((t) => window.addEventListener(t, (e) => e.preventDefault()));

$('previewBody').addEventListener('dblclick', (e) => {
  const td = e.target.closest('td.cell-edit');
  if (td) startEdit(td);
});
$('mergeBtn').addEventListener('click', mergeSelected);
$('splitBtn').addEventListener('click', splitSelected);
$('deleteBtn').addEventListener('click', deleteSelected);
$('resetAll').addEventListener('click', resetAll);
$('generateBtn').addEventListener('click', generate);

syncMainFields();
refreshSummary();
if (!config) openSettings();
