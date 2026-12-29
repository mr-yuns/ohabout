// 이름을 붙인 승인 목록으로 답하기(S2A-52): 화면은 작업 목록의 이름을 붙인 사본을 보여요. 그 카드의 단추를 눌러 답이 정말 Mac 으로 나가는지, 그사이 바뀐 요청이면 나가지 않는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { e2ee, openSigned, sealSigned } from '@core/index.mjs';
import { load, phone, quietRoom } from './support/screen.mjs';

const h = React.createElement;
const MAC = '1'.repeat(24), OTHER = '2'.repeat(24);
const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const scope = { kind: 'solo', key: 'solo:claude:a' };
const base = { ai: 'claude', canRespond: true, createdAt: '2026-12-26T00:00:00Z', scope, roomTitle: '에이전트 · npm test 를 돌려 줘' };
const BASH = { ...base, id: 1, kind: 'tool', tool: 'Bash', summary: '테스트를 돌려요', detail: 'npm test', lines: 1 };
const PLAN = { ...base, id: 2, kind: 'plan', tool: 'ExitPlanMode', detail: '# 계획\n1. 고치기', planChoices: [['plan-default', '매번 묻기', '']] };
const ASK = { ...base, id: 3, kind: 'choice', tool: 'AskUserQuestion', questions: [{ id: 'q', question: '어디에 둘까요?', options: [{ label: '여기', description: '' }, { label: '저기', description: '' }] }] };
const NAMES = [{ key: scope.key, name: '시험 돌리기' }];
const NONE = [];
const later = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** 실제 다리·대기 목록·화면 부품을 MobileApp 과 같이 이어요. Mac 만 가짜예요. */
async function open(t, first, { sheet = false } = {}) {
  const { RemoteAi } = await load('bridge/remote.js');
  const { ApprovalContext, ApprovalSheet, ApprovalsScreen, useApprovals } = await load('ui/Approvals.jsx');
  const { AiDock, useDock } = await load('ui/AiSteps.jsx');
  const { namedAsks } = await load('ui/aiState.js');
  t.after(() => later(400)); // 눌림·시트의 움직임까지 마친 뒤 문서를 치워요
  const s = await phone(t);
  let time = 10_000;
  t.mock.method(performance, 'now', () => time);
  const got = [], toasts = [];
  let waiting = [first];
  const reply = (m, value) => { const x = sealSigned({ t: 'result', re: m.id, ok: true, value }, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: x.id, fromSid: m.toSid, body: x.body }); };
  const remote = new RemoteAi({ me: () => ME, timeoutMs: 2000, authorizeAi: async () => true, send: (m) => {
    const { op, args } = openSigned(m.body, ME, { id: m.id, dir: 'p2m' }).value;
    if (op === 'approval.respond') { got.push([m.toSid, args.id, args.answer]); waiting = waiting.filter((x) => x.id !== args.id); }
    queueMicrotask(() => reply(m, op === 'approval.list' ? { items: waiting } : op === 'approval.respond' ? { answered: true } : op === 'consent.preflight' ? { provider: 'claude' } : {}));
  } });
  const macs = (...sids) => remote.onMessage({ type: 'mac_status', macs: sids.map((sid) => ({ sid, device: 'MacBook', online: true, lastSeen: '2026-12-26T01:00:00Z', activeAt: 10 })) });
  const event = (ev, data) => { const x = sealSigned({ t: 'event', ev, ...data }, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: x.id, fromSid: MAC, body: x.body }); };
  macs(MAC);
  const room = quietRoom({ remote });
  const toast = (x) => toasts.push(x);
  let seen;
  const Page = ({ screen }) => {
    const asked = useApprovals({ room, toast, enabled: true });
    const list = React.useMemo(() => namedAsks(asked.list, NAMES), [asked.list]);
    const approvals = { ...asked, list, current: asked.current && (list.find((a) => a.id === asked.current.id) || asked.current) };
    seen = approvals;
    const dock = useDock(approvals, scope, NONE);
    return h(ApprovalContext.Provider, { value: approvals }, h('div', { className: 'screen' }, screen === 'list' ? h(ApprovalsScreen, { onBack() {} }) : sheet ? null : h(AiDock, { dock, approvals })),
      sheet ? h(ApprovalSheet, { a: approvals.current, list: approvals.list, onOpen: approvals.open, onClose: approvals.close, onRespond: approvals.respond, onRefine: approvals.refine }) : null);
  };
  await s.open(Page, { screen: sheet === 'list' ? 'list' : '' });
  await s.run(() => later(20));
  if (sheet === true) await s.run(() => seen.open(first.id));
  assert.equal(seen.list[0]?.taskName, '시험 돌리기', '화면이 쓰는 목록은 이름 붙은 것');
  const press = async (name) => {
    time += 700;
    const b = s.button(name);
    assert.ok(b, `단추 없음: ${name} · ${s.all('button').map((x) => x.textContent).join(' | ')}`);
    assert.ok(!s.propsOf(b).disabled, `흐린 단추: ${name}`);
    await s.run(async () => { await s.propsOf(b).onClick({ target: b, currentTarget: b, preventDefault() {}, stopPropagation() {}, nativeEvent: {} }); });
    await s.run(() => later(20));
  };
  return { s, got, toasts, press, macs, event, seen: () => seen };
}

