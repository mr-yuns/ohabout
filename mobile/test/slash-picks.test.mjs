// 폰 에이전트 입력칸의 "/" 목록(ui/SlashPicks.jsx·slashList.js): 작업·새 작업·서비스 봇에서 "/"를 쳐 고르고 보내기까지
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, phone, quietRoom } from './support/screen.mjs';
import { join, line, mac } from './support/twoMacs.mjs';
import { phoneItems, slashPick, slashRows } from '../src/ui/slashList.js';
import { agentSlashAt } from '@app/lib/agentSlash.js';
import { plainMarks } from '@app/lib/slashMark.js';

const { SoloChat } = await load('ui/HomeAi.jsx');
const { default: HomeAi, newTaskAsk } = await load('ui/HomeAi.jsx');
const { RemoteAi } = await load('bridge/remote.js');
const KEY = 'solo:claude:k1';
const app = (name, x) => ({ group: 'command', kind: 'app', name, desc: `${name} 설명`, hint: '', aliases: [], ...x });
const ITEMS = [
  app('clear', { act: 'new', aliases: ['new'] }), app('model', { act: 'model' }), app('permissions', { act: 'mode' }), app('memory', { act: 'memory' }), app('export', { act: 'export' }), app('plan', { act: 'plan' }),
  app('compact', { op: 'compact' }), app('review', { op: 'review', hint: '[초점]' }), app('goal', { op: 'goal', act: 'goal' }),
  { group: 'skill', kind: 'skill', name: 'mybook:개인-위키', desc: '위키', hint: '', aliases: [] },
  { group: 'mcp', kind: 'server', name: 'figma', desc: '연결됨', hint: '', aliases: [] },
];

test('폰에 화면이 없는 앱 명령은 빼고, 플랫폼의 스킬·MCP 는 그대로', () => {
  const can = { acts: { model() {} }, ops: ['compact'] };
  assert.deepEqual(phoneItems(ITEMS, can).map((i) => i.name), ['model', 'compact', 'mybook:개인-위키', 'figma']);
  assert.deepEqual(slashRows(ITEMS, agentSlashAt('이걸로 /', 5), can).map((i) => i.name), ['mybook:개인-위키', 'figma', 'model']);
  assert.deepEqual(slashRows(null, agentSlashAt('/', 1), can), []);
});

test('고르면 치던 자리만 바뀜: 스킬은 "/이름 ", MCP 는 쓰라는 말, 앱 명령은 글자만 지움. 어디에도 "$"가 없음', () => {
  const at = agentSlashAt('먼저 /my 다음', 6), by = (n) => ITEMS.find((i) => i.name === n);
  assert.deepEqual(slashPick('먼저 /my 다음', at, by('mybook:개인-위키')), { text: '먼저 /mybook:개인-위키 다음', caret: 17 });
  assert.match(slashPick('먼저 /my 다음', at, by('figma')).text, /^먼저 \/figma .* 다음$/);
  assert.deepEqual(slashPick('먼저 /my 다음', at, by('model')), { text: '먼저 다음', caret: 3, act: 'model' });
  const lead = agentSlashAt('/co', 3);
  assert.deepEqual(slashPick('/co', lead, by('compact'), { sends: true }), { text: '', caret: 0, send: '/compact' });
  assert.deepEqual(slashPick('/co', lead, by('compact')), { text: '/compact ', caret: 9 });
  assert.deepEqual(slashPick('/re', agentSlashAt('/re', 3), by('review'), { sends: true }), { text: '/review ', caret: 8 });
});

