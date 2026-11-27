// 화면 흐름 점검: 실제 브라우저 대신 jsdom으로 index.html + js/main.js를 돌린다.
// (설정 → 파일 올리기 → 미리보기 → 수정·병합·정렬 → 생성/내려받기 → 설정 변경)
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { XLSX, sectionTexts } from './setup.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const CONFIG_KEY = 'auto-absence-web:config:v1';

const html = readFileSync(join(root, 'index.html'), 'utf-8').replace(/<script[\s\S]*?<\/script>/g, '');
const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
const { document } = window;

// 브라우저에는 있고 jsdom에는 없는 것들을 채운다
const downloads = [];
window.HTMLAnchorElement.prototype.click = function () { downloads.push({ name: this.download, href: this.href }); };
const dialogProto = window.HTMLDialogElement.prototype;
dialogProto.showModal = function () { this.setAttribute('open', ''); };
dialogProto.close = function () { this.removeAttribute('open'); };

const templateBytes = readFileSync(join(root, 'assets', 'template.hwpx'));
const blobs = new Map();
const realCreate = URL.createObjectURL.bind(URL);
URL.createObjectURL = (blob) => { const u = realCreate(blob); blobs.set(u, blob); return u; };

Object.assign(globalThis, {
  window,
  document,
  localStorage: window.localStorage,
  fetch: async () => ({
    ok: true,
    arrayBuffer: async () => templateBytes.buffer.slice(templateBytes.byteOffset, templateBytes.byteOffset + templateBytes.byteLength),
  }),
});

const BASE_CONFIG = {
  school: '한빛고등학교', grade: '2', classNum: '3', teacher: '홍길동',
  kinds: { '질병결석': true, '출석인정결석': true, '출석인정지각': true, '출석인정조퇴': true, '출석인정결과': true },
  keywords: ['현장체험학습'],
};
window.localStorage.setItem(CONFIG_KEY, JSON.stringify(BASE_CONFIG));
const savedConfig = () => JSON.parse(window.localStorage.getItem(CONFIG_KEY));

const HEADER = ['번호', '성명', '출결구분', '일자', '결시교시', '사유', '증빙서류'];
const DATA = [
  [3, '학생03', '질병결석', '2026.03.04.(수)', null, '감기', '진단서'],
  [3, '학생03', '질병결석', '2026.03.05.(목)', null, '감기', '진단서'],
  [7, '학생07', '출석인정조퇴', '2026.03.10.(화)', '조회,1교시,3교시,7교시,종례', '대회 참가', '공문'],
  [11, '학생11', '출석인정결석', '2026.03.12.(목)', null, '현장체험학습(제주)', null],
  [14, '학생14', '출석인정지각', '2026.03.17.(화)', '조회,1교시', '병원 진료', '진료 확인서'],
  [18, '학생18', '미인정결석', '2026.03.19.(목)', null, '무단', null],
];
function xlsxBuffer(aoa) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return out instanceof ArrayBuffer ? out : new Uint8Array(out).buffer;
}

const $ = (id) => document.getElementById(id);
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }));
const rows = () => Array.from($('previewBody').querySelectorAll('tr'));
const cell = (tr, i) => tr.children[i];            // 0=선택 1=번호 2=이름 3=유형 4=일자 5=결시교시 6=사유 7=증빙서류
const names = () => rows().map((tr) => cell(tr, 2).textContent);
const check = (tr, on) => { const cb = cell(tr, 0).querySelector('input'); cb.checked = on; fire(cb, 'change'); };

async function drop(file) {
  const ev = new window.Event('drop', { bubbles: true, cancelable: true });
  ev.dataTransfer = { files: [file] };
  $('dropzone').dispatchEvent(ev);
  await tick();
}
const dropData = (aoa = [HEADER, ...DATA], name = '출결현황.xlsx') =>
  drop({ name, arrayBuffer: async () => xlsxBuffer(aoa) });

const dbl = (td) => fire(td, 'dblclick');
function typeAndEnter(td, value) {
  const input = td.querySelector('input');
  assert.ok(input, '입력칸이 열려야 합니다');
  input.value = value;
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}

before(async () => {
  await import('../js/main.js');
});