for (const [name, ask, button, answer] of [['승인', BASH, '이번만 승인', 'once'], ['거절', BASH, '거절', 'deny'], ['계획', PLAN, '진행하기', 'plan-default']]) {
  test(`입력칸 위 카드의 [${button}]: 이름 붙은 ${name} 요청의 답이 Mac 으로 나감`, async (t) => {
    const d = await open(t, ask);
    await d.press(button);
    assert.deepEqual(d.got, [[MAC, ask.id, answer]]);
    assert.deepEqual([d.toasts, d.seen().list], [[], []]);
  });
}

test('승인 목록 화면의 카드도 답이 나감', async (t) => {
  const d = await open(t, BASH, { sheet: 'list' });
  await d.press('이번만 승인');
  assert.deepEqual(d.got, [[MAC, 1, 'once']]);
});

test('시트의 [거절]도 답이 나감', async (t) => {
  const d = await open(t, BASH, { sheet: true });
  await d.press('거절');
  assert.deepEqual(d.got, [[MAC, 1, 'deny']]);
});

test('질문 카드: 고른 답이 나감', async (t) => {
  const d = await open(t, ASK);
  await d.press(/^저기/);
  await d.press('답 보내기');
  assert.deepEqual(d.got.map((x) => x.slice(0, 2)), [[MAC, 3]]);
  assert.match(JSON.stringify(d.got[0][2]), /저기/);
});

test('본 카드가 그사이 바뀌었으면 옛 카드의 답은 나가지 않음: 같은 번호의 계획이 다른 방식으로 바뀜, Mac 이 바뀜', async (t) => {
  const d = await open(t, PLAN);
  const old = d.seen().list[0];
  await d.s.run(() => d.event('approval', { approval: { ...PLAN, planChoices: [['plan-bypassPermissions', '묻지 않기', '']] } }));
  const late = (a, answer) => d.s.run(() => assert.rejects(d.seen().respond(a, answer), (e) => e.code === 'mac_changed' && /바뀌어 보내지 않았어요/.test(e.message)));
  await late(old, 'plan-default');
  const now = d.seen().list[0];
  await d.s.run(() => d.macs(OTHER));
  await late(now, 'plan-bypassPermissions');
  await d.s.run(() => later(400));
  assert.deepEqual(d.got, []);
});

test('같은 요청·같은 이름이면 같은 사본이고, 사본을 다시 펼쳐도 어느 요청인지 앎', async () => {
  const { askOf, namedAsks } = await load('ui/aiState.js');
  const [a] = namedAsks([BASH], NAMES);
  assert.equal(namedAsks([BASH], [...NAMES])[0], a);
  assert.equal(namedAsks([BASH], [{ key: scope.key, name: '새 이름' }])[0].taskName, '새 이름');
  assert.deepEqual([askOf(a), askOf({ ...a, more: 1 }), askOf(BASH), askOf(null)], [BASH, BASH, BASH, null]);
  assert.deepEqual(JSON.parse(JSON.stringify(a)), { ...BASH, taskName: '시험 돌리기' });
});

test('MobileApp 은 이 목록을 그대로 띠·카드·시트에 줌', () => {
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /const approvals = \{ \.\.\.asked, list: askList, current: asked\.current && \(askList\.find\(\(a\) => a\.id === asked\.current\.id\) \|\| asked\.current\) \};/);
  assert.match(app, /<ApprovalSheet a=\{approvals\.current\}[^>]*onRespond=\{approvals\.respond\}/);
});
