// 결석신고서 HWPX 빌더 (builder.py 포팅)
// template.hwpx를 기반으로 여러 학생의 결석신고서를 1파일 다페이지로 생성한다.
// 전역 JSZip, DOMParser, XMLSerializer를 사용한다 (브라우저 기본 / 테스트에서는 주입).
import { addDays, countWeekdays } from './parser.js';

const HP = 'http://www.hancom.co.kr/hwpml/2011/paragraph';
const HH = 'http://www.hancom.co.kr/hwpml/2011/head';
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>';

// ── XML 유틸 ────────────────────────────────────────────────────────────────
const elementChildren = (el) => Array.from(el.childNodes).filter((n) => n.nodeType === 1);

// python의 node.text: 요소 안 첫 글자 덩어리(자식 요소 앞)만 다룬다
function getText(node) {
  const first = node.firstChild;
  return first && first.nodeType === 3 ? first.data : '';
}

function setText(node, text) {
  const first = node.firstChild;
  if (first && first.nodeType === 3) {
    first.data = text;
  } else {
    node.insertBefore(node.ownerDocument.createTextNode(text), first || null);
  }
}

// el 자신과 후손 중 hp:t 요소 (문서 순서)
function allT(el) {
  const list = [];
  if (el.namespaceURI === HP && el.localName === 't') list.push(el);
  return list.concat(Array.from(el.getElementsByTagNameNS(HP, 't')));
}

function findT(el, substr) {
  return allT(el).find((n) => getText(n).includes(substr)) || null;
}

const checkReplace = (text, kw) => text.split('□ ' + kw).join('▣ ' + kw);

function setOrAddText(cell, text) {
  const run = cell.getElementsByTagNameNS(HP, 'run')[0];
  if (!run) return;
  let t = elementChildren(run).find((c) => c.namespaceURI === HP && c.localName === 't');
  if (!t) {
    t = run.ownerDocument.createElementNS(HP, (run.prefix ? run.prefix + ':' : '') + 't');
    run.appendChild(t);
  }
  setText(t, text);
}

const pad2 = (n) => String(n).padStart(2, ' ');   // python의 %2d

