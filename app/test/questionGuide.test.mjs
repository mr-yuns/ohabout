import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guideForQuestion } from '../electron/questionGuide.mjs';

const guide = [
  '# 서비스 안내', '전체 적용은 담당자 승인이 있어야 합니다.',
  '## 이용 범위', '기간은 지역에 따라 다릅니다.',
  '### 시범 지역', 'PILOT_LIMIT은 승인 전에는 적용하지 않습니다.',
  '### 그 밖의 지역', '도입 사례를 기록했습니다. '.repeat(550),
  '## 예외', '휴일은 다음 영업일로 이월합니다.',
  '## 변경 이력', '이전 PILOT_LIMIT은 중단됐습니다.',
  '## 담당자 메모', '별도의 뉴스입니다.', '', '단, 시범 운영이 종료되면 이 조항은 폐기됩니다.',
].join('\n');

test('질문 속 식별자가 나오는 모든 절과 상위 조건·예외를 원문으로 전달한다', () => {
  const selected = guideForQuestion(guide, 'PILOT_LIMIT을 바로 적용할 수 있나요?');
  for (const expected of ['승인이 있어야', '지역에 따라', '적용하지 않습니다', '휴일', '중단됐습니다', '이 조항은 폐기']) {
    assert.ok(selected.includes(expected), expected);
  }
  assert.ok(!selected.includes('도입 사례'));
  assert.equal(guideForQuestion(guide, '시범 지역의 제한은 무엇인가요?').includes('도입 사례'), false);
});

test('단서가 없거나 비교·전체 요청 또는 함께 물은 식별자가 빠졌으면 전문을 유지한다', () => {
  for (const question of ['전체 PILOT_LIMIT 정책은?', 'PILOT_LIMIT과 5.7의 관계는?', '내용을 알려주세요']) {
    assert.equal(guideForQuestion(guide, question), guide);
  }
});
