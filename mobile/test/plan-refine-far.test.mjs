// "답을 기다리는 작업" 화면의 [더 다듬기](S2A-60): 답하지 않고 그 작업을 열어 입력칸에서 고칠 점을 받아요. 진짜 승인 줄·작업 화면에 흉내 낸 Mac 을 붙여요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { load, phone, quietRoom } from './support/screen.mjs';
import { join, line, mac } from './support/twoMacs.mjs';

const h = React.createElement;
const KEY = 'solo:claude:k1';
const plan = (ai) => ({ id: 41, ai, canRespond: true, createdAt: '2026-12-26T00:00:00Z', scope: { kind: 'solo', key: KEY }, roomTitle: '에이전트 · 장바구니', cwd: '/w', kind: 'plan', tool: 'ExitPlanMode', detail: '# 계획\n1. 고치기', planChoices: [['plan-default', '매번 묻기', '']] });
const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

/** 승인 줄 + 목록 화면(또는 시트) + 누르면 열리는 작업 화면: MobileApp.jsx 가 잇는 것과 같은 함수로 */
async function open(t, { ai = 'claude', sheet = false, steer = 'plan', start = null } = {}) {
  const { ApprovalContext, ApprovalSheet, ApprovalsScreen, useApprovals } = await load('ui/Approvals.jsx');
  const { SoloChat } = await load('ui/HomeAi.jsx');
  const { askScreen, stackTo } = await load('ui/aiState.js');
  const { RemoteAi } = await load('bridge/remote.js');
  t.after(() => wait(450)); // 시트·눌림의 움직임까지 마친 뒤 문서를 치워요
  const s = await phone(t);
  const make = s.doc.createElement.bind(s.doc); // 칩의 글자 폭을 재는 캔버스
  s.doc.createElement = (tag, ...x) => Object.assign(make(tag, ...x), tag === 'canvas' ? { getContext: () => ({ measureText: (v) => ({ width: v.length * 8 }) }) } : {});
  const a = mac('a', { device: 'MacBook', key: KEY, log: [line('a0', '첫 요청', 'me')] });
  a.waits = [plan(ai)];
  a.live = { streamId: 's1', kind: 'chat', startedAt: 1, parts: [] };
  if (steer) a.extra = { steer, tasks: [] };
  a.info = { ais: ['claude', 'codex'].map((id) => ({ id, name: id, connected: true, ok: true, available: true, login: 'ok', choices: { models: [] } })) };
  const p = join(RemoteAi, [a]); const room = quietRoom({ remote: p.remote, epoch: 1, user: { id: 7 }, rooms: [], aiDrafts: null });
  const view = {}; let n = 0;
  const toast = () => {};
  const App = () => {
    const [stack, setStack] = React.useState(start || [{ key: 'w', kind: 'approvals', params: {} }]);
    const asks = useApprovals({ room, toast, enabled: true });
    if (asks.goTo) asks.goTo.current = (id) => {
      const to = askScreen(asks.list.find((x) => x.id === id), a.sid);
      if (to) setStack((st) => stackTo(st, to, (kind, params) => ({ key: `n${n += 1}`, kind, params })));
      return !!to;
    };
    Object.assign(view, { stack, asks });
    const top = stack.at(-1);
    return h(ApprovalContext.Provider, { value: asks },
      top.kind === 'homeAi.chat' ? h(SoloChat, { room, sKey: top.params.key, ai: top.params.ai, name: top.params.name, cwd: '/w', mac: a.sid, row: null, me: { id: 7 }, toast, onBack() {} })
        : h(ApprovalsScreen, { rooms: [], onBack() {} }),
      sheet ? h(ApprovalSheet, { a: asks.current, list: asks.list, onOpen: asks.open, onClose: asks.close, onRespond: asks.respond, onRefine: asks.refine }) : null);
  };
  const act = async (fn) => { await s.run(fn); for (let i = 0; i < 6; i += 1) await s.settle(); };
  await s.open(App, {}); await act(() => wait(60));
  const click = async (label) => {
    await act(() => wait(700)); // 새로 뜬 것을 잘못 누르지 않게 잠깐 막는 동안
    const b = s.button(label); assert.ok(b, `단추 없음: ${label}`);
    await act(() => { void s.propsOf(b).onClick({ target: b, currentTarget: b, preventDefault() {}, stopPropagation() {}, nativeEvent: {} }); });
  };
  return { s, a, p, view, act, click, denied: () => a.asked.filter(([op]) => op === 'approval.respond').map(([, x]) => x.answer), text: () => s.doc.body.textContent };
}

