// 에이전트에 보내기 동의 창의 "보내는 것 · 보내지 않는 것 · 사용하는 곳"(DM-113)과 봇 지침 글자 수(DM-133).
import test from 'node:test';
import assert from 'node:assert/strict';
import { consentNames, filesToAsk } from '../src/lib/botConsent.js';
import { consentFacts } from '../src/lib/consentFacts.js';
import { GUIDE_MAX, GUIDE_NEAR, guideOver } from '../src/lib/guideFile.js';
import { i18nFor } from '../core/i18n/index.mjs';

const SCOPES = ['game', 'bot', 'service', 'serviceDm', 'workspace', 'context', 'private', 'ask', 'images', 'files', 'rewrite'];

test('범위마다 제목 한 줄과 보내는 것·사용하는 곳(게임은 보내지 않는 것도)이 있고, 모르는 범위는 없음', () => {
  for (const locale of ['ko', 'en']) {
    const { t } = i18nFor(locale);
    for (const scope of SCOPES) {
      const facts = consentFacts(t, scope, { provider: 'Claude', room: '개발' });
      assert.match(facts.title, /Claude/, `${locale} ${scope} 제목에 받는 곳`);
      assert.match(facts.title, /\?$/, `${locale} ${scope} 제목은 질문`);
      assert.deepEqual(facts.rows.map((r) => r.id), scope === 'game' ? ['sends', 'keeps', 'use'] : ['sends', 'use']); // 보내지 않는 것은 사실대로 말할 수 있는 게임에만
      for (const r of facts.rows) assert.ok(r.label && r.text && !/composer\.consent|\{/.test(r.label + r.text), `${locale} ${scope} ${r.id}: ${r.text}`);
      assert.match(facts.next, /회수할 수 없어요|can't be recalled/, '이미 보낸 자료는 되돌릴 수 없음을 말함(동의 글이라 빼지 않아요)');
    }
  }
  assert.equal(consentFacts(i18nFor('ko').t, '모르는 용도', { provider: 'Claude' }), null);
  // 직접 시키는 일은 이미 허용했고 자동 실행만 물을 때(정함 149): 나가는 것이 다르니 글도 달라요
  for (const locale of ['ko', 'en']) for (const scope of ['service', 'serviceDm']) {
    const { t } = i18nFor(locale);
    const [first, again] = [false, true].map((x) => consentFacts(t, scope, { provider: 'Claude', room: '개발', again: x }));
    assert.match(again.title, /자동 실행 자료도 보낼까요\?|automation data to Claude too\?/);
    assert.deepEqual(again.rows.map((r) => r.id), ['sends', 'use']);
    assert.equal(again.next, first.next);
    for (const [i, r] of again.rows.entries()) assert.ok(r.text && r.text !== first.rows[i].text && !/composer\.consent|\{/.test(r.text), r.text);
    assert.doesNotMatch(again.rows[0].text, /내 요청|관련 글|Your request|messages/, '예약·웹훅에는 채널 글이나 내 부탁이 실리지 않아요');
    assert.equal(/개발/.test(again.rows[1].text), scope === 'service');
  }
  const { t } = i18nFor('ko');
  assert.deepEqual(consentFacts(t, 'bot', { provider: 'Claude', room: '개발', again: true }), consentFacts(t, 'bot', { provider: 'Claude', room: '개발' }));
});

test('이미 허용한 파일은 묻는 줄 뒤에 "첨부한 파일" 줄로: 여러 개를 줄바꿈으로 잇지 않아요', () => {
  for (const [locale, label] of [['ko', '첨부한 파일'], ['en', 'Attached files']]) {
    const { rows } = consentFacts(i18nFor(locale).t, 'bot', { provider: 'Claude', room: '개발', posts: 'with', files: '회의록.md' });
    assert.deepEqual(rows.map((r) => r.id), ['sends', 'use', 'files']);
    assert.deepEqual([rows[2].label, rows[2].text], [label, '회의록.md']);
    assert.doesNotMatch(rows[0].text, /회의록|\n/);
  }
});

test('워크스페이스 전체 단추의 이름은 앞말·이름·뒷말로 나뉘어, 자리가 모자라면 이름만 줄어요', () => {
  const spaces = [{ id: 1, name: '가나다 팀' }, { id: 2, name: '회사', isDefault: true }];
  const [ko, en] = ['ko', 'en'].map((l) => consentNames(i18nFor(l).t, [], spaces));
  assert.deepEqual([ko.spaceParts(1), ko.space(1)], [['', '가나다 팀', ' 전체'], '가나다 팀 전체']);
  assert.deepEqual([en.spaceParts(1), en.space(1)], [['All of ', '가나다 팀', ''], 'All of 가나다 팀']);
  for (const names of [ko, en]) for (const id of [2, 9]) assert.deepEqual(names.spaceParts(id), ['', names.space(id), ''], '기본 워크스페이스와 나간 곳은 그 말 그대로');
  assert.notEqual(ko.space(2), ko.space(9));
});

test('이미 올린 글에서 물을 파일: 끈 표시가 있는 글의 파일은 묻지 않아요', () => {
  const files = [{ id: 'f1', name: '회의록.md' }];
  assert.deepEqual(filesToAsk({ meta: { files } }), files);
  assert.deepEqual(filesToAsk({ meta: { files, aiFiles: false } }), []);
  assert.equal(filesToAsk({ meta: {} })?.length, undefined);
});

test('봇 지침: 한도를 넘었을 때만 까닭을 말하고, 글자 수는 가까울 때부터 보임', () => {
  assert.ok(GUIDE_NEAR < GUIDE_MAX);
  assert.equal(guideOver(0), '');
  assert.equal(guideOver(GUIDE_MAX), '');
  assert.match(guideOver(GUIDE_MAX + 12), /12/);
});