// ── 학생 1명분 XML 수정 ─────────────────────────────────────────────────────
function modifyPara(para, student, o) {
  const tbl = para.getElementsByTagNameNS(HP, 'tbl')[0];
  const trs = elementChildren(tbl).filter((r) => r.namespaceURI === HP && r.localName === 'tr');
  const type = student['유형'];
  const 시작 = student['시작일'];
  const 종료 = student['종료일'] || 시작;
  const 보고일 = addDays(종료, 3);
  const [by, bm, bd] = 보고일.split('-').map(Number);
  const [sy, sm, sd] = 시작.split('-').map(Number);
  const [, em, ed] = 종료.split('-').map(Number);

  // tr[2]: 학반 / 성명
  let cells = elementChildren(trs[2]);
  let n = findT(cells[1], '학년');
  if (n) setText(n, `${o.grade}학년  ${o.classNum}반  ${student['번호']}번`);
  setOrAddText(cells[3], student['이름']);

  // tr[3]: 결석 기간
  cells = elementChildren(trs[3]);
  n = findT(cells[2], '년');
  if (n) {
    if (type === '결석') {
      const days = countWeekdays(시작, 종료);
      setText(n, `${sy}년  ${sm}월  ${sd}일 ~   ${em}월   ${ed}일 ( ${days} )일간`);
    } else {
      setText(n, '');
    }
  }

  // tr[4]: 지각/조퇴 기간
  cells = elementChildren(trs[4]);
  n = findT(cells[1], '년');
  if (n) {
    if (type !== '결석') {
      const s교시 = student['시작교시'] || '';
      const e교시 = student['종료교시'] || '';
      const 날짜 = `${sy}년  ${pad2(sm)}월  ${pad2(sd)}일        `;
      // 조회에만 해당하는 지각은 교시 없이 '조회'만 적는다
      if (type === '지각' && s교시 === '조회') setText(n, `${날짜}조회`);
      else setText(n, `${날짜}${s교시}교시 ~      ${e교시}교시`);
    } else {
      setText(n, '');
    }
  }

  // tr[5]: 결석 종류 체크박스
  cells = elementChildren(trs[5]);
  n = findT(cells[2], '인정결석');
  if (n) {
    let text = '□ 인정결석 □ 질병결석 □ 기타결석';
    if (type === '결석') {
      const kwMap = { '인정': '인정결석', '질병': '질병결석', '기타': '기타결석' };
      const kw = kwMap[(student['결석종류'] || '').trim()] || '';
      if (kw) text = checkReplace(text, kw);
    }
    setText(n, text);
  }

  // tr[6]: 지각/조퇴/결과 종류 체크박스
  cells = elementChildren(trs[6]);
  const jt = (student['조퇴종류'] || '').trim();
  if (type !== '결석' && jt) {
    for (const t of allT(cells[1])) {
      const text = getText(t);
      if (text && text.includes('□ ' + jt)) setText(t, checkReplace(text, jt));
    }
  }

  // tr[7]: 사유
  cells = elementChildren(trs[7]);
  setOrAddText(cells[1], student['사유'] || '');

  // tr[8]: 증빙서류 체크박스
  cells = elementChildren(trs[8]);
  const jeungbi = (student['증빙서류'] || '').trim();
  const checkMap = [
    ['진단서', '진단서'],
    ['소견서', '진단서'],
    ['진료확인서', '진단서'],
    ['진료 확인서', '진단서'],
    ['처방전', '진단서'],
    ['공문', '관련 공문'],
    ['담임교사확인서', '담임교사 확인서'],
    ['담임교사 확인서', '담임교사 확인서'],
    ['기타', '기타:'],
  ];
  for (const t of allT(cells[1])) {
    if (!getText(t)) continue;
    for (const [csvV, xmlKw] of checkMap) {
      if (jeungbi === csvV && getText(t).includes('□ ' + xmlKw)) {
        setText(t, checkReplace(getText(t), xmlKw));
      }
    }
  }

  // tr[9]: 신고일 / 학생 서명
  cells = elementChildren(trs[9]);
  n = findT(cells[0], '년');
  if (n) setText(n, `${by}년  ${bm}월  ${bd}일`);
  n = findT(cells[0], '학  생:');
  if (n) setText(n, `학  생:  ${student['이름']}   (서명)`);

  // tr[10]: 담임교사 확인일 + 이름
  cells = elementChildren(trs[10]);
  n = findT(cells[0], '년');
  if (n) setText(n, `${by}년  ${bm}월  ${bd}일`);
  if (o.teacher) {
    const n2 = findT(tbl, '(인)');
    if (n2) setText(n2, getText(n2).replace(/담\s*임:.*/, () => `담  임:  ${o.teacher}  (인)`));
  }

  // 학교 이름 (양식에 고정된 'OO고등학교장 귀하'를 설정한 학교 이름으로 바꾼다)
  if (o.school) {
    const sn = findT(tbl, '학교장 귀하') || findT(para, '학교장 귀하');
    if (sn) setText(sn, getText(sn).replace(/\S*학교장/, () => `${o.school}장`));
  }
}

// ── 쪽 여백 맞추기 ──────────────────────────────────────────────────────────
// 양식의 표는 글 쓰는 영역(쪽 너비 − 좌우 여백)보다 좁고 왼쪽 정렬이라 오른쪽에 빈 공간이 남는다.
// 표 크기는 그대로 두고, 표가 쪽 한가운데 오도록 좌우 여백을 같은 값으로 다시 계산한다.
// SLACK: 한글이 반올림 때문에 표를 다음 줄로 넘기지 않도록 글 영역을 표보다 살짝 넓게 둔다 (0.08mm).
const SLACK = 24;