test('저장된 설정이 있으면 설정창 없이 시작하고 요약을 보여준다', () => {
  assert.equal($('settingsDialog').hasAttribute('open'), false);
  assert.equal($('schoolSummary').textContent, '한빛고등학교 · 2학년 3반 · 담임 홍길동');
  assert.equal($('mainClass').value, '3');
  assert.equal($('previewCard').hidden, true);
});

test('파일을 올리면 설정 기준으로 걸러서 표에 보여준다', async () => {
  await dropData();
  assert.equal($('previewCard').hidden, false);
  assert.equal($('errorBanner').hidden, true);
  assert.deepEqual(names(), ['학생03', '학생03', '학생07', '학생14']);       // 현장체험학습·미인정결석 빠짐
  assert.equal($('countLabel').textContent, '4건 (결석계 대상이 아닌 1줄은 건너뜀)');
  assert.equal($('excludedSummary').textContent, '제외된 건 · 키워드로 제외 1건 · 대상 아님 1건');
  assert.equal($('excludedBox').open, true);                                 // 빠진 건이 있으면 펼쳐서 보여줌
  assert.equal($('excludedKwSection').hidden, false);
  assert.match($('excludedList').textContent, /학생11.*현장체험학습\(제주\)/);
  assert.equal($('skippedSection').hidden, false);
  assert.match($('skippedTitle').textContent, /결석계 대상이 아닌 출결구분 1건/);
  assert.match($('skippedList').textContent, /학생18 · 미인정결석 · 3\.19\(목\) · 사유 “무단”/);
  assert.match($('dropzone').textContent, /출결현황\.xlsx/);
  assert.equal($('generateCard').hidden, false);
  assert.equal(cell(rows()[2], 5).textContent, '1~7');                       // 조퇴 교시
  assert.ok(cell(rows()[0], 5).classList.contains('cell-locked'));           // 결석은 교시 칸 잠김
});

test('엑셀이 아닌 파일, 출결구분이 없는 파일은 이유를 알려주고 표를 숨긴다', async () => {
  await drop({ name: '메모.txt', arrayBuffer: async () => new ArrayBuffer(1) });
  assert.equal($('errorBanner').hidden, false);
  assert.match($('errorBanner').textContent, /엑셀 파일/);

  await dropData([['이름', '점수'], ['a', 1]], 'a.xlsx');
  assert.match($('errorBanner').textContent, /출결구분/);
  assert.equal($('previewCard').hidden, true);

  await dropData();                                  // 정상 파일로 복구
  assert.equal($('errorBanner').hidden, true);
  assert.equal(rows().length, 4);
});

test('셀을 더블클릭해 고치고, 잘못된 값은 이유를 알려주며 바뀌지 않는다', () => {
  dbl(cell(rows()[2], 6));
  typeAndEnter(cell(rows()[2], 6), '전국 대회 참가');
  assert.equal(cell(rows()[2], 6).textContent, '전국 대회 참가');

  dbl(cell(rows()[2], 5));
  typeAndEnter(cell(rows()[2], 5), '9~2');
  assert.match($('toolbarMsg').textContent, /끝이 시작보다/);
  assert.equal(cell(rows()[2], 5).textContent, '1~7');

  dbl(cell(rows()[2], 5));
  typeAndEnter(cell(rows()[2], 5), '2~4');
  assert.equal(cell(rows()[2], 5).textContent, '2~4');
  assert.equal($('toolbarMsg').hidden, true);

  dbl(cell(rows()[0], 1));
  typeAndEnter(cell(rows()[0], 1), '3a');
  assert.match($('toolbarMsg').textContent, /번호는 숫자/);
  assert.equal(cell(rows()[0], 1).textContent, '3');

  dbl(cell(rows()[3], 4));
  typeAndEnter(cell(rows()[3], 4), '2026-02-31');
  assert.match($('toolbarMsg').textContent, /날짜는 2026-03-11 형식/);
  dbl(cell(rows()[3], 4));
  typeAndEnter(cell(rows()[3], 4), '2026.03.18');
  assert.equal(cell(rows()[3], 4).textContent, '3.18(수)');
});

test('Esc로 편집을 취소하면 원래 값이 그대로다', () => {
  dbl(cell(rows()[2], 6));
  const input = cell(rows()[2], 6).querySelector('input');
  input.value = '취소될 값';
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(cell(rows()[2], 6).textContent, '전국 대회 참가');
});

