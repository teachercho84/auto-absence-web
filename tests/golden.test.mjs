// 기존 파이썬 프로그램의 결과와 JS 결과가 같은지 비교한다 (python3 + openpyxl + lxml 필요).
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XLSX, sectionTexts } from './setup.mjs';
import { parseRows, readSheetRows } from '../js/parser.js';
import { buildHwpx } from '../js/builder.js';

const here = dirname(fileURLToPath(import.meta.url));
const template = readFileSync(join(here, '..', 'assets', 'template.hwpx'));
const read = (dir, name) => readFileSync(join(dir, name));
const readJson = (dir, name) => JSON.parse(read(dir, name).toString('utf-8'));

let dir;
let pythonOk = true;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'aa-golden-'));
  try {
    execFileSync('python3', [join(here, 'gen_fixture.py'), dir], { stdio: 'pipe' });
  } catch (e) {
    pythonOk = false;
    console.warn('파이썬 기준 자료를 만들지 못해 골든 비교를 건너뜁니다:', String(e.stderr || e.message).slice(0, 300));
  }
});

const CONFIG = {
  kinds: { '질병결석': true, '출석인정결석': true, '출석인정지각': true, '출석인정조퇴': true, '출석인정결과': true },
  keywords: ['현장체험학습'],
};

// 파이썬에는 없는 필드(출결구분, 키워드)를 빼고 비교한다
const strip = (s) => { const { '출결구분': _a, '키워드': _b, ...rest } = s; return rest; };

test('파서: 같은 엑셀을 읽으면 파이썬과 같은 학생 목록이 나온다', (t) => {
  if (!pythonOk) return t.skip('python 없음');
  const rowsData = readSheetRows(new Uint8Array(read(dir, 'sample.xlsx')), XLSX);
  const result = parseRows(rowsData, CONFIG);
  assert.deepEqual(result.students.map(strip), readJson(dir, 'students_plain.json'));
  assert.equal(result.excluded.length, 1);          // 현장체험학습
  assert.equal(result.skipped, 1);                  // 미인정결석
});

async function compareBuild(students, opts, expectedName) {
  const js = await buildHwpx(template, students, opts);
  const jsDoc = await sectionTexts(js);
  const pyDoc = await sectionTexts(read(dir, expectedName));

  assert.equal(jsDoc.paragraphs.length, pyDoc.paragraphs.length, '문단 수');
  jsDoc.paragraphs.forEach((p, i) => {
    assert.equal(p.pageBreak, pyDoc.paragraphs[i].pageBreak, `${i}번째 문단 pageBreak`);
    assert.deepEqual(p.texts, pyDoc.paragraphs[i].texts, `${i}번째 문단 텍스트`);
  });

  // 압축 파일 안의 목록과 mimetype 처리
  assert.deepEqual(Object.keys(jsDoc.zip.files), Object.keys(pyDoc.zip.files), '파일 목록');
  assert.equal(Object.keys(jsDoc.zip.files)[0], 'mimetype');
  for (const name of Object.keys(jsDoc.zip.files)) {
    if (name === 'Contents/section0.xml' || name === 'Contents/header.xml') continue;
    const a = await jsDoc.zip.file(name).async('uint8array');
    const b = await pyDoc.zip.file(name).async('uint8array');
    assert.deepEqual(Buffer.from(a), Buffer.from(b), `${name} 내용`);
  }

  // header.xml: 줄 간격 고정이 적용됐는지
  const jsHead = await jsDoc.zip.file('Contents/header.xml').async('string');
  const pyHead = await pyDoc.zip.file('Contents/header.xml').async('string');
  const fixedCount = (s) => (s.match(/type="FIXED"/g) || []).length;
  assert.equal(fixedCount(jsHead), fixedCount(pyHead), 'header FIXED 개수');
  assert.match(jsHead, /<hh:paraPr[^>]*id="23"[\s\S]*?type="FIXED" value="100"/);
}

test('빌더: 병합된 기간 + 담임 이름이 있는 경우 파이썬과 같다', async (t) => {
  if (!pythonOk) return t.skip('python 없음');
  await compareBuild(
    readJson(dir, 'students_merged.json'),
    { grade: '2', classNum: '3', teacher: '홍길동', school: '영산고등학교' },
    'out_merged.hwpx',
  );
});

test('빌더: 담임 이름이 없고 모든 유형이 섞인 경우 파이썬과 같다', async (t) => {
  if (!pythonOk) return t.skip('python 없음');
  await compareBuild(
    readJson(dir, 'students_plain.json'),
    { grade: '1', classNum: '12', teacher: '', school: '영산고등학교' },
    'out_plain.hwpx',
  );
});

const SAMPLE_STUDENTS = [
  { '번호': '3', '이름': '학생03', '유형': '결석', '시작일': '2026-03-04', '종료일': '2026-03-05', '시작교시': '', '종료교시': '', '결석종류': '질병', '조퇴종류': '', '사유': '감기', '증빙서류': '진단서' },
  { '번호': '7', '이름': '학생07', '유형': '조퇴', '시작일': '2026-03-10', '종료일': '2026-03-10', '시작교시': '5', '종료교시': '7', '결석종류': '', '조퇴종류': '인정조퇴', '사유': '대회 참가', '증빙서류': '공문' },
];

