// 모델·승인 방식이 저장되기를 기다리는 동안 보낸 요청: 대화 끝에 바로 보이고, 정말 보낸 뒤에야 초안에서 지움(그사이 앱을 꺼도 남음)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHeldAsks } from '../src/lib/heldAsks.js';
import { createReturned, withoutSaid } from '../src/lib/returnedText.js';
import { createSendLine } from '../src/lib/sendLine.js';
import { afterSaved, noteSaving, saveWait } from '../src/lib/saveWait.js';
import { mergeAiLog, restoreUnsent, returnTexts } from '../src/lib/unsent.js';
import { readRecovered, recoveredQueueKey } from '../src/lib/outbox.js';
import { findRunnable, parseSlashInput } from '../electron/aiCommands.mjs';

const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
const cut = (a, b) => { const i = chat.indexOf(a); const j = chat.indexOf(b, i); assert.ok(i > 0 && j > i, a); return chat.slice(i, j); };
const tick = () => new Promise((r) => setTimeout(r, 5));

// 에이전트 대화 하나: AiChat 의 초안 읽고 쓰기와 send 를 그대로 떼어, 디스크(disk)·입력칸(input)·메인(posts)만 가짜로 둠
function desk({ chatFails = null, steer = null, chat: go = null, commands = null, last = null } = {}) {
  const disk = new Map(); const posts = []; const toasts = []; const shown = new Set();
  const localStorage = { getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, v), removeItem: (k) => disk.delete(k) };
  const draftFiles = new Map(); const draftQuotes = new Map();
  const drafts = new Function('localStorage', 'seeded', 'createHeldAsks', 'createReturned', 'draftFiles', 'draftQuotes', 'seedInputs', 'mergeAiLog', 'returnTexts', 'readRecovered', 'recoveredQueueKey', 'noteFiles',
    `${cut('const putFiles = ', 'const draftQuotes').replace('export ', '')}\n${cut('const seedText = ', '\n')}\n${cut('export function returnAiAsks', 'const scrollMemo').replace('export ', '')}\n${cut('const storeDraft = ', 'export const hasAiDraft')}\n${cut('const writeDraft = ', '\n};')}\n};\nreturn { heldAsks, returned, readDraft, writeDraft, returnAiAsks };`)(localStorage, new Map(), createHeldAsks, createReturned, draftFiles, draftQuotes, shown, mergeAiLog, returnTexts, readRecovered, recoveredQueueKey, () => {});
  const saves = saveWait(); const optionsSaved = { current: null }; const keyRef = { current: 'draft:A' }; const list = { current: {} };
  let input = ''; let files = []; const leftover = [];
  const setText = (next) => { input = typeof next === 'function' ? next(input) : next; drafts.writeDraft(keyRef.current, input); };
  const env = {
    ...drafts, optionsSaved, keyRef, list, draftFiles, draftQuotes, putFiles: (key, l) => { if (l.length) draftFiles.set(key, l); else draftFiles.delete(key); }, afterSaved, mergeAiLog, restoreUnsent, withoutSaid, leaveAgain: (scope, said) => { if (said) leftover.push([scope, said]); }, setText, toWire: (x) => x, canSend: true, shellRef: { current: false }, quotes: [], lost: false,
    attach: { get files() { return files; }, reset: () => { files = []; }, add: (f) => { files = [...files, ...f]; } }, setQuotes() {}, closeLists() {}, slashOff: {}, mentionOff: {}, histNav: {}, stick: {}, working: !!steer, steerMode: steer ? 'steer' : null, noteSteered() {}, scopeKey: 'A',
    enqueuePending: { current: null }, seedInputs: shown, isCommand: () => false, ai: 'kiro', parseSlashInput: () => null, tellUnsent: (e) => toasts.push(e.code || e.message),
    sendLine: createSendLine(), aiItems: null, itemsKey: { current: '' }, typedText: { current: '' }, retryRef: {}, retried: { current: null }, lastMeEntry: last, source: { resend: async () => [], discard() {} }, t: (k) => k, setShell() {}, setPanel() {}, onToast: (m) => toasts.push(m),
    api: { key: 'A', home: true, steer, shell: async (c) => { posts.push([`!${c}`]); }, chat: async (body, ids, opts) => { if (chatFails) throw chatFails; posts.push([body, ids, ...(commands && opts ? [opts] : [])]); await go?.(); } },
    // commands: "/" 목록을 읽는 약속. 아직 못 읽은 화면(aiItems null)이 명령인지 가리는 코드도 그대로 떼어 씀
    ...(commands ? { ai: 'claude', acp: false, aiItems: null, allItems: [], appItems: [], findAppCommand: () => null, findRunnable, parseSlashInput, loadItems: () => commands } : {}),
  };
  if (commands) delete env.isCommand; else env.commandAsked = async () => false;
  const names = Object.keys(env);
  const act = (what) => new Function('text', ...names, `${commands ? cut('const isCommand = (body)', '// ask: 기다리는 요청') : ''}\n${cut('async function chatWithSavedOptions', 'const canSend =')}\n${cut('async function runShellNow', '// 전송 버튼은')}\n${cut('async function reviewNow', '// 모델 줄에 값')}\n${cut("async function send(how = 'now')", '// 마지막 내 말을')}\n${cut('retryRef.current = lastMeEntry?.text', 'const retry = ')}\nreturn ${what};`)(input, ...names.map((k) => env[k]));
  const send = () => act('send()');
  return { ...drafts, leftover, disk, posts, toasts, shown, saves, optionsSaved, keyRef, list, draftFiles, env, send, retry: () => act('retryRef.current()'), shell: () => act('runShellNow()'), review: (req) => act(`reviewNow(${JSON.stringify(req)})`), type: setText, input: () => input, attach: (f) => { files = f; }, files: () => files, waiting: () => drafts.heldAsks.all().map((x) => x.text), shownAsks: () => drafts.heldAsks.all().filter((x) => !x.quiet).map((x) => x.text), save: () => noteSaving(optionsSaved, saves.begin()) };
}

