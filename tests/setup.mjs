// 테스트 공통 준비: 브라우저에 있는 전역(DOMParser, JSZip, XLSX)을 Node에 채워 넣는다.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

const require = createRequire(import.meta.url);

// vendor/*.js는 브라우저용 UMD 파일이다. package.json이 "type": "module"이라
// require()로는 올바르게 읽히지 않아, CommonJS처럼 직접 실행해서 불러온다.
function loadUMD(relPath) {
  const file = fileURLToPath(new URL(relPath, import.meta.url));
  const module = { exports: {} };
  new Function('module', 'exports', 'require', readFileSync(file, 'utf8'))
    .call(module.exports, module, module.exports, require);
  return module.exports;
}

globalThis.DOMParser = DOMParser;
globalThis.XMLSerializer = XMLSerializer;
globalThis.JSZip = loadUMD('../vendor/jszip.min.js');
export const XLSX = loadUMD('../vendor/xlsx.full.min.js');
globalThis.XLSX = XLSX;

const HP = 'http://www.hancom.co.kr/hwpml/2011/paragraph';

/** hwpx(zip) 바이트에서 section0.xml 문단별 텍스트 목록을 뽑는다 */
export async function sectionTexts(bytes) {
  const zip = await globalThis.JSZip.loadAsync(bytes);
  const xml = await zip.file('Contents/section0.xml').async('string');
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const root = doc.documentElement;
  const paras = Array.from(root.childNodes).filter((n) => n.nodeType === 1);
  return {
    paragraphs: paras.map((p) => ({
      pageBreak: p.getAttribute('pageBreak'),
      texts: Array.from(p.getElementsByTagNameNS(HP, 't')).map((t) => t.textContent),
    })),
    zip,
  };
}