test('빌더: 학교 이름을 바꾸면 “OO학교장 귀하”만 바뀌고, 특수문자 이름도 그대로 들어간다', async () => {
  const js = await buildHwpx(template, SAMPLE_STUDENTS, { grade: '2', classNum: '3', teacher: '김$&철', school: '한빛고등학교' });
  const { paragraphs } = await sectionTexts(js);
  const pages = paragraphs.slice(1);      // 첫 문단은 쪽 설정용이라 학생 페이지가 아니다
  assert.equal(pages.length, SAMPLE_STUDENTS.length);
  for (const p of pages) {
    assert.ok(p.texts.includes('한빛고등학교장 귀하'), '학교 이름 치환');
    assert.ok(!p.texts.some((t) => t.includes('영산')), '기존 학교 이름이 남으면 안 됨');
    assert.ok(p.texts.some((t) => t.includes('담  임:  김$&철  (인)')), '담임 이름이 글자 그대로');
  }
});

test('빌더: 표가 쪽 한가운데 오도록 좌우 여백이 같고, 표는 글 영역 안에 들어간다', async () => {
  const js = await buildHwpx(template, SAMPLE_STUDENTS, { grade: '2', classNum: '3', teacher: '', school: '한빛고등학교' });
  const { zip } = await sectionTexts(js);
  const xml = await zip.file('Contents/section0.xml').async('string');
  const HP = 'http://www.hancom.co.kr/hwpml/2011/paragraph';
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const pagePr = doc.getElementsByTagNameNS(HP, 'pagePr')[0];
  const margin = pagePr.getElementsByTagNameNS(HP, 'margin')[0];
  const tbl = doc.getElementsByTagNameNS(HP, 'tbl')[0];
  const sz = tbl.getElementsByTagNameNS(HP, 'sz')[0];
  const outMargin = tbl.getElementsByTagNameNS(HP, 'outMargin')[0];

  const pageW = Number(pagePr.getAttribute('width'));
  const left = Number(margin.getAttribute('left'));
  const right = Number(margin.getAttribute('right'));
  const tableW = Number(sz.getAttribute('width'));
  const outL = Number(outMargin.getAttribute('left'));
  const outR = Number(outMargin.getAttribute('right'));

  assert.equal(left, right, '좌우 여백이 같아야 함');
  assert.ok(pageW - left - right >= tableW + outL + outR, '표가 글 영역보다 넓으면 한글이 줄을 넘김');
  const gapLeft = left + outL;                       // 쪽 왼쪽 끝 ~ 표
  const gapRight = pageW - gapLeft - tableW;         // 표 ~ 쪽 오른쪽 끝
  // 줄 넘김 방지용 여유(24) + 정수 반올림(1)만큼만 차이가 난다 (25 = 약 0.09mm)
  assert.ok(Math.abs(gapLeft - gapRight) <= 25, `표 양옆 빈 공간 차이 ${gapLeft} vs ${gapRight}`);
  assert.equal(margin.getAttribute('top'), '4251', '위·아래 여백은 그대로');
  assert.equal(margin.getAttribute('bottom'), '4252');
});

test('빌더: 표가 쪽보다 넓은 양식이면 여백을 건드리지 않는다', async () => {
  const { centerTableOnPage } = await import('../js/builder.js');
  const NS = 'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"';
  const xml = (tw) => `<sec ${NS}><hp:pagePr width="1000"><hp:margin left="100" right="100"/></hp:pagePr>`
    + `<hp:tbl><hp:sz width="${tw}"/><hp:outMargin left="0" right="0"/></hp:tbl></sec>`;
  const wide = new DOMParser().parseFromString(xml(2000), 'text/xml');
  assert.equal(centerTableOnPage(wide), null);
  assert.equal(wide.getElementsByTagNameNS('http://www.hancom.co.kr/hwpml/2011/paragraph', 'margin')[0].getAttribute('left'), '100');
  const fits = new DOMParser().parseFromString(xml(600), 'text/xml');
  assert.equal(centerTableOnPage(fits), 188);          // (1000−600)/2 − 12
});

test('빌더: 오류가 나면 몇 번째 학생인지 알려 준다', async () => {
  const bad = [SAMPLE_STUDENTS[0], { '이름': '학생99', '유형': '결석' }];   // 날짜가 없어 처리할 수 없는 항목
  await assert.rejects(
    buildHwpx(template, bad, { grade: '1', classNum: '1', teacher: '', school: '' }),
    /\[2번째 학생 "학생99"\] 처리 오류/,
  );
});

test('조회에만 해당하는 지각은 양식의 교시 칸에 조회만 적힌다', async () => {
  const base = { '번호': '5', '이름': '학생05', '학부모': '', '유형': '지각', '시작일': '2026-03-04', '종료일': '2026-03-04',
    '결석종류': '', '조퇴종류': '기타지각', '출결구분': '질병지각', '사유': '병원', '증빙서류': '' };
  const bytes = await buildHwpx(template, [
    { ...base, '시작교시': '조회', '종료교시': '조회' },
    { ...base, '이름': '학생06', '시작교시': '1', '종료교시': '2' },
  ], { grade: '2', classNum: '3', teacher: '', school: '한빛고등학교' });
  const { paragraphs } = await sectionTexts(bytes);
  const pages = paragraphs.slice(1).map((p) => p.texts.join('\n'));
  assert.match(pages[0], /2026년\s+3월\s+4일\s+조회(\n|$)/);
  assert.doesNotMatch(pages[0], /교시 ~/);
  assert.match(pages[1], /2026년\s+3월\s+4일\s+1교시 ~\s+2교시/);
});