test('저장이 느린 동안 보낸 글은 바로 보이고 입력칸은 비지만, 초안은 정말 보낸 뒤에야 지움', async () => {
  const d = desk(); d.type('정리해 줘'); d.attach([{ id: 'f1', name: 'a.png' }]); d.save();
  const sending = d.send(); await tick();
  assert.deepEqual([d.waiting(), d.input(), d.posts.length], [['정리해 줘'], '', 0]);
  assert.deepEqual(d.heldAsks.all()[0].staged.map((f) => f.id), ['f1']);
  assert.equal(d.disk.get('draft:A'), '정리해 줘', '이때 앱이 꺼져도 다시 켜면 입력칸에 있음');
  d.type('이어서 쓰는 글');
  assert.deepEqual([d.disk.get('draft:A'), d.readDraft('draft:A')], ['정리해 줘\n이어서 쓰는 글', '이어서 쓰는 글']);
  d.saves.end(true); await sending;
  assert.deepEqual([d.posts, d.waiting(), d.disk.get('draft:A'), d.input()], [[['정리해 줘', ['f1']]], [], '이어서 쓰는 글', '이어서 쓰는 글']);
});

test('"/명령"을 한 번에 붙여넣어 목록을 아직 읽지 못했으면, 글을 바로 보이고 읽은 뒤 명령인지 가려 보냄', async () => {
  const items = [{ kind: 'command', name: 'loop' }];
  for (const [text, list, want] of [['/loop 5m 알려 줘', items, [{ command: true, ai: 'claude' }]], ['/없는것 해 줘', items, []], ['/loop 5m 알려 줘', [], []]]) {
    let ready; const d = desk({ commands: new Promise((r) => { ready = r; }) });
    d.type(text); const sending = d.send(); await tick();
    assert.deepEqual([d.shownAsks(), d.input(), d.disk.get('draft:A'), d.posts.length], [[text], '', text, 0]);
    ready(list); await sending;
    assert.deepEqual([d.posts, d.waiting(), d.disk.size], [[[text, [], ...want]], [], 0]);
  }
  // 목록을 기다리지 않는 글(경로·보통 글)은 바로
  const d = desk({ commands: new Promise(() => {}) }); d.type('/etc/hosts 가 뭐야'); await d.send();
  assert.deepEqual(d.posts, [['/etc/hosts 가 뭐야', []]]);
});