test('증빙서류는 드롭다운으로 고른다', () => {
  dbl(cell(rows()[0], 7));
  const sel = cell(rows()[0], 7).querySelector('select');
  assert.ok(sel);
  assert.deepEqual(Array.from(sel.options).map((o) => o.value),
    ['', '진단서', '소견서', '진료 확인서', '처방전', '공문', '담임교사 확인서', '기타']);
  sel.value = '소견서';
  fire(sel, 'change');
  assert.equal(cell(rows()[0], 7).textContent, '소견서');
});

test('연속 결석을 병합하고, 다른 학생은 막고, 해제하면 원래대로 돌아온다', () => {
  check(rows()[0], true);
  check(rows()[1], true);
  fire($('mergeBtn'), 'click');
  assert.equal(rows().length, 3);
  assert.equal(cell(rows()[0], 4).textContent, '3.4(수) ~ 3.5(목)');
  assert.match(cell(rows()[0], 3).textContent, /병합 2건/);
  assert.ok(cell(rows()[0], 4).classList.contains('cell-locked'));

  check(rows()[0], true);
  check(rows()[1], true);
  fire($('mergeBtn'), 'click');
  assert.match($('toolbarMsg').textContent, /같은 학생/);
  assert.equal(rows().length, 3);

  for (const tr of rows()) check(tr, false);
  check(rows()[0], true);
  fire($('splitBtn'), 'click');
  assert.equal(rows().length, 4);
  assert.equal(cell(rows()[0], 4).textContent, '3.4(수)');
  fire($('splitBtn'), 'click');                      // 선택이 없으면 안내
  assert.match($('toolbarMsg').textContent, /1개 선택/);

  check(rows()[0], true);                            // 생성 확인을 위해 다시 병합
  check(rows()[1], true);
  fire($('mergeBtn'), 'click');
  assert.equal(rows().length, 3);
});

test('머리글을 누르면 정렬되고, 한 번 더 누르면 내림차순이 된다', () => {
  const btn = (col) => document.querySelector(`#previewTable th[data-col="${col}"] .th-sort`);
  fire(btn('이름'), 'click');
  assert.deepEqual(names(), ['학생03', '학생07', '학생14']);
  fire(btn('이름'), 'click');
  assert.deepEqual(names(), ['학생14', '학생07', '학생03']);
  assert.equal(document.querySelector('#previewTable th[data-col="이름"]').getAttribute('aria-sort'), 'descending');
  fire(btn('번호'), 'click');
  assert.deepEqual(names(), ['학생03', '학생07', '학생14']);
});

test('반 번호가 비어 있으면 생성하지 않고 알려준다', async () => {
  $('mainClass').value = '';
  fire($('mainClass'), 'change');
  fire($('generateBtn'), 'click');
  await tick();
  assert.match($('genStatus').textContent, /반 번호를 숫자로/);
  assert.equal($('mainClass').getAttribute('aria-invalid'), 'true');
  assert.equal(downloads.length, 0);
  $('mainClass').value = '3';
  fire($('mainClass'), 'change');
});

test('학급 정보를 고치면 브라우저에 저장되고 요약이 바뀐다', () => {
  $('mainTeacher').value = '김담임';
  fire($('mainTeacher'), 'change');
  assert.equal(savedConfig().teacher, '김담임');
  assert.equal($('schoolSummary').textContent, '한빛고등학교 · 2학년 3반 · 담임 김담임');
});

test('생성하면 수정·병합한 내용이 들어간 .hwpx가 내려받아진다', async () => {
  fire($('generateBtn'), 'click');
  await tick(300);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].name, '결석신고서_출력(3월).hwpx');
  assert.match($('genStatus').textContent, /3건을 내려받았어요/);
  assert.equal($('generateBtn').disabled, false);

  const bytes = new Uint8Array(await blobs.get(downloads[0].href).arrayBuffer());
  const { paragraphs } = await sectionTexts(bytes);
  const pages = paragraphs.slice(1);
  assert.equal(pages.length, 3);

  const all = (p) => p.texts.join('\n');
  assert.match(all(pages[0]), /학  생:  학생03   \(서명\)/);
  assert.match(all(pages[0]), /2026년  3월  4일 ~   3월   5일 \( 2 \)일간/);       // 병합된 기간, 평일 2일
  assert.match(all(pages[0]), /▣ 진단서, 소견서, 진료 확인서, 처방전 등/);        // 고른 증빙서류
  assert.match(all(pages[0]), /▣ 질병결석/);
  assert.match(all(pages[1]), /2교시 ~      4교시/);                              // 수정한 교시
  assert.match(all(pages[1]), /전국 대회 참가/);
  assert.match(all(pages[1]), /▣ 인정조퇴/);
  assert.match(all(pages[2]), /3월  18일/);                                       // 수정한 날짜
  for (const p of pages) {
    assert.ok(p.texts.includes('한빛고등학교장 귀하'));
    assert.ok(p.texts.some((t) => t.includes('담  임:  김담임  (인)')));
  }
});

