// 폰의 백그라운드 명령: 상세에는 명령과 결과, 멈춘 묶음의 이름은 "멈춤", 답 뒤에 끝난 Codex 명령의 끝남 줄(app/test/commandRows.test.mjs 의 짝)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';
import { slimEntry } from '../../app/electron/remoteAi.mjs';

const { NowPage, WorkSheet } = await load('ui/WorkSheet.jsx');
const { AiEntry } = await load('ui/AiParts.jsx');
const row = (over) => ({ id: 'T1.7', kind: 'terminal', title: 'npm run dev', state: 'running', startedAt: Date.now() - 5000, steps: [], ...over });
const part = { id: 'item-7', kind: 'tool', tool: 'command', group: 'command', target: 'npm run dev', input: 'npm run dev', output: '3000에서 듣는 중', status: 'done' };

async function detail(t, x, entries = []) {
  const v = await phone(t);
  const ctl = { current: null };
  await v.open(WorkSheet, { ctl, remote: {}, scope: { kind: 'solo', key: 'k' }, snap: { entries, parts: [], board: [x], stopTask: async () => {} }, toast() {} });
  t.after(() => v.run(() => new Promise((ok) => { setTimeout(ok, 400); })));
  await v.run(() => ctl.current.open({ task: x.id, title: x.title }));
  return v;
}

test('명령의 상세: 빈 단계 대신 명령과 결과', async (t) => {
  const v = await detail(t, row({ toolUseId: 'item-7' }), [slimEntry({ id: 'e', type: 'ai', text: '켰어요', parts: [part] })]);
  assert.match(v.text(), /명령[\s\S]*npm run dev[\s\S]*결과[\s\S]*3000에서 듣는 중/);
  assert.doesNotMatch(v.text(), /단계/);
});

test('명령도 결과도 모르면 상태만 있고 빈 칸을 두지 않음', async (t) => {
  const v = await detail(t, row({ id: 'b1', kind: 'shell', title: '서버 켜기' }));
  assert.equal(v.all('.step-card').length, 0);
  assert.doesNotMatch(v.text(), /단계/);
});

test('멈춘 명령의 묶음 이름은 "멈춤"이고, 잘 끝난 것은 따로 "끝남"', async (t) => {
  const v = await phone(t);
  const done = (id, state) => ({ id, title: `일 ${id}`, state, took: 3000, depth: 0 });
  await v.open(NowPage, { rows: { live: [], bg: [], done: [done('a', 'stopped')] }, onOpen() {} });
  assert.deepEqual(v.all('.now-group').map((x) => x.textContent.match(/^\S+ \d+/)[0]), ['멈춤 1']);
  assert.equal(v.text().split('멈춤').length - 1, 1, '줄에서 되풀이하지 않음');
  await v.open(NowPage, { rows: { live: [], bg: [], done: [done('a', 'stopped'), done('c', 'failed'), done('b', 'done')] }, onOpen() {} });
  assert.deepEqual(v.all('.now-group').map((x) => x.textContent.match(/^\S+ \d+/)[0]), ['멈춤 1', '끝남 2']);
});

test('답 뒤에 끝난 Codex 명령: Mac 이 보낸 줄이 Claude 와 같은 끝남 줄로 보임', async (t) => {
  const v = await phone(t);
  const e = slimEntry({ id: 'n', type: 'session', auto: true, autoTask: 'npm test', text: '‘npm test’ 끝남', at: new Date().toISOString() });
  await v.open(AiEntry, { e, ai: 'codex', me: null });
  assert.match(v.all('.ai-auto-note')[0].textContent, /‘npm test’ 끝남/);
  assert.equal(v.all('.msg-system').length, 0);
});