test('목록을 읽는 사이 플랫폼을 바꾸거나 로그아웃하면 보내지 않음. 일하는 중이면 명령은 끼워 넣지 않고 보통 글만 끼워 넣음', async () => {
  for (const leave of [(d) => d.heldAsks.release('draft:A'), (d) => d.heldAsks.clear()]) {
    let ready; const d = desk({ commands: new Promise((r) => { ready = r; }) });
    d.type('/loop 5m 알려 줘'); const sending = d.send(); await tick(); leave(d); ready([]); await sending;
    assert.deepEqual([d.posts, d.toasts], [[], []]);
  }
  for (const [items, steered] of [[[{ kind: 'command', name: 'loop' }], 0], [[], 1]]) {
    const put = []; const d = desk({ commands: Promise.resolve(items), steer: async (x) => { put.push(x); return { ok: true }; } });
    d.type('/loop 5m 알려 줘'); await d.send();
    assert.deepEqual([put.length, d.posts.length, d.waiting()], [steered, 1 - steered, []]);
  }
});

const LOOP = [{ kind: 'command', name: 'loop' }];
const bodies = (d) => d.posts.map((p) => p[0]);

test('"/명령"을 가리는 동안 이어 보낸 글은 누른 차례대로 가고, 넘어갈 때까지 모두 화면에 보임', async () => {
  for (const next of ['그리고 결과를 표로 정리해 줘', '/loop 둘']) {
    let ready; const landed = []; const d = desk({ commands: new Promise((r) => { ready = r; }), chat: () => new Promise((r) => landed.push(r)) });
    d.type('/loop 5m 배포 확인'); const first = d.send(); await tick();
    d.type(next); const second = d.send(); await tick();
    assert.deepEqual([d.shownAsks(), d.input(), d.disk.get('draft:A'), d.posts.length], [['/loop 5m 배포 확인', next], '', `/loop 5m 배포 확인\n${next}`, 0]);
    ready(LOOP); await tick();
    assert.deepEqual([bodies(d), d.shownAsks()], [['/loop 5m 배포 확인'], ['/loop 5m 배포 확인', next]], '앞 글이 넘어간 뒤에 감');
    landed.shift()(); await tick();
    assert.deepEqual([bodies(d), d.shownAsks()], [['/loop 5m 배포 확인', next], [next]]);
    landed.shift()(); await Promise.all([first, second]);
    assert.deepEqual([d.waiting(), d.disk.size], [[], 0]);
  }
});

test('다시 받기·검토·셸 명령도 앞에 누른 글 뒤에 가고, 기다리는 동안 보임', async () => {
  let ready; const d = desk({ commands: new Promise((r) => { ready = r; }), last: { id: 'm1', text: '다시 해 줘' } });
  d.type('/loop 5m 배포 확인'); const all = [d.send()]; await tick();
  all.push(d.retry(), d.review({ body: '검토해 줘', target: { type: 'uncommittedChanges' } }));
  d.type('ls'); all.push(d.shell()); d.type('마지막 글'); all.push(d.send()); await tick();
  const order = ['/loop 5m 배포 확인', '다시 해 줘', '검토해 줘', '!ls', '마지막 글'];
  assert.deepEqual([d.shownAsks(), d.posts.length], [order, 0]);
  assert.equal(d.disk.get('draft:A'), '/loop 5m 배포 확인\n마지막 글', '이미 기록에 있거나 되돌릴 자리가 따로 있는 것은 초안에 넣지 않음');
  ready(LOOP); await Promise.all(all);
  assert.deepEqual([bodies(d), d.waiting(), d.toasts], [order, [], []]);
});

