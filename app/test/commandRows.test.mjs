// 백그라운드 명령의 줄: 펼치면 "아직 단계가 없어요"가 아니라 명령과 결과(보일 것이 없으면 펼치지 않음). 답 뒤에 끝난 Codex 명령의 끝남 줄. 폰은 mobile/test/command-rows.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMac, mac } from './support/macScreen.mjs';
import { taskCommand } from '../src/lib/aiParts.js';
import { waitingParts } from '../src/lib/turnProgress.js';

const mods = await loadMac({ AiChat: 'src/components/AiChat.jsx#AiChat' });
if (!globalThis.localStorage) {
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); }, key: (i) => [...kept.keys()][i] ?? null, get length() { return kept.size; } };
}
globalThis.localStorage.setItem('ohabout:aiView', 'verbose'); // 간단히 보기의 상태 줄은 목록을 열지 않아요(명령은 할 일 카드에)
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const cmd = (id, input, over = {}) => ({ id, kind: 'tool', tool: 'command', group: 'command', target: input, input, status: 'done', ...over });
const row = (over) => ({ id: 'th.7', kind: 'terminal', title: 'npm run dev', state: 'running', startedAt: Date.now() - 5000, steps: [], ...over });
const NO_STEPS = /아직 단계가 없어요/;

test('명령 줄의 명령과 결과: 도는 차례 → 가장 가까운 기록에서 찾고, 띄웠다는 내부 알림은 결과가 아님', () => {
  const shell = row({ id: 'b1', kind: 'shell', title: '서버 켜기', toolUseId: 'tool-1' });
  const old = { id: 'e1', type: 'ai', parts: [cmd('tool-1', 'npm run dev', { output: '3000에서 듣는 중\n\n' })] };
  assert.deepEqual(taskCommand(shell, { entries: [old, { id: 'e2', type: 'ai', parts: [] }] }), { input: 'npm run dev', output: '3000에서 듣는 중' });
  assert.deepEqual(taskCommand(shell, { entries: [old], live: [cmd('tool-1', 'npm run dev', { output: 'Command running in background with ID: b1. Output is being written to: /tmp/x' })] }), { input: 'npm run dev', output: '' });
  assert.equal(taskCommand(shell, {}), null, '설명만 아는 줄은 보일 것이 없음');
  assert.deepEqual(taskCommand(row(), {}), { input: 'npm run dev', output: '' }, 'Codex 의 줄은 이름이 곧 명령');
  assert.equal(taskCommand({ id: 'a', kind: 'agent', title: '조사', toolUseId: 'tool-1' }, { entries: [old] }), null);
});

/** 상태 줄을 눌러 작업 목록을 편 대화 */
async function tray(t, tasks, entries = []) {
  const page = await mac(t, mods, { room: { aiInfo: async () => ({ models: [], limits: [], model: '', options: {} }) } });
  const make = page.doc.createElement;
  page.doc.createElement = (tag) => {
    const el = make(tag);
    el.style.setProperty = (k, v) => { el.style[k] = v; };
    if (tag === 'canvas') el.getContext = () => ({ measureText: (text) => ({ width: text.length * 7 }) });
    return el;
  };
  const own = { key: 'solo:codex:rows', folder: '/w', home: false, scope: { kind: 'solo', key: 'solo:codex:rows' }, chat: async () => true, stopTask: async () => {}, files: { key: 'solo:rows', discard: async () => {} } };
  const api = new Proxy(own, { get: (o, k) => (k in o ? o[k] : async () => null) });
  await page.open(mods.AiChat, { api, scopeKey: 'solo:codex:rows', ai: 'codex', ready: true, working: false, activity: null, entries, live: { on: false, parts: [], queue: [], extra: { tasks } }, approvals: [], draftKey: `k${Math.random()}`, folder: '/w', loaded: true, onToast() {} });
  await page.settle();
  const click = (el) => page.run(() => page.propsOf(el).onClick({ currentTarget: el, preventDefault() {}, stopPropagation() {} }));
  const strip = page.all('.ai-status').flatMap((x) => [...x.querySelectorAll('button')])[0] || page.all('button').find((b) => /백그라운드|npm run dev|서버 켜기/.test(b.textContent));
  await click(strip);
  await page.settle();
  return { ...page, click, line: () => page.all('.ai-tray-row-btn')[0] };
}

test('작업 목록의 명령 줄을 펼치면 명령과 결과가 나와요', async (t) => {
  const p = await tray(t, [row({ toolUseId: 'item-7' })], [{ id: 'm', type: 'me', text: '켜 줘' }, { id: 'e', type: 'ai', text: '켰어요', parts: [cmd('item-7', 'npm run dev', { output: '3000에서 듣는 중' })] }]);
  assert.equal(p.line().tagName, 'BUTTON');
  await p.click(p.line());
  const body = p.all('.ai-tray-steps')[0].textContent;
  assert.match(body, /npm run dev/);
  assert.match(body, /3000에서 듣는 중/);
  assert.doesNotMatch(p.text(), NO_STEPS);
});

test('보일 명령도 결과도 없는 줄은 펼치는 줄이 아니에요', async (t) => {
  const p = await tray(t, [row({ id: 'b1', kind: 'shell', title: '서버 켜기' })]);
  assert.equal(p.line().tagName, 'DIV');
  assert.equal(p.line().getAttribute('aria-expanded'), null);
  assert.doesNotMatch(p.text(), NO_STEPS);
});

test('답 뒤에 끝난 Codex 명령은 Claude 와 같은 끝남 줄로 보이고, 답이 아니라 남은 할 일 카드를 지우지 않아요', async (t) => {
  const note = { id: 'n', type: 'session', auto: true, autoTask: 'npm test', text: 'x', at: new Date().toISOString() };
  const p = await tray(t, [row()], [{ id: 'm', type: 'me', text: '돌려 줘' }, { id: 'e', type: 'ai', text: '돌리고 있어요' }, note]);
  assert.match(p.all('.ai-auto-note')[0].textContent, /‘npm test’ 끝남/);
  assert.equal(p.all('.ai-session-line').length, 0);
  const waits = { id: 'e', type: 'ai', at: new Date(5000).toISOString(), parts: [{ id: 'g', kind: 'tool', group: 'agent', task: { id: 'a', state: 'running' } }] };
  assert.ok(waitingParts([waits, note]));
});

test('할 일 카드의 줄을 펼친 칸은 그 줄 아래로 내려가요(줄의 밑너비가 옆 여백 -8px 둘보다 커야 다음 줄로 넘어감)', () => {
  const css = readFileSync(new URL('../src/components/turnProgress.css', import.meta.url), 'utf8');
  assert.match(css, /\.turn-agent \{[^}]*flex-wrap: wrap/);
  assert.ok(Number(css.match(/\.turn-agent-line \{ flex: 1 1 (\d+)/)[1]) > 16);
  assert.match(css, /\.turn-agent-body \{ flex-basis: 100%/);
});
