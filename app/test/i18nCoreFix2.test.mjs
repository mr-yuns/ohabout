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

test('memoized builders built with the global t follow a language switch (no precomputed strings)', async () => {
  const { t: tGlobal, setLocale, getLocale } = await import('../core/i18n/index.mjs');
  const { wsRoomText } = await import('../core/workspaceText.mjs');
  const { flowStartText } = await import('../core/flowStart.mjs');
  const { handoffRoomText } = await import('../core/botHandoff.mjs');
  const builders = { wsText, wsRoomText, wsDeskText, flowStartText, handoffText, handoffRoomText };
  const snap = (o) => JSON.parse(JSON.stringify(Object.fromEntries(Object.keys(o).filter((k) => typeof o[k] !== 'function').map((k) => [k, o[k]]))));
  const before = getLocale();
  try {
    const views = Object.fromEntries(Object.entries(builders).map(([n, b]) => [n, b(tGlobal)]));
    for (const loc of ['en', 'ko', 'en']) {
      setLocale(loc);
      const fresh = createI18n(loc).t;
      for (const [n, b] of Object.entries(builders)) assert.deepEqual(snap(views[n]), snap(b(fresh)), `${n} in ${loc}`);
    }
    setLocale('en');
    const d = wsDeskText(tGlobal);
    assert.equal(d.emptyTitle, 'Send a follow-up request to the work area');
    setLocale('ko');
    assert.ok(/[가-힣]/.test(d.emptyTitle) && /[가-힣]/.test(d.termNeedFirst) && /[가-힣]/.test(d.termBusy));
  } finally { setLocale(before); }
});