test('설정창: 학교 이름이나 선택이 비면 저장되지 않고 이유를 보여준다', () => {
  fire($('openSettings'), 'click');
  assert.equal($('settingsDialog').hasAttribute('open'), true);
  assert.equal($('cfgSchool').value, '한빛고등학교');
  assert.equal($('settingsCancel').hidden, false);
  $('cfgSchool').value = '  ';
  fire($('settingsForm'), 'submit');
  assert.equal($('settingsError').hidden, false);
  assert.match($('settingsError').textContent, /학교 이름/);
  assert.equal($('settingsDialog').hasAttribute('open'), true);
  assert.equal(savedConfig().school, '한빛고등학교');
});

test('설정을 바꿔 저장하면 올린 파일을 새 기준으로 다시 읽는다', () => {
  $('cfgSchool').value = '새빛고등학교';
  document.querySelector('#kindMatrix input[data-key="미인정결석"]').checked = true;
  fire($('settingsForm'), 'submit');
  assert.equal($('settingsDialog').hasAttribute('open'), false);
  assert.equal(savedConfig().school, '새빛고등학교');
  assert.equal(savedConfig().kinds['미인정결석'], true);
  assert.deepEqual(names(), ['학생03', '학생03', '학생07', '학생14', '학생18']);   // 미인정결석 추가, 수정·병합은 초기화
  assert.match($('toolbarMsg').textContent, /다시 읽었어요/);
  assert.equal($('schoolSummary').textContent, '새빛고등학교 · 2학년 3반 · 담임 김담임');
});

test('제외 키워드를 지우면 그 건이 다시 표에 들어온다', () => {
  fire($('openSettings'), 'click');
  const chip = document.querySelector('#kwChips .chip button');
  assert.ok(chip);
  fire(chip, 'click');
  fire($('settingsForm'), 'submit');
  assert.ok(names().includes('학생11'));
  assert.equal($('excludedSummary').textContent, '제외된 건이 없습니다');
});

test('사용법 버튼을 누르면 안내창이 열리고, 닫기와 배경 클릭으로 닫힌다', () => {
  const help = $('helpDialog');
  assert.equal(help.hasAttribute('open'), false);
  fire($('openHelp'), 'click');
  assert.equal(help.hasAttribute('open'), true);
  assert.match(help.textContent, /셀병합 체크해제/);
  fire($('helpClose'), 'click');
  assert.equal(help.hasAttribute('open'), false);

  fire($('openHelp'), 'click');
  fire(help, 'click');                                // 대화상자 바깥(배경)을 누른 것과 같다
  assert.equal(help.hasAttribute('open'), false);
});

test('설정 내보내기: 폼에 적힌 내용이 .json 파일로 내려받아진다', async () => {
  fire($('openSettings'), 'click');
  const before = downloads.length;
  fire($('cfgExport'), 'click');
  assert.equal(downloads.length, before + 1);
  const last = downloads[downloads.length - 1];
  assert.equal(last.name, '결석신고서_설정.json');
  const data = JSON.parse(await blobs.get(last.href).text());
  assert.equal(data.app, 'auto-absence-web');
  assert.equal(data.school, '새빛고등학교');
  assert.equal(data.kinds['질병결석'], true);
});

