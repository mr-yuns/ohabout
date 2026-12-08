import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HANGUL, localize } from '../scripts/shotLang.mjs';

const scenes = JSON.parse(readFileSync(new URL('../scripts/shots/i18n-app-scenes.json', import.meta.url), 'utf8'));
const phoneScenes = JSON.parse(readFileSync(new URL('../../mobile/scripts/shots/i18n-phone-scenes.json', import.meta.url), 'utf8'));

test('localize: key, keys and ko/en pairs follow the shot language (including ko)', () => {
  const state = { a: { key: 'auth.login.pwMin', params: { n: 10 } }, b: { keys: ['alerts.notice.expired', 'nav.app.heldNote'] }, c: { ko: '가', en: 'A' } };
  const ko = localize(state, 'ko');
  const en = localize(state, 'en');
  assert.match(ko.a, /10/);
  assert.ok(HANGUL.test(ko.a) && HANGUL.test(ko.b) && ko.c === '가');
  assert.match(en.a, /10/);
  assert.ok(!HANGUL.test(en.a) && !HANGUL.test(en.b) && en.c === 'A');
});

test('localize: plain Korean text equal to a dictionary value still turns English, other values stay', () => {
  assert.equal(localize('x', 'en'), 'x');
  assert.notEqual(localize('이메일 또는 비밀번호가 맞지 않아요.', 'en'), '이메일 또는 비밀번호가 맞지 않아요.');
  assert.equal(localize('이메일 또는 비밀번호가 맞지 않아요.', 'ko'), '이메일 또는 비밀번호가 맞지 않아요.');
  assert.deepEqual(localize({ __merge: { email: 'me@example.com' }, pwMin: 10 }, 'en'), { __merge: { email: 'me@example.com' }, pwMin: 10 });
});

test('auth scenes: no Hangul is injected into the English auth state', () => {
  const bad = [];
  const walk = (v, where) => {
    if (typeof v === 'string') { if (HANGUL.test(v)) bad.push(`${where}: ${v}`); }
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, where);
  };
  for (const sc of scenes.filter((s) => s.runner === 'auth')) {
    for (const st of sc.steps || []) for (const f of ['auth', 'app', 'rec', 'savedAccounts']) if (st[f]) walk(localize(st[f], 'en'), sc.name);
  }
  assert.deepEqual(bad, []);
});

test('phone room-search scene clicks the real button label from the dictionary', () => {
  const sc = phoneScenes.find((s) => s.name === 'm.room.find');
  const click = sc.steps.find((s) => s.scope === '.icon-btn' && s.click);
  assert.deepEqual(click.click, { key: 'mobile.search.inRoom' });
});
