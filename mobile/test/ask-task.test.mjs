// AI에게 묻기의 [작업으로 맡기기]: 답마다 글이 따로라 앞 글을 맡기는 중에 다른 답을 맡겨도 섞이거나 사라지지 않아요.
// 맡기지 못했고 그 시트가 닫혀 있으면 글은 그 자리에서 새 작업 시트로 가요. 진짜 화면(Ask.jsx)을 그려 눌러 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, phone, quietRoom } from './support/screen.mjs';
import { ko } from './support/dict.mjs';

const { default: Ask } = await load('ui/Ask.jsx');
const { aiDraft, takeHandoff } = await load('ui/aiDraft.js'); // 화면과 같은 보관을 봐요
const AGENT = { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' };
const STATUS = { enabled: true, noticed: true, agent: AGENT, ready: 'ok', reason: '', assist: false };
const [HAND, SEND, CANCEL] = [ko('mobile.ask.doTask'), ko('ai.ask.send'), ko('common.cancel')];
const later = () => { let ok; let no; const p = new Promise((a, b) => { ok = a; no = b; }); return { p, ok, no }; };

/** 답 둘이 있는 묻기 화면. starts: 만들기 요청들(손으로 끝냄) */
async function answered(t) {
  const s = await phone(t); const make = s.doc.createElement;
  s.doc.createElement = (tag) => Object.assign(make(tag), { toggleAttribute() {} }); // 작은 문서에 없는 것(더 볼 것 표시, ask.js markMore)
  const starts = []; const sends = []; const gone = []; const toasts = []; let hear = () => {}; let n = 0;
  const remote = {
    mac: { sid: 'mac-a', device: 'MacBook' }, picked: 'mac-a', macs: [], on() {}, off() {},
    ask: { on: (fn) => { hear = fn; }, off() {}, stop: async () => true, status: async () => STATUS, start: async () => { n += 1; return { id: `run-${n}` }; } },
    solo: { start: () => { const x = later(); starts.push(x); return x.p; }, send: async (key, text) => { sends.push([key, text]); return { queued: true }; } },
  };
  const room = quietRoom({ remote, epoch: 1, user: { id: 7 } });
  const c = { room, rooms: [], space: null, askContext: () => null, back() {}, go: (kind, p) => gone.push([kind, p.key]), toast: (...a) => toasts.push(a) };
  const show = (on = true) => s.open(on ? Ask : () => null, { c, question: '첫 질문', spaceId: null, status: STATUS });
  await show(); await s.settle();
  await s.run(() => hear({ id: 'run-1', state: 'answer', text: '첫 답' }));
  await s.type('.composer-input', '둘째 질문'); await s.on('.ak-form', 'onSubmit'); await s.settle();
  await s.run(() => hear({ id: 'run-2', state: 'answer', text: '둘째 답' }));
  const hands = () => s.all('button').filter((b) => b.textContent === HAND);
  assert.equal(hands().length, 2);
  const field = () => s.all('.ak-handoff')[0] || null;
  const box = () => s.all('.sheet')[0]; const inSheet = (name) => box().querySelectorAll('button').find((b) => b.textContent.trim() === name);
  return {
    s, room, starts, sends, gone, toasts, show, field,
    open: (i) => s.run(() => s.propsOf(hands()[i]).onClick({})),
    write: (text) => s.type('.ak-handoff', text),
    sheet: () => (field() && s.propsOf(field()).value) || '',
    locked: () => !!s.propsOf(field()).readOnly,
    send: () => s.run(() => { void s.propsOf(inSheet(SEND)).onClick({}); }), // 끝나기를 기다리지 않음
    cancel: async (wait = 400) => { await s.run(() => s.propsOf(inSheet(CANCEL)).onClick({})); await new Promise((r) => { setTimeout(r, wait); }); await s.settle(); },
    end: async (i, how) => { await s.run(async () => { if (how === 'ok') starts[i].ok(`codex:k${i + 1}`); else starts[i].no(Object.assign(new Error('안 됨'), { code: 'busy' })); }); await new Promise((r) => { setTimeout(r, 500); }); await s.settle(); }, // 단추의 돌이가 잠깐 더 도는 시간까지
    fresh: () => aiDraft(room, 7, 'new').state.text,
  };
}

test('맡기는 중에 닫고 다른 답을 맡기다 앞 것이 실패하면, 앞 글은 그 자리에서 새 작업 시트로 가고 둘째 시트와 글은 그대로', async (t) => {
  const p = await answered(t);
  await p.open(0); await p.write('고친 첫 글'); await p.send(); assert.equal(p.locked(), true, '보내는 중에는 고칠 수 없음');
  await p.cancel(); assert.equal(p.fresh(), '', '아직 보내는 중');
  await p.open(1); assert.ok(p.sheet().includes('둘째 답')); assert.equal(p.locked(), false, '다른 답을 맡기는 것은 막지 않음');
  await p.write('고친 둘째 글');
  await p.end(0, 'no');
  assert.deepEqual([p.fresh(), p.sheet(), p.gone], ['고친 첫 글', '고친 둘째 글', []]);
  await p.cancel(); assert.equal(p.fresh(), '고친 첫 글', '둘째를 취소해도 앞 글은 남음');
});

test('둘째 시트에서 [보내기]까지 눌러도 두 글이 섞이지 않고 각각 한 번씩 감', async (t) => {
  const p = await answered(t);
  await p.open(0); await p.write('고친 첫 글'); await p.send(); await p.cancel(0); // 닫히는 움직임이 끝나기 전에 바로
  await p.open(1); await p.write('고친 둘째 글'); await p.send();
  assert.equal(p.starts.length, 2);
  await p.end(0, 'ok');
  assert.deepEqual([p.sheet(), p.gone, p.sends], ['고친 둘째 글', [], [['codex:k1', '고친 첫 글']]], '앞 것이 끝나도 둘째 시트는 열려 있고 화면을 옮기지 않음');
  await p.end(1, 'ok');
  assert.deepEqual([p.sends[1], p.gone, p.fresh()], [['codex:k2', '고친 둘째 글'], [['homeAi.chat', 'codex:k2']], '']);
});

test('같은 답의 시트가 열려 있으면 실패해도 글은 시트에 그대로, 성공하면 닫히고 그 작업으로 감', async (t) => {
  const p = await answered(t);
  await p.open(0); await p.write('고친 첫 글'); await p.send(); await p.end(0, 'no');
  assert.deepEqual([p.sheet(), p.locked(), p.fresh(), p.toasts.length], ['고친 첫 글', false, '', 1], '한 곳에만');
  await p.send(); await p.end(1, 'ok');
  assert.deepEqual([p.gone, p.fresh(), p.sends], [[['homeAi.chat', 'codex:k2']], '', [['codex:k2', '고친 첫 글']]]);
  takeHandoff(p.room, 7); assert.equal(p.fresh(), '', '보낸 글이 새 작업 시트로 오지 않음');
});

test('보내는 중에 닫은 답을 다시 열면 보내던 그 글이 보이고, 실패하면 거기서 다시 보낼 수 있음', async (t) => {
  const p = await answered(t);
  await p.open(0); await p.write('고친 첫 글'); await p.send(); await p.cancel(); await p.open(0);
  assert.deepEqual([p.sheet(), p.locked()], ['고친 첫 글', true]);
  await p.end(0, 'no'); assert.deepEqual([p.sheet(), p.locked(), p.fresh()], ['고친 첫 글', false, '']);
});

test('화면을 떠난 뒤 실패해도 새 작업 시트로 가고, 그사이 계정이 바뀌었으면 어디로도 가지 않음', async (t) => {
  for (const left of [false, true]) await t.test(left ? '다른 계정' : '화면만 떠남', async (t) => {
    const p = await answered(t);
    await p.open(0); await p.write('고친 첫 글'); await p.send(); await p.show(false);
    if (left) { p.room.epoch = 2; p.room.user = { id: 9 }; }
    await p.end(0, 'no');
    assert.deepEqual([p.fresh(), aiDraft(p.room, 9, 'new').state.text, p.gone], [left ? '' : '고친 첫 글', '', []]);
  });
});

test('시트를 닫지 않고 화면을 떠난 글도 다음에 새 작업을 열면 넘어옴', async (t) => {
  const p = await answered(t);
  await p.open(0); await p.write('고친 첫 글'); takeHandoff(p.room, 7); assert.equal(p.fresh(), '', '열려 있는 동안에는 가져가지 않음');
  await p.show(false); takeHandoff(p.room, 7); assert.equal(p.fresh(), '고친 첫 글');
});

test('[보내기]를 누른 글은 기다리지 않고 바로 기기에 남아, 작업이 만들어지기 전에 앱이 꺼져도 사라지지 않음', async (t) => {
  const p = await answered(t); const rows = new Map(); const live = new Map(); // 기다렸다 쓰는 것(now 가 아님)은 적히지 않은 채 꺼진 것으로 봐요
  p.room.drafts = { files: { has: () => false, drop() {} }, kept: () => [...rows.keys()], attach: (scope, l) => { live.set(scope, l); return null; }, touch: (scope, none, now) => { if (none) rows.delete(scope); else if (now) rows.set(scope, live.get(scope).read()); } };
  await p.open(0); await p.write('고친 첫 글'); assert.equal(rows.size, 0);
  await p.send(); assert.deepEqual([...rows.values()].map((x) => x.text), ['고친 첫 글']);
  await p.end(0, 'ok'); assert.deepEqual([p.sends, rows.size], [[['codex:k1', '고친 첫 글']], 0], '간 뒤에는 남지 않음');
});
