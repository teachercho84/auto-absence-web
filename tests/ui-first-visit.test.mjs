// 첫 방문(저장된 설정 없음): 설정창이 먼저 뜨고, 저장 전에는 닫을 수 없다.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import './setup.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf-8').replace(/<script[\s\S]*?<\/script>/g, '');
const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
const { document } = window;
const dialogProto = window.HTMLDialogElement.prototype;
dialogProto.showModal = function () { this.setAttribute('open', ''); };
dialogProto.close = function () { this.removeAttribute('open'); };
Object.assign(globalThis, { window, document, localStorage: window.localStorage });

const $ = (id) => document.getElementById(id);
const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }));

before(async () => {
  await import('../js/main.js');
});

test('설정창이 자동으로 열리고 닫기 버튼이 없다', () => {
  assert.equal($('settingsDialog').hasAttribute('open'), true);
  assert.equal($('settingsCancel').hidden, true);
  const cancel = new window.Event('cancel', { cancelable: true });
  $('settingsDialog').dispatchEvent(cancel);
  assert.equal(cancel.defaultPrevented, true, 'Esc로 닫히면 안 됨');
});

test('저장하기 전에는 파일을 올릴 수 없고 학급 칸도 잠겨 있다', () => {
  assert.equal($('fileInput').disabled, true);
  assert.equal($('dropzone').classList.contains('is-disabled'), true);
  assert.equal($('mainClass').disabled, true);
  assert.equal($('schoolSummary').textContent, '설정을 먼저 입력해 주세요.');
});

test('출결구분 표는 4×4이고 처음에는 모두 비어 있다', () => {
  const boxes = document.querySelectorAll('#kindMatrix input[type="checkbox"]');
  assert.equal(boxes.length, 16);
  assert.ok(Array.from(boxes).every((b) => !b.checked));
});

test('학교 이름과 선택을 채워 저장하면 설정창이 닫히고 바로 쓸 수 있다', () => {
  $('cfgSchool').value = '영산고등학교';
  $('cfgGrade').value = '1';
  $('cfgClass').value = '5';
  $('cfgTeacher').value = '이담임';
  document.querySelector('#kindMatrix input[data-key="질병결석"]').checked = true;
  $('kwInput').value = '현장체험학습';            // 추가 버튼을 안 눌러도 저장 때 함께 들어간다
  fire($('settingsForm'), 'submit');

  assert.equal($('settingsDialog').hasAttribute('open'), false);
  assert.equal($('fileInput').disabled, false);
  assert.equal($('schoolSummary').textContent, '영산고등학교 · 1학년 5반 · 담임 이담임');
  const saved = JSON.parse(window.localStorage.getItem('auto-absence-web:config:v1'));
  assert.deepEqual(saved.keywords, ['현장체험학습']);
  assert.deepEqual(saved.kinds, { '질병결석': true });
});
