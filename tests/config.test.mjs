// 설정 내보내기/가져오기: 왕복이 되고, 이상한 파일은 이유와 함께 거부한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { exportConfig, parseImportedConfig } from '../js/config.js';

const SAMPLE = {
  school: '한빛고등학교', grade: '2', classNum: '3', teacher: '홍길동',
  kinds: { '질병결석': true, '출석인정지각': true },
  keywords: ['현장체험학습', '체험학습'],
};

test('내보낸 설정을 그대로 다시 가져올 수 있다', () => {
  assert.deepEqual(parseImportedConfig(exportConfig(SAMPLE)), SAMPLE);
});

test('JSON이 아니거나 이 사이트 파일이 아니면 한국어 메시지로 거부한다', () => {
  assert.throws(() => parseImportedConfig('안녕'), /읽을 수 없어요/);
  assert.throws(() => parseImportedConfig('[]'), /내보낸 설정 파일이 아닌/);
  assert.throws(() => parseImportedConfig('null'), /내보낸 설정 파일이 아닌/);
  assert.throws(() => parseImportedConfig(JSON.stringify({ school: 'x' })), /내보낸 설정 파일이 아닌/);
  assert.throws(() => parseImportedConfig(JSON.stringify({ app: 'other-app', school: 'x' })), /내보낸 설정 파일이 아닌/);
});

test('알 수 없는 칸·잘못된 타입은 걸러내고 나머지는 살린다', () => {
  const text = JSON.stringify({
    app: 'auto-absence-web', school: '  가나고  ', grade: '9', classNum: 5, teacher: null,
    kinds: { '질병결석': true, '없는칸': true, '미인정결석': false, '기타조퇴': 'yes' },
    keywords: ['체험', ' 체험 ', '', 3, null, '답사'],
    extra: 'ignored',
  });
  assert.deepEqual(parseImportedConfig(text), {
    school: '가나고', grade: '1', classNum: '', teacher: '',
    kinds: { '질병결석': true },
    keywords: ['체험', '답사'],
  });
});

test('kinds·keywords가 엉뚱한 모양이어도 죽지 않는다', () => {
  const r = parseImportedConfig(JSON.stringify({ app: 'auto-absence-web', kinds: [1, 2], keywords: 'abc' }));
  assert.deepEqual(r.kinds, {});
  assert.deepEqual(r.keywords, []);
});