/** commands: Mac 의 답(함수면 늦게) · old: 이 요청을 모르는 Mac */
async function world(t, Screen, props, { commands = ITEMS, old = false, files = [], oldFiles = false } = {}) {
  const s = await phone(t);
  const make = s.doc.createElement.bind(s.doc);
  s.doc.createElement = (tag, ...x) => {
    const el = Object.assign(make(tag, ...x), tag === 'canvas' ? { getContext: () => ({ measureText: (v) => ({ width: v.length * 8 }) }) } : {});
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') });
    return el;
  };
  const a = mac('a', { device: 'MacBook', key: KEY, log: [line('a0', '첫 요청', 'me')] }); a.info = { defaultFolder: '/w', folders: [], ais: [{ id: 'claude', name: 'Claude', connected: true, ok: true, available: true, login: 'ok', choices: [{ id: 'opus', name: 'Opus', efforts: [] }] }] }; const p = join(RemoteAi, [a]);
  const asks = [], finds = [], request = p.remote.request.bind(p.remote);
  p.remote.request = (op, args, ...x) => {
    if (op === 'ai.mentions') {
      finds.push(args);
      return oldFiles ? Promise.reject(Object.assign(new Error('옛 Mac'), { code: 'bad_op' })) : Promise.resolve({ items: files.filter((f) => f.path.includes(args.query)) });
    }
    if (op !== 'ai.commands') return request(op, args, ...x);
    asks.push(args);
    if (old) return Promise.reject(Object.assign(new Error('옛 Mac'), { code: 'bad_op' }));
    return Promise.resolve(typeof commands === 'function' ? commands() : commands).then((items) => ({ items }));
  };
  const room = quietRoom({ remote: p.remote, epoch: 1, user: { id: 7 }, rooms: [], aiDrafts: null });
  const settle = async () => { for (let i = 0; i < 6; i += 1) await s.settle(); };
  await s.open(Screen, { room, me: { id: 7 }, toast() {}, onBack() {}, ...props }); await settle();
  const box = () => s.all('textarea').at(-1);
  const type = async (value, caret = value.length) => { const el = box(); el.value = value; el.selectionStart = el.selectionEnd = caret; await s.run(() => s.propsOf(el).onChange({ target: el, currentTarget: el, nativeEvent: {} })); await settle(); };
  const rows = () => s.all('.pick-name').map((x) => x.textContent);
  const pick = async (name) => { const b = s.all('[role="option"]').find((x) => x.textContent.startsWith(name)); assert.ok(b, name); await s.run(() => s.propsOf(b).onClick({ preventDefault() {} })); await settle(); };
  return { s, a, p, asks, finds, settle, box, type, rows, pick, value: () => plainMarks(s.propsOf(box()).value) };
}
const chat = { sKey: KEY, ai: 'claude', name: '장바구니', cwd: '/w', mac: 'a'.repeat(24) };

test('작업: 첫 "/"에서 한 번만 묻고, 글 가운데에서 골라 이어 쓰고 보내면 "/이름" 그대로 감', async (t) => {
  const v = await world(t, SoloChat, chat);
  await v.type('안녕'); assert.deepEqual(v.asks, []);
  await v.type('이거 /'); assert.deepEqual(v.asks, [{ key: KEY }]);
  assert.deepEqual(v.rows(), ['/mybook:개인-위키', 'figma', '/model', '/permissions', '/plan']);
  await v.type('이거 /my'); assert.deepEqual(v.rows(), ['/mybook:개인-위키']);
  await v.pick('/mybook'); assert.equal(v.value(), '이거 /mybook:개인-위키 '); assert.deepEqual(v.rows(), []);
  await v.type('이거 /없는것'); assert.deepEqual(v.rows(), []);
  await v.type('/usr/bin'); assert.deepEqual(v.rows(), []);
  await v.type('$ja'); assert.deepEqual(v.rows(), []);
  await v.type('/review 이 줄'); await v.s.run(() => { void v.s.propsOf(v.s.all('.composer-send').at(-1)).onClick({ preventDefault() {} }); }); await v.settle();
  assert.equal(v.a.log.at(-1).text, '/review 이 줄');
  assert.equal(v.asks.length, 1);
});

test('작업: 앱 명령은 그 자리에서 바로(모델 시트·압축·새 작업), 쓰던 글은 그대로', async (t) => {
  let tasks = 0; const v = await world(t, SoloChat, { ...chat, onTasks: () => { tasks += 1; } });
  await v.type('쓰던 글 /mo'); await v.pick('/model');
  assert.equal(v.value(), '쓰던 글 '); assert.match(v.s.doc.body.textContent, /Opus/);
  await v.type('/pl'); await v.pick('/plan'); assert.equal(v.a.mode, 'plan');
  await v.type('/com 남길 말', 4); await v.pick('/compact');
  assert.equal(v.a.log.at(-1).text, '/compact'); assert.equal(v.value(), '남길 말');
  await v.type('/new'); await v.pick('/clear');
  assert.equal(tasks, 1); assert.equal(newTaskAsk.pending, true); assert.deepEqual(newTaskAsk.from, { ai: 'claude', folder: '/w' });
  Object.assign(newTaskAsk, { pending: false, from: null });
});

test('Esc 로 닫으면 그 낱말에서는 다시 뜨지 않고, 새 낱말에서는 뜸. 칸을 벗어나면 닫힘', async (t) => {
  const v = await world(t, SoloChat, chat);
  await v.type('/m'); assert.ok(v.rows().length);
  let stopped = 0; await v.s.run(() => v.s.propsOf(v.box()).onKeyDown({ key: 'Escape', nativeEvent: {}, preventDefault() {}, stopPropagation() { stopped += 1; } })); await v.settle();
  assert.equal(stopped, 1); assert.deepEqual(v.rows(), []);
  await v.type('/mo'); assert.deepEqual(v.rows(), []);
  await v.type('/mo /'); assert.ok(v.rows().length);
  await v.s.on(v.box(), 'onBlurCapture'); await v.settle(); assert.deepEqual(v.rows(), []);
});

