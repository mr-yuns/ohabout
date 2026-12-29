// 화면·언어 같은 공유 설정(PA7-19): 서버가 잠깐 저장하지 못해도 조용히 다시 올려 다른 기기에도 가요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, phone, quietRoom } from './support/screen.mjs';

const { useSharedSettings } = await load('ui/sharedSettings.js');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** 몇 초 뒤 다시 하는 것을 바로 하게(시험만) */
const quick = (t) => {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => real(fn, ms >= 5e3 ? 5 : ms, ...a);
  t.after(() => { globalThis.setTimeout = real; });
};
const draw = async (t, answer) => {
  quick(t);
  const sent = [];
  let saved = null;
  const api = async (method, path, body) => {
    if (method === 'GET') return { settings: saved ? { language: saved } : {} };
    if (path !== '/api/me/settings/language') return { value: body.value, updatedAt: '2026-12-23T00:00:00.000Z' };
    sent.push(body.value);
    const e = answer(sent.length);
    if (e) throw e;
    saved = { value: body.value, updatedAt: `2026-12-23T00:00:0${sent.length}.000Z` };
    return saved;
  };
  const room = quietRoom({ api });
  let shared;
  const Probe = () => { shared = useSharedSettings({ room, enabled: true, userId: 7 }); return React.createElement("b", null, shared.values.language); };
  const page = await phone(t);
  await page.open(Probe, {});
  await page.settle();
  return { page, sent, room, set: (v) => page.run(() => shared.set('language', v)) };
};

test('서버가 잠깐 저장하지 못하면 화면은 바뀐 채 두고 조금 뒤 스스로 다시 올린다', async (t) => {
  const { page, sent, room, set } = await draw(t, (n) => (n < 3 ? Object.assign(new Error('서버 오류'), { status: 500 }) : null));
  await set('en');
  assert.equal(page.text(), 'en');
  for (let i = 0; i < 40 && sent.length < 3; i += 1) await page.run(() => wait(10));
  await page.settle();
  assert.deepEqual(sent, ['en', 'en', 'en']);
  assert.deepEqual(JSON.parse(room.prefs.get('shared.7')).dirty, {}, '올린 뒤에는 남은 표시가 없어요');
  await page.run(() => wait(40));
  assert.equal(sent.length, 3, '된 뒤에는 더 보내지 않아요');
});

test('값이 틀렸다는 답이면 되풀이해 보내지 않는다', async (t) => {
  const { page, sent, set } = await draw(t, () => Object.assign(new Error('안 됨'), { status: 400 }));
  await set('en');
  await page.run(() => wait(60));
  assert.equal(sent.length, 1);
});

test('만료된 뒤 다시 로그인해 돌아온, 올리지 못한 대화 그룹 변경은 로그인하자마자 서버로 올라간다', async (t) => {
  const groups = [{ id: 'g', name: '우리 팀', roomIds: [7] }]; const sent = [];
  const room = quietRoom({ api: async (method, path, body) => { if (method === 'GET') return { settings: { chatGroups: { value: [], updatedAt: '2026-12-01T00:00:00.000Z' } } }; sent.push([path, body.value]); return { value: body.value, updatedAt: '2026-12-24T00:00:00.000Z' }; } });
  room.prefs.set('shared.7', JSON.stringify({ values: { chatGroups: groups }, dirty: { chatGroups: '2026-12-01T00:00:00.000Z' } }));
  const Probe = () => { useSharedSettings({ room, enabled: true, userId: 7 }); return null; };
  const page = await phone(t); await page.open(Probe, {}); await page.settle();
  assert.deepEqual(sent.map(([path, v]) => [path, v.map((g) => g.name)]), [['/api/me/settings/chatGroups', ['우리 팀']]]);
  assert.deepEqual(JSON.parse(room.prefs.get('shared.7')).dirty, {});
});
