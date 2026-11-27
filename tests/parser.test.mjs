import test from 'node:test';
import assert from 'node:assert/strict';
import './setup.mjs';
import {
  parseDate, parsePeriods, nextWeekday, countWeekdays, addDays, describeKind,
  parseRows, mergeStudents, splitStudent,
} from '../js/parser.js';

const HEADER = ['번호', '성명', '출결구분', '일자', '결시교시', '사유', '증빙서류'];
const rows = (...r) => [HEADER, ...r];
const ALL = {
  kinds: { '질병결석': true, '출석인정결석': true, '출석인정지각': true, '출석인정조퇴': true, '출석인정결과': true },
  keywords: [],
};

test('날짜: 나이스 형식을 ISO로 바꾸고 없는 날짜는 거른다', () => {
  assert.equal(parseDate('2026.03.11.(화)'), '2026-03-11');
  assert.equal(parseDate(' 2026.03.01.(일) '), '2026-03-01');
  assert.equal(parseDate('2026.02.31.(토)'), null);
  assert.equal(parseDate(''), null);
  assert.equal(parseDate(null), null);
  assert.equal(parseDate('3월 11일'), null);
});

test('교시: 숫자 교시의 최소~최대만 쓴다', () => {
  assert.deepEqual(parsePeriods('조회,1교시,3교시,7교시,종례'), ['1', '7']);
  assert.deepEqual(parsePeriods('4교시'), ['4', '4']);
  assert.deepEqual(parsePeriods('조회,종례'), ['', '']);
  assert.deepEqual(parsePeriods(''), ['', '']);
  assert.deepEqual(parsePeriods(null), ['', '']);
});

test('평일 계산: 주말을 건너뛰고 평일만 센다', () => {
  assert.equal(nextWeekday('2026-03-13'), '2026-03-16');   // 금 → 월
  assert.equal(nextWeekday('2026-03-11'), '2026-03-12');
  assert.equal(countWeekdays('2026-03-13', '2026-03-16'), 2);
  assert.equal(countWeekdays('2026-03-04', '2026-03-05'), 2);
  assert.equal(countWeekdays('2026-03-14', '2026-03-15'), 0);
  assert.equal(addDays('2026-02-27', 3), '2026-03-02');
});

test('출결구분 → 양식 칸: 양식에 있는 칸으로만 매핑한다', () => {
  assert.deepEqual(describeKind('질병결석'), { type: '결석', 결석종류: '질병', 조퇴종류: '' });
  assert.deepEqual(describeKind('출석인정결석'), { type: '결석', 결석종류: '인정', 조퇴종류: '' });
  assert.deepEqual(describeKind('미인정결석'), { type: '결석', 결석종류: '기타', 조퇴종류: '' });
  assert.deepEqual(describeKind('기타결석'), { type: '결석', 결석종류: '기타', 조퇴종류: '' });
  assert.deepEqual(describeKind('출석인정조퇴'), { type: '조퇴', 결석종류: '', 조퇴종류: '인정조퇴' });
  assert.deepEqual(describeKind('질병지각'), { type: '지각', 결석종류: '', 조퇴종류: '기타지각' });
  assert.deepEqual(describeKind('미인정결과'), { type: '결과', 결석종류: '', 조퇴종류: '기타결과' });
  assert.equal(describeKind('출석'), null);
});

test('설정에서 고르지 않은 출결구분은 건너뛰고 건수를 센다', () => {
  const r = parseRows(rows(
    [1, '학생01', '질병결석', '2026.03.04.(수)', null, '감기', ''],
    [2, '학생02', '미인정결석', '2026.03.05.(목)', null, '무단', ''],
  ), ALL);
  assert.equal(r.students.length, 1);
  assert.equal(r.skipped, 1);
});

test('미인정결석을 설정에서 켜면 대상이 되고 양식의 기타결석 칸에 대응한다', () => {
  const cfg = { kinds: { ...ALL.kinds, '미인정결석': true }, keywords: [] };
  const r = parseRows(rows([2, '학생02', '미인정결석', '2026.03.05.(목)', null, '무단', '']), cfg);
  assert.equal(r.students.length, 1);
  assert.equal(r.students[0]['결석종류'], '기타');
});

test('제외 키워드: 사유에 포함되면 빠지고 어떤 키워드였는지 남는다', () => {
  const cfg = { ...ALL, keywords: ['현장체험학습'] };
  const r = parseRows(rows(
    [1, '학생01', '출석인정결석', '2026.03.04.(수)', null, '현장체험학습(제주)', ''],
    [2, '학생02', '출석인정결석', '2026.03.05.(목)', null, '현장 체험 학습', ''],
    [3, '학생03', '출석인정결석', '2026.03.06.(금)', null, '가정 행사', ''],
  ), cfg);
  assert.deepEqual(r.students.map((s) => s['이름']), ['학생02', '학생03']);   // 띄어쓰기가 다르면 걸러지지 않는다
  assert.equal(r.excluded.length, 1);
  assert.equal(r.excluded[0]['키워드'], '현장체험학습');
});

