import assert from 'node:assert/strict';
import test from 'node:test';
import { createI18n } from '@core/i18n/index.mjs';
import { findRoomMessageHit } from '../src/ui/roomSearch.js';
import { authorOf } from '../src/ui/replyHead.js';

const en = createI18n('en').t;
const ko = createI18n('ko').t;
const bot = { id: 1, bodyRev: 1, body: 'deploy done', authorIsAi: true, authorName: 'Dana', authorBotAlias: '' };

test('en: 이름 없는 봇 글쓴이는 영어 "Dana\'s bot", ko 는 예전 "Dana님의 봇"', () => {
  assert.equal(authorOf(bot, null, en), "Dana's bot");
  assert.equal(findRoomMessageHit(bot, 'deploy', en).author, "Dana's bot");
  assert.equal(authorOf(bot, null, ko), 'Dana님의 봇');
  assert.equal(findRoomMessageHit(bot, 'deploy', ko).author, 'Dana님의 봇');
  assert.ok(!/[가-힣]/.test(authorOf(bot, null, en)));
});