export function centerTableOnPage(secDoc) {
  const pagePr = secDoc.getElementsByTagNameNS(HP, 'pagePr')[0];
  const tbl = secDoc.getElementsByTagNameNS(HP, 'tbl')[0];
  if (!pagePr || !tbl) return null;
  const margin = Array.from(pagePr.childNodes).find((n) => n.nodeType === 1 && n.localName === 'margin');
  const sz = elementChildren(tbl).find((n) => n.localName === 'sz');
  const out = elementChildren(tbl).find((n) => n.localName === 'outMargin');
  if (!margin || !sz) return null;

  const pageWidth = Number(pagePr.getAttribute('width'));
  const tableWidth = Number(sz.getAttribute('width')) + (out ? Number(out.getAttribute('left')) + Number(out.getAttribute('right')) : 0);
  const side = Math.floor((pageWidth - tableWidth) / 2) - SLACK / 2;
  if (!(side > 0)) return null;                       // 표가 쪽보다 넓으면 건드리지 않는다
  margin.setAttribute('left', String(side));
  margin.setAttribute('right', String(side));
  return side;
}

// ── 메인 빌더 ───────────────────────────────────────────────────────────────
function serialize(doc) {
  return XML_DECL + new XMLSerializer().serializeToString(doc.documentElement);
}

/**
 * 여러 학생 → 1인 1페이지 HWPX
 * @param {ArrayBuffer|Uint8Array} templateBytes template.hwpx 내용
 * @param {Array} students parser가 만든 학생 목록
 * @param {{grade:string, classNum:string, teacher:string, school:string}} opts
 * @param {(i:number,total:number)=>void} [progress]
 * @returns {Promise<Uint8Array>} 완성된 .hwpx 내용
 */
export async function buildHwpx(templateBytes, students, opts, progress) {
  const zip = await JSZip.loadAsync(templateBytes);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  const files = {};
  for (const name of names) files[name] = await zip.file(name).async('uint8array');

  const dec = new TextDecoder('utf-8');
  const enc = new TextEncoder();
  const parse = (bytes) => new DOMParser().parseFromString(dec.decode(bytes), 'text/xml');

  // header.xml: paraPr id=23 줄 간격을 고정(100)으로
  const headDoc = parse(files['Contents/header.xml']);
  for (const paraPr of Array.from(headDoc.getElementsByTagNameNS(HH, 'paraPr'))) {
    if (paraPr.getAttribute('id') === '23') {
      for (const ls of Array.from(paraPr.getElementsByTagNameNS(HH, 'lineSpacing'))) {
        ls.setAttribute('type', 'FIXED');
        ls.setAttribute('value', '100');
      }
    }
  }
  files['Contents/header.xml'] = enc.encode(serialize(headDoc));

  // section0.xml: 표 문단을 학생 수만큼 복제
  const secDoc = parse(files['Contents/section0.xml']);
  centerTableOnPage(secDoc);
  const root = secDoc.documentElement;
  const children = elementChildren(root);
  const tblPara = children[1];
  root.removeChild(tblPara);

  for (const ls of Array.from(children[0].getElementsByTagNameNS(HP, 'lineseg'))) {
    ls.setAttribute('vertsize', '1');
    ls.setAttribute('textheight', '1');
    ls.setAttribute('baseline', '1');
    ls.setAttribute('spacing', '0');
  }

  const total = students.length;
  students.forEach((student, i) => {
    if (progress) progress(i, total);
    const clone = tblPara.cloneNode(true);
    if (i > 0) clone.setAttribute('pageBreak', '1');
    try {
      modifyPara(clone, student, opts);
    } catch (e) {
      throw new Error(`[${i + 1}번째 학생 "${student['이름'] || '?'}"] 처리 오류: ${e.message}`);
    }
    root.appendChild(clone);
  });
  if (progress) progress(total, total);

  files['Contents/section0.xml'] = enc.encode(serialize(secDoc));

  // zip 다시 묶기: mimetype은 맨 앞에 무압축으로
  const out = new JSZip();
  const ordered = names.includes('mimetype') ? ['mimetype', ...names.filter((n) => n !== 'mimetype')] : names;
  for (const name of ordered) {
    // createFolders:false — 'Contents/' 같은 폴더 항목을 따로 넣지 않는다 (원본·파이썬 결과와 동일하게)
    out.file(name, files[name], name === 'mimetype' ? { compression: 'STORE', createFolders: false } : { createFolders: false });
  }
  return out.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