test('설정 가져오기: 폼만 채우고 저장을 눌러야 반영되며, 잘못된 파일은 거부한다', async () => {
  const importFile = (text) => {
    Object.defineProperty($('cfgImportFile'), 'files', { configurable: true, value: [{ name: 's.json', text: async () => text }] });
    fire($('cfgImportFile'), 'change');
    return tick();
  };
  const incoming = JSON.stringify({
    app: 'auto-absence-web', version: 1, school: '가져온고등학교', grade: '3', classNum: '5', teacher: '이담임',
    kinds: { '질병지각': true, '없는칸': true }, keywords: ['체험학습'],
  });
  const savedBefore = window.localStorage.getItem(CONFIG_KEY);
  await importFile(incoming);
  assert.equal($('cfgSchool').value, '가져온고등학교');
  assert.equal($('cfgGrade').value, '3');
  assert.equal($('cfgTeacher').value, '이담임');
  assert.equal(document.querySelector('#kindMatrix input[data-key="질병지각"]').checked, true);
  assert.equal(document.querySelector('#kindMatrix input[data-key="질병결석"]').checked, false);
  assert.deepEqual(Array.from(document.querySelectorAll('#kwChips .chip')).map((c) => c.firstChild.textContent), ['체험학습']);
  assert.equal($('settingsNotice').hidden, false);
  assert.equal(window.localStorage.getItem(CONFIG_KEY), savedBefore);      // 아직 저장 전

  await importFile('이건 설정 파일이 아님');
  assert.equal($('settingsError').hidden, false);
  assert.match($('settingsError').textContent, /읽을 수 없어요/);
  assert.equal($('cfgSchool').value, '가져온고등학교');                      // 실패해도 폼은 그대로

  fire($('settingsForm'), 'submit');
  assert.equal(savedConfig().school, '가져온고등학교');
  assert.deepEqual(savedConfig().keywords, ['체험학습']);
});

test('미리보기에서 지각 행의 결시교시에 조회를 적을 수 있다', async () => {
  // 앞 테스트에서 가져온 설정은 질병지각만 대상이다
  await dropData([HEADER, [2, '학생02', '질병지각', '2026.03.05.(목)', '1교시,2교시', '병원', '']]);
  assert.equal(cell(rows()[0], 5).textContent, '1~2');
  dbl(cell(rows()[0], 5));
  typeAndEnter(cell(rows()[0], 5), '조회');
  assert.equal(cell(rows()[0], 5).textContent, '조회');
  assert.equal($('toolbarMsg').hidden, true);

  await dropData([HEADER, [3, '학생03', '질병지각', '2026.03.05.(목)', '조회', '병원', '']]);   // 파일에 조회만 있으면 처음부터 조회
  assert.equal(cell(rows()[0], 5).textContent, '조회');
});

test('선택 삭제: 선택이 없으면 안내, 선택하면 그 행만 빠진다', async () => {
  await dropData([HEADER,
    [1, '학생01', '질병지각', '2026.03.04.(수)', '1교시', '병원', ''],
    [2, '학생02', '질병지각', '2026.03.05.(목)', '1교시', '병원', ''],
    [3, '학생03', '질병지각', '2026.03.06.(금)', '1교시', '병원', '']]);
  assert.equal(rows().length, 3);
  fire($('deleteBtn'), 'click');
  assert.match($('toolbarMsg').textContent, /삭제할 항목/);
  assert.equal(rows().length, 3);

  check(rows()[0], true);
  check(rows()[2], true);
  fire($('deleteBtn'), 'click');
  assert.equal(rows().length, 1);
  assert.equal(cell(rows()[0], 2).textContent, '학생02');
  assert.match($('toolbarMsg').textContent, /2건을 삭제/);
});

test('전체 초기화: 확인하면 파일과 미리보기가 사라지고, 취소하면 그대로다', async () => {
  await dropData([HEADER, [1, '학생01', '질병지각', '2026.03.04.(수)', '1교시', '병원', '']]);
  assert.equal($('resetAll').hidden, false);

  globalThis.confirm = () => false;
  fire($('resetAll'), 'click');
  assert.equal($('previewCard').hidden, false);

  globalThis.confirm = () => true;
  fire($('resetAll'), 'click');
  assert.equal($('previewCard').hidden, true);
  assert.equal($('generateCard').hidden, true);
  assert.equal($('resetAll').hidden, true);
  assert.match(document.querySelector('#dropzone .dropzone-main').textContent, /끌어다 놓거나/);

  await dropData([HEADER, [1, '학생01', '질병지각', '2026.03.04.(수)', '1교시', '병원', '']]);   // 초기화 뒤 다시 올릴 수 있다
  assert.equal(rows().length, 1);
});