test('앞 글을 보내지 못해도 뒤 글은 가고, 일하는 중에 끼워 넣는 글도 차례를 지킴', async () => {
  let ready; let fail = true; const d = desk({ commands: new Promise((r) => { ready = r; }), chat: async () => { if (fail) { fail = false; throw Object.assign(new Error('x'), { code: 'cancelled' }); } } });
  d.type('/loop 하나'); const a = d.send(); d.type('둘'); const b = d.send(); ready(LOOP); await Promise.all([a, b]);
  assert.deepEqual([bodies(d), d.toasts, d.input()], [['/loop 하나', '둘'], ['cancelled'], '/loop 하나']);
  const log = []; let answer; const e = desk({ commands: Promise.resolve([]), steer: (x) => { log.push(x); return new Promise((r) => { answer = r; }); } });
  e.type('/없는것 하나'); const c = e.send(); e.type('둘'); const f = e.send(); await tick();
  assert.deepEqual([log, e.shownAsks()], [['/없는것 하나'], ['/없는것 하나', '둘']], '끼워 넣는 동안에도 보임');
  answer({ ok: true }); await tick(); answer({ ok: true }); await Promise.all([c, f]);
  assert.deepEqual([log, e.posts, e.waiting()], [['/없는것 하나', '둘'], [], []]);
});

test('목록을 읽거나 앞 글을 기다리는 사이 계정을 바꾸면, 보낸 글도 다시 받기도 새 계정으로 가지 않음', async () => {
  let ready; const d = desk({ commands: new Promise((r) => { ready = r; }), last: { id: 'm1', text: '/loop 5m 앞 계정의 글' } });
  const again = d.retry(); d.type('뒤에 쓴 글'); const sending = d.send(); await tick();
  assert.deepEqual(d.shownAsks(), ['/loop 5m 앞 계정의 글', '뒤에 쓴 글']);
  d.heldAsks.clear({ keep: true }); d.env.sendLine.clear(); ready(LOOP);
  d.type(''); d.keyRef.current = 'draft:B'; d.type('새 계정의 글'); await d.send();
  await Promise.all([again, sending]);
  assert.deepEqual([bodies(d), d.waiting()], [['새 계정의 글'], []]);
  let files; const e = desk({ last: { id: 'm2', text: '파일 봐 줘', files: [{ id: 'f' }] } }); e.env.source.resend = () => new Promise((r) => { files = r; });
  const resent = e.retry(); await tick(); e.heldAsks.clear({ keep: true }); files([{ id: 'n' }]); await resent;
  assert.deepEqual(e.posts, [], '파일을 다시 붙이는 사이도 같음');
});

// 목록 읽기(loadItems)를 그대로 떼어: replies 를 차례로 답함
function lists(replies) {
  const env = { scopeKey: 'A', ai: 'claude', acp: false, itemsKey: { current: '' }, itemsAsk: { current: null }, itemsLost: { current: 0 }, forceNext: { current: true }, ITEMS_RETRY_MS: 10e3, asked: [], shown: [], learnSlash() {} };
  env.setAiItems = (x) => env.shown.push(x);
  env.api = { commands: async (_ai, force) => { env.asked.push(force); const r = replies.shift(); if (r instanceof Error) throw r; return r; } };
  const names = Object.keys(env);
  return { env, load: new Function(...names, `${cut('function loadItems(', 'const slashWanted = ')}\nreturn loadItems;`)(...names.map((k) => env[k])) };
}

test('명령 목록을 읽지 못하면 빈 목록으로 굳히지 않고, 보낼 때는 바로·치는 동안에는 잠시 쉬고 다시 읽음', async () => {
  const { env, load } = lists([null, new Error('끊김'), LOOP]);
  assert.equal(await load({ typing: true }), null);
  assert.deepEqual([env.itemsKey.current, env.shown], ['', [[]]], '읽는 중 표시는 끝남');
  await load({ typing: true }); assert.equal(env.asked.length, 1, '글자를 칠 때마다 다시 띄우지 않음');
  assert.equal(await load(), null); assert.equal(env.asked.length, 2, '보낼 때는 바로');
  env.itemsLost.current -= 10e3;
  assert.deepEqual(await load({ typing: true }), LOOP);
  assert.deepEqual([await load(), env.asked, env.shown.at(-1)], [LOOP, [true, true, true], LOOP], '읽은 뒤에는 다시 묻지 않음. 새로 읽기 부탁도 읽을 때까지 남음');
  const empty = lists([[]]); await empty.load(); await empty.load(); assert.equal(empty.env.asked.length, 1, '정말 빈 목록은 읽은 것');
});

