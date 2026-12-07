import test from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { foreignRoomLabel } from '../core/flowStart.mjs';
import { wsText, wsDeskText } from '../core/workspaceText.mjs';
import { handoffText } from '../core/botHandoff.mjs';
import { botMemoryRestored } from '../core/botName.mjs';
import { roomKindLabel, roomKindName } from '../core/roomTerms.mjs';
import { memoByT } from '../core/i18n/lazy.mjs';

const en = createI18n('en').t;
const ko = createI18n('ko').t;
const noHangul = (s) => assert.ok(!/[가-힣]/.test(s), s);

test('en: standalone labels are capitalized, sentence forms stay lowercase', () => {
  assert.equal(roomKindLabel(false, en), 'Channel');
  assert.equal(roomKindLabel(true, en), 'Direct message');
  assert.equal(foreignRoomLabel(null, en), 'Place');
  assert.equal(roomKindName(false, en), 'channel');
  assert.equal(roomKindLabel(true, ko), '다이렉트 메시지');
  assert.equal(foreignRoomLabel(null, ko), '곳');
});

test('en: unknown place, member label, memory sentence', () => {
  assert.equal(wsDeskText(en).place({}), 'Work area elsewhere');
  assert.equal(wsDeskText(en).place({ title: 'dev', dm: false }), 'Work area of the "dev" channel');
  assert.equal(handoffText(en).requestBy(''), "A member's request");
  const m = botMemoryRestored(false, en);
  noHangul(m);
  assert.ok(m.includes("server's channel memory") && m.includes('check the channel memory'), m);
});

test('builders are built once per t', () => {
  assert.equal(wsText(en), wsText(en));
  assert.equal(wsText(), wsText(ko === en ? en : undefined));
  let n = 0;
  const f = memoByT(() => ({ n: ++n }));
  assert.equal(f(en).n, 1);
  assert.equal(f(en).n, 1);
  assert.equal(f(ko).n, 2);
});