test('옛 Mac 이면 조용히 목록 없이(한 번만 묻고), 못 읽었으면(null) 목록 없이, 늦게 오면 그사이 친 글로', async (t) => {
  await t.test('옛 Mac', async (t2) => { const v = await world(t2, SoloChat, chat, { old: true }); await v.type('/'); await v.type('글 /'); assert.deepEqual([v.rows(), v.asks.length, v.s.all('.slash-picks').length], [[], 1, 0]); });
  await t.test('null', async (t2) => { const v = await world(t2, SoloChat, chat, { commands: null }); await v.type('/'); assert.equal(v.s.all('.slash-picks').length, 0); });
  await t.test('늦음', async (t2) => {
    let give; const v = await world(t2, SoloChat, chat, { commands: () => new Promise((r) => { give = r; }) });
    await v.type('/'); await v.type('/mod'); assert.equal(v.value(), '/mod'); assert.deepEqual(v.rows(), []);
    await v.s.run(() => give(ITEMS)); await v.settle(); assert.deepEqual([v.rows(), v.asks.length], [['/model'], 1]);
  });
  await t.test('Mac 꺼짐', async (t2) => { const v = await world(t2, SoloChat, chat); await v.s.run(() => v.p.power(v.a, false)); await v.type('/'); assert.deepEqual([v.rows(), v.asks], [[], []]); });
});

test('새 작업: 고른 에이전트·폴더로 묻고, 압축처럼 시작한 뒤에만 되는 것은 없음', async (t) => {
  const v = await world(t, HomeAi, { active: true, onOpen() {} });
  Object.assign(newTaskAsk, { pending: true, at: Date.now() }); await v.s.run(() => v.p.status()); await v.settle();
  assert.match(v.box()?.getAttribute('class') || v.box()?.className, /task-compose/);
  await v.type('/'); assert.deepEqual(v.asks, [{ ai: 'claude', folder: '' }]);
  assert.ok(v.rows().includes('/review') && v.rows().includes('/mybook:개인-위키')); assert.ok(!v.rows().includes('/compact') && !v.rows().includes('/clear'));
  await v.pick('/review'); assert.equal(v.value(), '/review ');
});

const FILES = [{ path: 'src/cart.js', dir: false }, { path: 'src/cart 안내.md', dir: false }, { path: 'src', dir: true }];
const typing = () => new Promise((r) => { setTimeout(r, 160); });

test('@: 그 작업 폴더의 파일을 찾아 고르면 @경로가 들어가고, 그대로 보내짐', async (t) => {
  const v = await world(t, SoloChat, chat, { files: FILES });
  await v.type('메일 a@b'); await typing(); assert.deepEqual(v.finds, [], '낱말 가운데의 @ 는 묻지 않음');
  await v.type('이거 @'); await typing(); await v.settle();
  assert.deepEqual(v.finds, [{ key: KEY, query: '' }]);
  assert.deepEqual(v.rows(), ['cart.js', 'cart 안내.md', 'src/']);
  await v.type('이거 @c'); await v.type('이거 @cart'); assert.deepEqual(v.rows(), ['cart.js', 'cart 안내.md'], '새 답이 오기 전에는 받아 둔 것 가운데 맞는 것만');
  await typing(); await v.settle();
  assert.deepEqual(v.finds.map((x) => x.query), ['', 'cart'], '이어 치는 동안에는 묻지 않음');
  await v.pick('cart.js'); assert.equal(v.value(), '이거 @src/cart.js '); assert.deepEqual(v.rows(), []);
  await v.type('@안내'); await typing(); await v.settle(); await v.pick('cart 안내'); assert.equal(v.value(), '@"src/cart 안내.md" ');
});

test('@: Esc 로 닫으면 그 자리에서는 다시 뜨지 않고, 옛 Mac 이면 한 번만 묻고 목록 없이', async (t) => {
  await t.test('Esc', async (t2) => {
    const v = await world(t2, SoloChat, chat, { files: FILES });
    await v.type('@'); await typing(); await v.settle(); assert.equal(v.rows().length, 3);
    await v.s.run(() => v.s.propsOf(v.box()).onKeyDown({ key: 'Escape', nativeEvent: {}, preventDefault() {}, stopPropagation() {} })); await v.settle();
    assert.deepEqual(v.rows(), []); await v.type('@ca'); await typing(); await v.settle(); assert.deepEqual(v.rows(), []);
    await v.type('@ca @'); await typing(); await v.settle(); assert.equal(v.rows().length, 3);
  });
  await t.test('옛 Mac', async (t2) => {
    const v = await world(t2, SoloChat, chat, { oldFiles: true });
    await v.type('@'); await typing(); await v.settle(); await v.type('@c'); await typing(); await v.settle();
    assert.deepEqual([v.rows(), v.finds.length], [[], 1]);
  });
});