test('제외 키워드: 여러 개 중 하나라도 포함되면 빠지고, 비어 있으면 아무것도 안 뺀다', () => {
  const sample = rows(
    [1, '학생01', '질병지각', '2026.03.04.(수)', '1교시', '체험학습 참가', ''],
    [2, '학생02', '출석인정조퇴', '2026.03.05.(목)', '5교시', '체험학습 참가', ''],
  );
  const cfg = { kinds: { ...ALL.kinds, '질병지각': true }, keywords: ['현장체험학습', ' 체험학습 ', ''] };
  const r = parseRows(sample, cfg);
  assert.equal(r.students.length, 0);                 // 모든 출결구분에 똑같이 적용
  assert.equal(r.excluded.length, 2);
  assert.equal(parseRows(sample, { kinds: cfg.kinds, keywords: [] }).students.length, 2);
});

test('제목 줄이 위에 있어도 머리글을 찾고, 출결구분이 없으면 알기 쉬운 오류를 낸다', () => {
  const r = parseRows([['2026년 3월 출결 현황'], [], ...rows([1, '학생01', '질병결석', '2026.03.04.(수)', null, '', ''])], ALL);
  assert.equal(r.students.length, 1);
  assert.throws(() => parseRows([['이름', '점수'], ['a', 1]], ALL), /출결구분/);
});

test('번호 순서, 같은 번호는 날짜 순으로 정렬한다', () => {
  const r = parseRows(rows(
    [10, '학생10', '질병결석', '2026.03.04.(수)', null, '', ''],
    [2, '학생02', '질병결석', '2026.03.09.(월)', null, '', ''],
    [2, '학생02', '질병결석', '2026.03.03.(화)', null, '', ''],
  ), ALL);
  assert.deepEqual(r.students.map((s) => s['번호'] + s['시작일']), ['22026-03-03', '22026-03-09', '102026-03-04']);
});

test('수동 병합: 같은 학생·같은 유형만, 해제하면 원래대로', () => {
  const r = parseRows(rows(
    [3, '학생03', '질병결석', '2026.03.04.(수)', null, '감기', ''],
    [3, '학생03', '질병결석', '2026.03.05.(목)', null, '감기', ''],
    [4, '학생04', '질병결석', '2026.03.05.(목)', null, '감기', ''],
    [3, '학생03', '출석인정결석', '2026.03.06.(금)', null, '행사', ''],
  ), ALL);
  // 정렬 결과: 학생03 질병(3/4), 학생03 질병(3/5), 학생03 인정결석(3/6), 학생04 질병(3/5)
  const [a, b, d, other] = r.students;
  const m = mergeStudents([a, b]);
  assert.equal(m['시작일'], '2026-03-04');
  assert.equal(m['종료일'], '2026-03-05');
  assert.deepEqual(splitStudent(m).map((s) => s['시작일']), ['2026-03-04', '2026-03-05']);
  assert.throws(() => mergeStudents([a]), /2개 이상/);
  assert.throws(() => mergeStudents([a, other]), /같은 학생/);
  assert.throws(() => mergeStudents([a, d]), /같은 유형/);
  assert.throws(() => splitStudent(a), /병합된 항목이 아닙니다/);
});

test('대상이 아니라 건너뛴 줄은 개수와 함께 목록으로도 남는다', () => {
  const r = parseRows(rows(
    [1, '학생01', '질병결석', '2026.03.04.(수)', null, '감기', ''],
    [2, '학생02', '미인정결석', '2026.03.06.(금)', null, '무단', ''],
    [3, '학생03', '출석인정지각', '2026.03.05.(목)', '1교시', '', ''],
    [4, '학생04', '기타결과', '날짜아님', null, '', ''],
  ), { kinds: { '질병결석': true }, keywords: [] });
  assert.equal(r.skipped, 3);                         // 일자를 못 읽은 줄도 개수에는 들어간다
  assert.deepEqual(r.skippedRows.map((s) => [s['이름'], s['출결구분'], s['시작일']]), [
    ['학생02', '미인정결석', '2026-03-06'],
    ['학생03', '출석인정지각', '2026-03-05'],
  ]);
  assert.equal(r.skippedRows[0]['사유'], '무단');
});

test('지각이 조회에만 해당하면 교시 대신 조회로 표시하고, 숫자 교시가 있으면 기존대로 한다', () => {
  const cfg = { kinds: { '질병지각': true, '질병조퇴': true }, keywords: [] };
  const r = parseRows(rows(
    [1, '학생01', '질병지각', '2026.03.04.(수)', '조회', '병원', ''],
    [2, '학생02', '질병지각', '2026.03.04.(수)', '조회,1교시,2교시', '병원', ''],
    [3, '학생03', '질병지각', '2026.03.04.(수)', '1교시,2교시', '병원', ''],
    [4, '학생04', '질병조퇴', '2026.03.04.(수)', '조회', '병원', ''],
  ), cfg);
  const by = (n) => r.students.find((s) => s['이름'] === n);
  assert.deepEqual([by('학생01')['시작교시'], by('학생01')['종료교시']], ['조회', '조회']);
  assert.deepEqual([by('학생02')['시작교시'], by('학생02')['종료교시']], ['1', '2']);   // 조회+교시는 지금처럼 교시만
  assert.deepEqual([by('학생03')['시작교시'], by('학생03')['종료교시']], ['1', '2']);
  assert.deepEqual([by('학생04')['시작교시'], by('학생04')['종료교시']], ['', '']);     // 조퇴는 해당 없음
});