test('읽지 못한 목록(빈 목록)을 보고 있어도, 보낼 때 다시 읽어 명령인지 가림', async () => {
  const d = desk({ commands: Promise.resolve(LOOP) }); d.env.aiItems = [];
  d.type('/loop 5m 알려 줘'); await d.send();
  assert.deepEqual(d.posts, [['/loop 5m 알려 줘', [], { command: true, ai: 'claude' }]]);
});

test('계정을 바꾸는 동안(메인은 이미 새 계정)에는 기다림이 끝나도 넘기지 않음. 바꾸면 보내지 않고, 바꾸지 못했으면 이어서 보냄', async () => {
  for (const moved of [true, false]) {
    let ready; const d = desk({ commands: new Promise((r) => { ready = r; }), last: { id: 'm1', text: '다시 해 줘' } });
    d.type('/loop 5m 앞 계정의 글'); const all = [d.send()]; await tick();
    all.push(d.retry()); d.type('ls'); all.push(d.shell());
    d.env.sendLine.hold(); ready(LOOP); await tick();
    assert.deepEqual([d.posts, d.shownAsks()], [[], ['/loop 5m 앞 계정의 글', '다시 해 줘', '!ls']], '바꾸는 동안에도 보임');
    if (moved) { d.heldAsks.clear({ keep: true }); d.env.sendLine.clear(); } else d.env.sendLine.release();
    await Promise.all(all);
    assert.deepEqual([bodies(d), d.disk.get('draft:A')], moved ? [[], '/loop 5m 앞 계정의 글'] : [['/loop 5m 앞 계정의 글', '다시 해 줘', '!ls'], undefined]);
  }
  // 설정이 저장되기를 기다리던 글과 끼워 넣는 글도
  const put = []; const e = desk({ steer: async (x) => { put.push(x); return { ok: true }; } });
  e.type('이것도 봐 줘'); e.env.sendLine.hold(); const going = e.send(); await tick();
  assert.deepEqual(put, []); e.heldAsks.clear({ keep: true }); e.env.sendLine.clear(); await going;
  assert.deepEqual([put, e.posts, e.disk.get('draft:A')], [[], [], '이것도 봐 줘']);
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /sendLine\.hold\(\);[^\n]*\n\s+try \{\n\s+r = await window\.room\.switchAccount\(/, '메인에 맡기기 전에');
  assert.match(app, /if \(!moved\) \{ sendLine\.release\(\);/);
});

test('확인받지 않은 폴더라 목록을 읽지 못하면, 직접 쓴 "/이름"만 메인이 가리게 넘김. 넣어 준 글·다시 받기·채널은 보통 글', async () => {
  const text = '/loop 5m 알려 줘';
  const sent = async (setup) => { const d = desk({ commands: Promise.resolve(null), last: { id: 'm1', text } }); d.type(text); d.env.typedText.current = text; await (setup?.(d) || d.send()); return d.posts.map((p) => p[2]?.command); };
  assert.deepEqual(await sent(), ['check']);
  assert.deepEqual(await sent((d) => { d.env.typedText.current = ''; }), [undefined], '넘어온 글·제안');
  assert.deepEqual(await sent((d) => { d.env.api.home = false; }), [undefined], '채널');
  assert.deepEqual(await sent((d) => d.retry()), [undefined], '다시 받기');
  // 확인 창에서 그만뒀으면 글이 돌아오고, 다시 보내도 직접 쓴 글임
  const d = desk({ commands: Promise.resolve(null) }); d.env.api.chat = async () => { throw Object.assign(new Error('x'), { code: 'cancelled' }); };
  d.type(text); d.env.typedText.current = text; await d.send();
  assert.deepEqual([d.input(), d.env.typedText.current], [text, text]);
});

test('직접 쓴 글인지: 빈 칸에서부터 친 것만. 넣어 준 글은 고쳐도 아님', () => {
  const line = /typedText\.current = !text [^;]+;/.exec(chat)[0];
  const typedText = { current: '' }; let text = '';
  const key = (value) => { new Function('typedText', 'text', 'words', line)(typedText, text, value); text = value; return typedText.current === text; };
  assert.deepEqual([key('/'), key('/lo'), key('/loop')], [true, true, true]);
  text = '/loop 남이 준 글'; assert.equal(typedText.current === text, false);
  assert.deepEqual([key('/loop 남이 준 글!'), key('/loop 남이'), key(''), key('/loop')], [false, false, true, true]);
});

test('저장할 것이 없으면 예전처럼 바로 보내고, 기다리는 표시를 만들지 않음', async () => {
  const d = desk(); d.type('안녕'); const sending = d.send();
  assert.deepEqual(d.waiting(), []); await sending;
  assert.deepEqual([d.posts.length, d.disk.size], [1, 0]);
});

test('기다리는 동안 두 번 보내면 누른 순서대로 가고, 초안에도 그 순서로 남음', async () => {
  const d = desk(); d.save(); d.type('첫째'); const a = d.send(); d.type('둘째'); const b = d.send(); await tick();
  assert.deepEqual([d.waiting(), d.disk.get('draft:A')], [['첫째', '둘째'], '첫째\n둘째']);
  d.saves.end(true); await Promise.all([a, b]);
  assert.deepEqual([d.posts.map((p) => p[0]), d.disk.size], [['첫째', '둘째'], 0]);
});

test('저장이 안 되면 보내지 않고 글과 파일이 입력칸으로 돌아옴. 다른 대화로 옮겼거나 화면을 닫았으면 그 대화의 초안으로', async () => {
  const d = desk(); d.type('정리해 줘'); d.attach([{ id: 'f1' }]); d.save(); let sending = d.send(); d.type('새 글');
  d.saves.end(false); await sending;
  assert.deepEqual([d.posts.length, d.input(), d.disk.get('draft:A'), d.files().map((f) => f.id), d.waiting(), d.toasts], [0, '정리해 줘\n새 글', '정리해 줘\n새 글', ['f1'], [], ['cancelled']]);
  for (const leave of [(e) => { e.keyRef.current = 'draft:B'; }, (e) => { e.list.current = null; }]) {
    const e = desk(); const again = []; e.shown.add((key) => again.push(key));
    e.type('정리해 줘'); e.attach([{ id: 'f1' }]); e.save(); sending = e.send(); leave(e); e.saves.end(false); await sending;
    assert.deepEqual([e.disk.get('draft:A'), e.input(), e.draftFiles.get('draft:A').map((f) => f.id), again], ['정리해 줘', '', ['f1'], ['draft:A']]);
  }
});

test('새 작업의 플랫폼을 바꾸면 기다리던 요청은 거둬 입력칸 글이 되고, 저장이 끝나도 앞 플랫폼으로 가지 않음', async () => {
  for (const saved of [true, false]) {
    const d = desk(); d.type('정리해 줘'); d.attach([{ id: 'f1' }]); d.save(); const one = d.send(); d.type('둘째'); const two = d.send(); await tick(); d.type('쓰던 글');
    const back = d.heldAsks.release('draft:A');
    assert.deepEqual([back.map((x) => x.text), back[0].staged.map((f) => f.id), d.waiting()], [['정리해 줘', '둘째'], ['f1'], []]);
    assert.deepEqual([d.readDraft('draft:A'), d.disk.get('draft:A')], ['정리해 줘\n둘째\n쓰던 글', '정리해 줘\n둘째\n쓰던 글'], '누른 순서대로, 쓰던 글은 그 뒤에');
    assert.deepEqual(d.heldAsks.release('draft:A'), []);
    d.saves.end(saved); await Promise.all([one, two]);
    assert.deepEqual([d.posts, d.toasts, d.disk.get('draft:A')], [[], [], '정리해 줘\n둘째\n쓰던 글'], '말없이 한 번 더 붙지도 않음');
  }
});

test('이미 넘긴 요청은 플랫폼을 바꿔도 거두지 않음(같은 글이 두 곳에 있지 않게)', async () => {
  let done; const d = desk({ chat: () => new Promise((r) => { done = r; }) });
  d.type('정리해 줘'); d.save(); const sending = d.send(); await tick(); d.saves.end(true); await tick(); d.type('쓰던 글');
  assert.deepEqual([d.heldAsks.release('draft:A'), d.readDraft('draft:A')], [[], '쓰던 글']);
  done(); await sending;
  assert.equal(d.disk.get('draft:A'), '쓰던 글');
});

test('기다리는 사이 로그아웃하면 되살리지 않음', async () => {
  const e = desk(); e.type('비밀 글'); e.save(); const sending = e.send(); await tick();
  e.heldAsks.clear(); e.disk.clear(); e.saves.end(false); await sending;
  assert.deepEqual([e.disk.size, e.toasts], [0, []]);
});

test('저장을 기다리는 사이 계정을 바꾸면 저장이 잘 끝나도 보내지 않고, 글은 앞 계정의 초안에 남음. 다시 받기·앱 명령도 같음', async () => {
  const d = desk(); d.type('회사 문서 요약해 줘'); d.save(); const sending = d.send(); await tick();
  d.heldAsks.clear(); d.saves.end(true); await sending;
  assert.deepEqual([d.posts, [...d.disk], d.toasts], [[], [['draft:A', '회사 문서 요약해 줘']], []]);
  const again = d.heldAsks.watch(); assert.equal(again(), true, '바꾼 뒤 새 계정에서 보내는 것은 그대로 감'); d.heldAsks.clear(); assert.equal(again(), false);
  assert.match(chat, /const still = heldAsks\.watch\(ask\);\n\s+await afterSaved\(optionsSaved\);\n\s+await sendLine\.open\(\);\n\s+if \(!still\(\)\) throw[^\n]+\n\s+heldAsks\.go\(ask\);\n\s+return api\.chat/);
});

test('끼워 넣기의 답을 기다리는 동안 계정을 바꾸면 보내지 않고 글은 앞 계정의 초안에 남음. 로그아웃해 지운 초안은 되살리지 않음', async () => {
  for (const [kept, how] of [[true, '바꿈'], [false, '로그아웃'], [false, '로그아웃하며 요청이 끊김']]) {
    let answer; const d = desk({ steer: () => new Promise((ok, no) => { answer = how.endsWith('끊김') ? () => no(Object.assign(new Error('x'), { code: 'cancelled' })) : ok; }) });
    d.type('이것도 봐 줘'); const sending = d.send(); await tick();
    assert.deepEqual([d.disk.get('draft:A'), d.input(), d.shownAsks()], ['이것도 봐 줘', '', []], '초안에는 있고 대화에는 기다리는 줄을 만들지 않음');
    if (!kept) d.disk.clear(); d.heldAsks.clear(); answer({ ok: false }); await sending;
    assert.deepEqual([d.posts, d.disk.get('draft:A')], [[], kept ? '이것도 봐 줘' : undefined], how);
  }
});

test('끼워 넣기: 받으면 초안에서 지우고, 받지 못하면 이어 쓴 글을 남긴 채 줄을 세움', async () => {
  for (const ok of [true, false]) {
    let answer; const d = desk({ steer: () => new Promise((r) => { answer = r; }) });
    d.type('이것도 봐 줘'); if (!ok) d.save(); const sending = d.send(); await tick(); d.type('이어 쓴 글');
    answer({ ok }); await tick();
    assert.equal(d.disk.get('draft:A'), ok ? '이어 쓴 글' : '이것도 봐 줘\n이어 쓴 글'); assert.deepEqual(d.shownAsks(), ok ? [] : ['이것도 봐 줘']);
    d.saves.end(true); await sending;
    assert.deepEqual([d.posts.length, d.disk.get('draft:A')], [ok ? 0 : 1, '이어 쓴 글']);
  }
});

test('대화가 비어 있어도 기다리는 요청이 있으면 빈 화면 안내 대신 그 글을 보이고, 새 작업 탭도 닫지 않음', () => {
  assert.match(chat, /const blank = [^\n]*&& !waitingAsks\.length;/);
  assert.match(chat, /export const hasAiDraft = key => [^\n]*heldAsks\.has\(key\)/);
  assert.match(chat, /waitingAsks\.map\(\(x\) => <div key=\{x\.id\} className="ai-entry-box" data-kind="me"><AiEntry e=\{x\} sending /);
});

test('보내지 못한 글이 돌아올 때 그 사이 쓰기 시작한 셸 명령과 섞이지 않고 "보내지 못한 글"에 남음', async () => {
  const d = desk(); d.type('정리해 줘'); d.save(); const sending = d.send(); await tick();
  d.type('!rm -rf build'); d.keyRef.current = 'draft:B';
  d.disk.set('draft:A', '!rm -rf build'); d.saves.end(false); await sending;
  assert.equal(d.readDraft('draft:A').includes('정리해 줘'), false);
  assert.deepEqual(readRecovered(d.disk.get(recoveredQueueKey('draft:A'))).map((x) => x.text), ['정리해 줘']);
});

// 다른 기기가 먼저 답해 돌려놓은 답(returnedText.js)을 고치지 않고 보냄. 끼워 넣기의 답을 기다릴 때도 같아요
test('돌려놓은 답을 보내고 기다리는 동안과 보내지 못한 뒤에도 초안에는 적던 글만 남음(정함 197)', async () => {
  const said = '!Qwer12zz'; const all = `${said}\n\n적던 글`;
  const start = (o) => { const d = desk(o); d.type('적던 글'); d.returned.add('draft:A', said); d.type(all); return d; };
  const clean = (d) => assert.ok(![...d.disk.values()].some((x) => x.includes('Qwer')), JSON.stringify([...d.disk]));
  for (const ok of [true, false]) {
    const d = start(); d.save(); const sending = d.send(); await tick();
    assert.deepEqual([d.waiting(), d.input(), d.disk.get('draft:A')], [[all], '', '적던 글']);
    d.saves.end(ok); await sending; clean(d);
    assert.deepEqual([d.posts.map((x) => x[0]), d.input(), d.disk.get('draft:A')], ok ? [[all], '', undefined] : [[], all, '적던 글']);
    assert.equal(d.returned.has('draft:A'), !ok, '보내지 못하면 돌려놓은 답이라는 표시도 되살아남');
  }
  // 이어 쓴 글, 다른 대화로 옮김, 끼워 넣기, 플랫폼을 바꿔 거둠
  const more = start(); more.save(); let sending = more.send(); await tick(); more.type('이어 쓴 글'); more.saves.end(false); await sending; clean(more);
  assert.deepEqual([more.input(), more.disk.get('draft:A')], [`${all}\n이어 쓴 글`, '적던 글\n이어 쓴 글']);
  const away = start(); away.save(); sending = away.send(); await tick(); away.keyRef.current = 'draft:B'; away.saves.end(false); await sending; clean(away);
  assert.deepEqual([away.disk.get('draft:A'), away.leftover], ['적던 글', [['A', said]]], '돌려놓은 답은 메모리로');
  let answer; const steer = start({ steer: () => new Promise((r) => { answer = r; }) }); sending = steer.send(); await tick();
  assert.equal(steer.disk.get('draft:A'), '적던 글'); answer({ ok: true }); await sending; assert.equal(steer.disk.size, 0);
  const back = start(); back.save(); sending = back.send(); await tick();
  const rows = back.heldAsks.release('draft:A'); back.saves.end(true); await sending; clean(back);
  assert.deepEqual([rows[0].said, rows[0].text, back.disk.get('draft:A'), back.posts], [[said], all, '적던 글', []]);
});