for (const ai of ['claude', 'codex']) for (const sheet of [false, true]) {
  test(`${ai}: ${sheet ? '시트' : '목록'}의 [더 다듬기]는 거절하지 않고 그 작업을 열어 입력칸에 초점`, async (t) => {
    const v = await open(t, { ai, sheet });
    if (sheet) await v.act(() => v.view.asks.open(41));
    await v.click('더 다듬기');
    await v.act(() => wait(500));
    assert.deepEqual(v.denied(), [], '계획을 거절하지 않음');
    assert.deepEqual(v.view.stack.map((x) => x.kind), ['approvals', 'homeAi.chat'], '뒤로 가면 목록');
    assert.deepEqual([v.view.stack[1].params.key, v.view.stack[1].params.name], [KEY, '장바구니']);
    assert.match(v.text(), /무엇을 바꿀까요\?.*아래 입력칸에 적어 보내면 계획을 다시 세워요/);
    assert.equal(v.s.doc.activeElement?.tagName, 'TEXTAREA');
    assert.equal(v.view.asks.refineNext.current, null);
  });
}

test('이미 열어 둔 작업이면 새로 쌓지 않고 거기로 돌아가요', async (t) => {
  const chat = { key: 'c', kind: 'homeAi.chat', params: { key: KEY, ai: 'claude', name: '장바구니' } };
  const v = await open(t, { start: [{ key: 'h', kind: 'home', params: {} }, chat, { key: 'w', kind: 'approvals', params: {} }] });
  await v.click('더 다듬기');
  assert.deepEqual(v.view.stack.map((x) => x.key), ['h', 'c']);
  assert.deepEqual(v.denied(), []);
});

test('고칠 점을 받지 못하는 옛 Mac: 그 작업을 열기만 하고 저절로 거절하지 않음', async (t) => {
  const v = await open(t, { steer: '' });
  await v.click('더 다듬기');
  await v.act(() => wait(500));
  assert.deepEqual(v.denied(), []);
  assert.equal(v.view.stack.at(-1).kind, 'homeAi.chat');
});

test('여는 화면: 채널 작업 공간의 것은 그 작업 공간, 서비스 봇의 것은 없음. 앱이 같은 함수로 이어요', async () => {
  const { askScreen, stackTo } = await load('ui/aiState.js');
  assert.deepEqual(askScreen({ ai: 'codex', scope: { kind: 'room', roomId: '3' } }), { kind: 'channelAi.room', params: { roomId: 3 } });
  assert.equal(askScreen({ ai: 'codex', scope: { kind: 'room', roomId: 3 }, svcBot: { botId: 1 } }), null);
  assert.equal(askScreen(undefined), null);
  const make = (kind, params) => ({ key: 'n', kind, params });
  const old = { key: 'o', kind: 'channelAi.room', params: { roomId: 3 } };
  assert.deepEqual(stackTo([old, { key: 'x', kind: 'approvals' }], { kind: 'channelAi.room', params: { roomId: 3 } }, make), [old]);
  assert.equal(stackTo([old], { kind: 'channelAi.room', params: { roomId: 4 } }, make).length, 2);
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /asked\.goTo\.current = \(id\) => \{\s*const to = askScreen\([\s\S]{0,160}setStack\(\(s\) => stackTo\(s, to, entry\)\)/);
});
