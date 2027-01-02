// 에이전트 대화(AiChat)를 실제로 그려 놓고 차례가 돌고 끝나는 것, 다른 기기의 답, [다시 하기], 이 Mac 의 그림을 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { useContext } from 'react';
import { loadMac, mac } from './support/macScreen.mjs';
import { ANSWER, cardEndings, cardLive } from './support/cardEndings.mjs';

const mods = await loadMac({
  AiChat: 'src/components/AiChat.jsx#AiChat', setAiView: 'src/lib/aiView.js#setAiView', returnAiAsks: 'src/components/AiChat.jsx#returnAiAsks', carryAiDraft: 'src/components/AiChat.jsx#carryAiDraft', keepDraft: 'src/lib/promptDraft.js#keepDraft', endPrompt: 'src/lib/promptDraft.js#endPrompt', forgetAllPromptDrafts: 'src/lib/promptDraft.js#forgetAllPromptDrafts',
  AgentFiles: 'src/components/AgentFiles.jsx#AgentFiles', FileOpener: 'src/components/AiParts.jsx#FileOpener', Markdown: 'src/lib/markdown.jsx#Markdown',
});
if (!globalThis.localStorage) { // Node 22 에는 없음(쓰던 글과 붙인 파일을 적는 곳)
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); }, key: (i) => [...kept.keys()][i] ?? null, get length() { return kept.size; } };
}
globalThis.window ||= { addEventListener() {}, removeEventListener() {} }; // 시험이 끝난 뒤에 도는 시계(포커스를 잃은 뒤 목록 닫기 등)가 창을 찾음
const h = React.createElement;
const SCOPE = 'solo:claude:live';
const IDLE = { on: false, parts: [], queue: [] };
const turn = (n) => ({ on: true, streamId: `s${n}`, startedAt: 1, parts: [{ id: 'p', kind: 'text', text: '답 쓰는 중' }], queue: [] });
const later = () => { const p = {}; p.promise = new Promise((ok) => { p.done = ok; }); return p; };

/** 작은 문서에 없는 것: 글 너비 재기(canvas)와 --이름 스타일 */
async function screen(t, ready = () => {}) {
  const page = await mac(t, mods);
  ready(page.doc);
  const make = page.doc.createElement;
  page.doc.createElement = (tag) => {
    const el = make(tag);
    el.style.setProperty = (k, v) => { el.style[k] = v; };
    if (tag === 'canvas') el.getContext = () => ({ measureText: (text) => ({ width: text.length * 7 }) });
    return el;
  };
  return page;
}

/** 대화 하나를 열어요. show(바꿀 속성)로 다시 그려요. chats: 보낸 말들 */
async function open(t, { files = {}, ...props } = {}, ready) {
  const page = await screen(t, ready);
  const chats = [];
  const toasts = [];
  const own = { key: SCOPE, folder: '/w', home: false, scope: { kind: 'solo', key: SCOPE }, chat: async (...a) => { chats.push(a); return true; }, files: { key: `solo:${SCOPE}`, discard: async () => {}, ...files } };
  const api = new Proxy(own, { get: (o, k) => (k in o ? o[k] : async () => null) });
  let now = { api, scopeKey: SCOPE, ai: 'claude', ready: true, working: false, activity: null, entries: [], live: IDLE, approvals: [], draftKey: `k${Math.random()}`, folder: '/w', loaded: true, onToast: (text) => toasts.push(text), ...props };
  const show = (more) => { now = { ...now, ...more }; return page.open(mods.AiChat, now); };
  await show({});
  const input = () => page.all('textarea.composer-input')[0];
  const active = () => page.doc.activeElement;
  return { ...page, own, show, chats, toasts, input, active, frames: (ms = 60) => page.run(() => new Promise((r) => { setTimeout(r, ms); })), enter: (more) => page.on(input(), 'onKeyDown', { key: 'Enter', ...more }) };
}

test('화면 읽기 알림: 실패한 차례는 실패로 알리고, 줄 없이 끝난 다음 차례가 앞의 실패를 되풀이하지 않음', async (t) => {
  const p = await open(t);
  const me = { id: 'm1', type: 'me', text: '하나' };
  const failed = { id: 'e1', type: 'error', userEntryId: 'm1', text: '연결이 끊겼어요.' };
  const note = () => p.all('[role="status"]').map((x) => x.textContent).find((x) => /^(답을|작업을)/.test(x));
  await p.show({ entries: [me], working: true, live: turn(1) });
  await p.show({ entries: [me, failed], working: false, live: IDLE });
  await p.frames();
  const bad = note();
  await p.show({ working: true, live: turn(2) });
  await p.show({ working: false, live: IDLE });
  await p.frames();
  assert.deepEqual([bad, note()], ['작업을 끝내지 못했어요.', '답을 다 썼어요.']);
});

const QUESTION = { id: 301, roomId: SCOPE, ai: 'claude', kind: 'choice', choice: true, questions: [{ id: 'q', header: 'DB', question: '어느 DB 로 할까요?', multi: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] };
/** 질문에 답을 쓰는 중에 다른 기기가 먼저 답함(App.jsx onApprovalCancel 과 같은 차례: 글을 넘기고, 카드는 조금 뒤에 사라짐) */
async function answered(p, before = () => {}, { ask = QUESTION, said = 'Postgres 16' } = {}) {
  await p.show({ approvals: [ask] });
  const own = p.all('.ai-dock input')[0] || p.all('.ai-dock textarea')[0];
  own.focus();
  mods.keepDraft(301, 'typed', { q: said });
  before();
  await p.run(() => mods.endPrompt(301, SCOPE, ask.questions));
  await p.show({ approvals: [] });
  await p.frames();
}

test('답을 쓰던 중에 다른 기기가 먼저 답하면: 쓰던 글과 초점이 입력칸 끝으로 오고, 누르던 ↵·⌘↵ 는 잠깐 받지 않음(F1)', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  const p = await open(t);
  await answered(p, () => { p.input().setSelectionRange = (...a) => { p.input().at = a; }; });
  assert.equal(p.input().value, 'Postgres 16');
  assert.ok(p.active() === p.input(), '이어 친 글자가 사라지지 않게');
  assert.deepEqual(p.input().at, [11, 11], '글 끝');
  let stopped = 0;
  for (const more of [{}, { metaKey: true }]) await p.enter({ ...more, preventDefault() { stopped += 1; } });
  assert.deepEqual([stopped, p.chats.length], [2, 0], '줄 바꿈도 보내기도 아님');
  await p.enter({ shiftKey: true, preventDefault() { stopped += 1; } });
  assert.equal(stopped, 2, '⇧↵ 줄 바꿈은 그대로');
  await p.frames(1000);
  await p.enter();
  assert.equal(p.chats.length, 1);
  assert.equal(p.chats[0][0], 'Postgres 16');
});

test('돌려놓는 답은 적던 글의 앞에. 이어 치는 글자는 그 답 끝에, 입력칸에 적는 중이었으면 적던 자리에(정함 187)', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  const p = await open(t);
  await p.type(p.input(), '먼저 적던 글');
  p.input().setSelectionRange = (...a) => { p.input().at = a; };
  await answered(p);
  assert.equal(p.input().value, 'Postgres 16\n\n먼저 적던 글');
  assert.deepEqual([p.active() === p.input(), p.input().at], [true, [11, 11]]);
  await p.type(p.input(), '적던 글');
  await answered(p, () => { p.input().focus(); Object.assign(p.input(), { selectionStart: 2, selectionEnd: 4 }); });
  assert.equal(p.input().value, 'Postgres 16\n\n적던 글');
  assert.deepEqual([p.active() === p.input(), p.input().at], [true, [15, 17]]);
});

/** 이 Mac 에 적힌 것 모두(쓰던 글·보내지 못한 글) */
const kept = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.getItem(localStorage.key(i))).join('\n');

test('비밀번호를 묻는 질문에 쓰던 답은 다른 기기가 먼저 답해도 입력칸과 이 Mac 의 저장소에 오지 않음(정함 173)', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  const p = await open(t);
  await answered(p, undefined, { ask: { ...QUESTION, questions: [{ ...QUESTION.questions[0], question: 'DB 비밀번호를 알려 주세요' }] }, said: 'hunter2' });
  await p.frames(700);
  assert.equal(p.input().value, '');
  assert.doesNotMatch(kept(), /hunter2/);
  await answered(p);
  await p.frames(700);
  assert.equal(p.input().value, 'Postgres 16', '보통 질문은 그대로 옮김');
  assert.doesNotMatch(kept(), /Postgres 16/, '사람이 고치기 전에는 이 Mac 에 적지 않음(정함 197)');
  await answered(p);
  assert.equal(p.input().value, 'Postgres 16\n\nPostgres 16', '같은 답을 또 써도 잃지 않음');
});

// 낱말로는 비밀인지 알 수 없는 질문도 있어, 돌려놓은 글은 묻는 말과 관계없이 디스크에 적지 않아요
const ONE = (question, header = '') => ({ ...QUESTION, questions: [{ ...QUESTION.questions[0], question, header }] });
const TWO = { ...QUESTION, questions: [{ ...QUESTION.questions[0], id: 'p', header: 'DB 비밀번호', question: 'DB 비밀번호를 어떻게 정할까요?', options: [{ label: '자동으로 만들기' }, { label: '직접 적기' }] }, { ...QUESTION.questions[0], header: '값', question: '직접 적으면 여기에 적어 주세요' }] };
for (const [name, ask, said] of [['두 칸 질문의 둘째 칸', TWO, 'bluewhale77'], ['.env', ONE('.env 내용을 붙여넣어 주세요'), 'bluewhale77'], ['세션 값', ONE('세션 값을 알려 주세요'), 's3ss10nabc'], ['PAT', ONE('GitHub PAT 을 알려 주세요'), 'ghp_abc12'], ['DB 주소', ONE('DB 주소를 알려 주세요'), 'postgres://app:tig'], ['낱말로 알 수 없는 질문', ONE('어떤 것을 쓸까요?'), 'bluewhale78']]) {
  test(`돌려놓은 쓰다 만 답은 이 Mac 에 적지 않음(정함 197): ${name}`, async (t) => {
    t.after(mods.forgetAllPromptDrafts);
    const p = await open(t);
    await p.type(p.input(), '적던 글');
    await answered(p, undefined, { ask, said });
    await p.frames(700);
    assert.ok(!kept().includes(said), kept());
    assert.equal(p.input().value, name === '낱말로 알 수 없는 질문' ? `${said}\n\n적던 글` : '적던 글', '비밀을 묻는 칸이 하나라도 있으면 모두 버림');
  });
}

test('돌려놓은 답은 다른 작업에 다녀와도 그대로 보이고, 사람이 그 칸을 고칠 때부터 이 Mac 에 적힘(정함 197)', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  const p = await open(t, { draftKey: 'back-a' });
  const disk = (key = 'back-a') => localStorage.getItem(key);
  await p.type(p.input(), '적던 글');
  await answered(p);
  assert.deepEqual([p.input().value, disk()], ['Postgres 16\n\n적던 글', '적던 글']);
  await p.show({ scopeKey: 'solo:claude:other', draftKey: 'back-b' });
  assert.equal(p.input().value, '');
  await p.show({ scopeKey: SCOPE, draftKey: 'back-a' });
  assert.deepEqual([p.input().value, disk()], ['Postgres 16\n\n적던 글', '적던 글'], '다녀옴');
  // 앱이 되돌린 글(대기 줄에서 취소)이 끼어도 돌려놓은 답은 적히지 않음
  await p.run(() => mods.returnAiAsks([{ scope: 1, text: '먼저 보낸 글' }], () => 'back-a'));
  assert.ok(p.input().value.includes('Postgres 16') && p.input().value.includes('먼저 보낸 글'));
  assert.equal(disk(), '먼저 보낸 글\n\n적던 글');
  // 새 작업으로 옮겨도 같음
  await p.run(() => mods.carryAiDraft('back-a', 'back-c', 'a', 'c'));
  await p.show({ scopeKey: 'solo:claude:c', draftKey: 'back-c' });
  assert.ok(p.input().value.startsWith('Postgres 16\n\n'), p.input().value);
  assert.doesNotMatch(kept(), /Postgres 16/);
  await p.type(p.input(), `${p.input().value}!`);
  assert.equal(disk('back-c'), 'Postgres 16\n\n먼저 보낸 글\n\n적던 글!');
  await p.type(p.input(), '');
  assert.equal(disk('back-c'), null);
});

test('돌려놓은 답이 있을 때 "보내지 못한 글"을 열면: 목록에는 적던 글만 가고, 돌려놓은 답은 연 글의 앞에 남음', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  localStorage.setItem('unsent-a:unsent:drafts', JSON.stringify([{ text: '보내지 못한 글' }]));
  const p = await open(t, { draftKey: 'unsent-a' });
  await p.type(p.input(), '적던 글');
  await answered(p);
  await p.on(p.all('.unsent-open')[0], 'onClick', {});
  assert.equal(p.input().value, 'Postgres 16\n\n보내지 못한 글');
  assert.deepEqual([p.all('.unsent-open').map((x) => x.textContent), localStorage.getItem('unsent-a')], [['적던 글'], '보내지 못한 글']);
  assert.doesNotMatch(kept(), /Postgres 16/);
});

const ASKED = [{ id: 'm1', type: 'me', text: '지난 요청' }, { id: 'a1', type: 'ai', userEntryId: 'm1', text: '답' }];
const editMine = (p) => p.press('수정해서 보내기');
const inShell = (p) => p.all('.composer.shell').length > 0;

test('돌려놓은 답이 ! 로 시작해도 명령 칸에 들어가지 않음: 다시 열기·수정해서 보내기·보내지 못한 글 열기 모두 이 Mac 에 적히지 않음', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  const said = '!Qwer12zz';
  localStorage.setItem('bang-a:unsent:drafts', JSON.stringify([{ text: '!ls -al' }]));
  const p = await open(t, { draftKey: 'bang-a', entries: ASKED });
  await answered(p, undefined, { said });
  await p.show({ scopeKey: 'solo:claude:other', draftKey: 'bang-b' });
  await p.show({ scopeKey: SCOPE, draftKey: 'bang-a' });
  assert.deepEqual([p.input().value, inShell(p)], [said, false], '다른 작업에 다녀옴');
  await p.show({ key: 'again' });
  assert.deepEqual([p.input().value, inShell(p)], [said, false], '탭을 닫았다 다시 엶');
  const writes = []; const put = localStorage.setItem; localStorage.setItem = (k, v) => { writes.push(v); put.call(localStorage, k, v); }; t.after(() => { localStorage.setItem = put; });
  await editMine(p);
  assert.deepEqual([p.input().value, inShell(p)], [`${said}\n\n지난 요청`, false]);
  await p.on(p.all('.unsent-open')[0], 'onClick', {});
  assert.deepEqual([p.input().value, inShell(p)], ['ls -al', true], '따로 둔 셸 명령을 엶');
  await editMine(p);
  await p.frames();
  assert.deepEqual([p.input().value, inShell(p)], [`${said}\n\n지난 요청`, false], '셸 명령에서 나오면 돌려놓은 답이 다시 보임');
  assert.ok(!kept().includes('Qwer12zz') && !writes.some((x) => x.includes('Qwer12zz')), JSON.stringify(writes));
});

test('지난 요청을 부른 뒤 둘째 답이 돌아와도 돌려놓은 답은 하나씩 빠져 이 Mac 에 적히지 않음', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  const p = await open(t, { draftKey: 'two-a', entries: ASKED }, (doc) => { const make = doc.createElement; doc.createElement = (tag) => Object.assign(make(tag), { offsetTop: 0 }); }); // 커서가 첫 줄인지 재는 자리
  await answered(p, undefined, { said: 'firstans11' });
  Object.assign(p.input(), { selectionStart: 0, selectionEnd: 0 });
  await p.on(p.input(), 'onKeyDown', { key: 'ArrowUp' });
  assert.equal(p.input().value, '지난 요청');
  await answered(p, undefined, { said: 'secondans22' });
  assert.equal(p.input().value, 'secondans22\n\n지난 요청');
  await editMine(p);
  assert.equal(p.input().value, 'secondans22\n\n지난 요청\n\n지난 요청');
  assert.doesNotMatch(kept(), /ans\d\d/);
});

test('고치지 않은 돌려놓은 답을 보냈다가 거절되면: 입력칸에는 돌아오지만 사람이 고치기 전에는 이 Mac 에 적히지 않음', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  const no = () => Promise.reject(Object.assign(new Error('거절'), { code: 'cancelled' }));
  const p = await open(t, { draftKey: 'no-a' });
  await p.type(p.input(), '적던 글');
  await answered(p, undefined, { said: '• 하나\n• !Qwer12zz' });
  await p.frames(1000);
  p.own.chat = no;
  await p.enter(); await p.frames();
  assert.equal(p.input().value, '- 하나\n- !Qwer12zz\n\n적던 글');
  assert.equal(localStorage.getItem('no-a'), '적던 글');
  // 보내는 사이 다른 작업으로 옮겼으면 그 대화의 입력칸으로
  const wait = later(); p.own.chat = () => wait.promise.then(no);
  await p.enter(); await p.show({ scopeKey: 'solo:claude:other', draftKey: 'no-b' });
  await p.run(() => wait.done()); await p.frames();
  assert.deepEqual([p.input().value, localStorage.getItem('no-a')], ['', '적던 글']);
  await p.show({ scopeKey: SCOPE, draftKey: 'no-a' }); await p.frames();
  assert.equal(p.input().value, '- 하나\n- !Qwer12zz\n\n적던 글');
  assert.doesNotMatch(kept(), /Qwer12zz/);
  await p.type(p.input(), '하나 고침 Qwer12zz');
  assert.equal(localStorage.getItem('no-a'), '하나 고침 Qwer12zz', '고친 뒤에는 보통 초안');
});

test('돌려놓는 순간 친 글자: 돌려놓은 답과 친 글자가 모두 남고 커서는 친 글자 뒤에(P3-1)', async (t) => {
  t.after(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; mods.forgetAllPromptDrafts(); });
  const p = await open(t);
  await p.type(p.input(), '첫줄');
  p.input().focus();
  Object.assign(p.input(), { selectionStart: 2, selectionEnd: 2 });
  p.input().setSelectionRange = (...a) => { p.input().at = a; };
  await p.show({ approvals: [QUESTION] });
  mods.keepDraft(301, 'typed', { q: '답' });
  globalThis.IS_REACT_ACT_ENVIRONMENT = false; // 실제 창처럼: 알림이 온 차례가 끝나고, 다음 일(글자)이 바로 옴
  mods.endPrompt(301, SCOPE, QUESTION.questions);
  for (let i = 0; i < 5; i += 1) await null;
  const box = p.input();
  const caret = box.at;
  box.value += '셋';
  box[Object.keys(box).find((k) => k.startsWith('__reactProps'))].onChange({ target: box, currentTarget: box, nativeEvent: {} });
  await new Promise((r) => setTimeout(r, 60));
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await p.frames();
  assert.deepEqual([p.input().value, caret], ['답\n\n첫줄셋', [5, 5]]);
});

test('입력칸에서 글자를 조합하는 중에는 돌려놓지 않고, 조합이 끝나면 돌려놓음(P3-2)', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  const heard = {};
  const p = await open(t, {}, (doc) => { doc.addEventListener = (type, fn) => { (heard[type] ??= []).push(fn); }; });
  const tell = (type, target) => p.run(() => heard[type]?.forEach((fn) => fn({ type, target })));
  await p.type(p.input(), '하');
  await tell('compositionstart', p.input());
  await answered(p);
  assert.equal(p.input().value, '하', '조합하는 중에는 그대로');
  await p.type(p.input(), '한');
  await tell('compositionend', p.input());
  assert.equal(p.input().value, 'Postgres 16\n\n한');
  // 다른 칸(질문의 답 칸)에서 조합하던 것은 기다리지 않아요
  await p.type(p.input(), '');
  await tell('compositionstart', p.doc.createElement('input'));
  await answered(p);
  assert.equal(p.input().value, 'Postgres 16');
  await tell('compositionend', null);
});

test('셸 명령을 쓰는 중이면 쓰던 답이 명령에 섞이지 않고 초점도 그대로, 셸을 나온 뒤에 돌아옴', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  const p = await open(t);
  await p.type(p.input(), '!ls');
  await answered(p);
  assert.equal(p.input().value, 'ls');
  assert.ok(p.active() === p.doc.body);
  await p.type(p.input(), '');
  p.input().focus();
  await p.on(p.input(), 'onKeyDown', { key: 'Escape' });
  await p.frames();
  assert.equal(p.input().value, 'Postgres 16');
});

test('다른 기기가 먼저 답했을 때 초점이 이미 다른 칸에 있거나 위에 창이 떠 있으면 옮기지 않음', async (t) => {
  t.after(mods.forgetAllPromptDrafts);
  const p = await open(t);
  const other = p.doc.createElement('input');
  p.doc.body.appendChild(other);
  await answered(p, () => other.focus());
  assert.equal(p.input().value, 'Postgres 16', '글은 넘어옴');
  assert.ok(p.active() === other);
  const dialog = p.doc.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  p.doc.body.appendChild(dialog);
  await answered(p);
  assert.ok(p.active() === p.doc.body);
});

for (const left of [[], [{ id: 'f1', name: 'a.png' }]]) {
  test(`[다시 하기]: 붙였던 파일이 ${left.length ? '있으면 함께 보냄' : '그사이 없어졌으면 글만 보내지 않고 알림'}`, async (t) => {
    const p = await open(t, {
      files: { resend: async () => left },
      entries: [{ id: 'm1', type: 'me', text: '이 그림대로', batch: 'b', files: [{ name: 'a.png', file: '1-a.png' }] }, { id: 'e1', type: 'error', userEntryId: 'm1', text: '실패' }],
    });
    await p.press(/다시 하기/);
    await p.frames();
    assert.deepEqual(p.chats.map((a) => [a[0], a[1]]), left.length ? [['이 그림대로', ['f1']]] : []);
    assert.deepEqual(p.toasts.map((x) => /파일을 찾을 수 없어요/.test(x)), left.length ? [] : [true]);
  });
}

test('이 Mac 의 그림을 처음 볼 때: 그림을 받기 전에 크기부터 물어 기다리는 칸을 제 크기로. 크기를 모르면 예전처럼 받음', async (t) => {
  const page = await screen(t);
  const asked = [];
  const sizes = later();
  const pic = later();
  const files = { key: `solo-folder:${Math.random()}`, exists: (paths, pics) => { asked.push(['exists', paths, pics]); return sizes.promise; }, preview: (f) => { asked.push(['preview', f.id]); return pic.promise; } };
  const Talk = () => h(mods.Markdown, { text: '![표](/w/a.png)\n\n![로고](/w/b.svg)', files: useContext(mods.FileOpener) });
  await page.open(mods.AgentFiles, { files, folder: '/w', entries: [], live: null, onToast() {}, children: h(Talk) });
  await page.settle();
  assert.deepEqual(asked, [['exists', ['/w/a.png', '/w/b.svg'], ['/w/a.png', '/w/b.svg']]], '한 번에 묻고, 그림은 아직 받지 않음');
  await page.run(() => sizes.done([{ w: 1200, h: 600 }, true]));
  const [a, b] = page.all('.md-image-wait');
  assert.deepEqual([a.className, a.style['--iw'], a.style['--ih']], ['md-image md-image-wait sized', 1200, 600]);
  assert.equal(b.className, 'md-image md-image-wait');
  assert.deepEqual(asked.slice(1).map((x) => x[1]).sort(), ['/w/a.png', '/w/b.svg']);
  await page.run(() => pic.done({ kind: 'image', src: 'data:image/png;base64,AAAA' }));
  assert.equal(page.all('img').length, 2);
});

test('날짜 줄은 뒤로 가지 않아요: 폰과 Mac 의 시계가 어긋난 채 자정을 지나도 같은 날짜가 되풀이되지 않음', async () => {
  const { dayStarts } = await import('../src/lib/format.js');
  const at = (d, h, m) => ({ at: new Date(2026, 10, d, h, m).toISOString() });
  assert.deepEqual([...dayStarts([at(24, 23, 58), at(25, 0, 1), at(24, 23, 59), {}, at(25, 0, 2), at(26, 9, 0)]).keys()], [0, 1, 5]);
  assert.deepEqual([...dayStarts([at(20, 9, 0), at(30, 9, 0), at(21, 9, 0), at(22, 9, 0)]).keys()], [0, 1, 2, 3], '시계가 잘못 맞춰진 때 적힌 한 줄 때문에 그 뒤 날들의 날짜가 빠지지 않음');
});

test('날이 바뀌는 줄 위에 날짜(채널·봇 대화와 같은 구분). 긴 기록의 줄 높이를 재는 상자 안에 둬요(S2M-19)', async (t) => {
  const at = (back) => { const d = new Date(); d.setDate(d.getDate() - back); d.setHours(0, 1, 0, 0); return d.toISOString(); };
  const entries = [{ id: 'a', type: 'me', text: '어제 말', at: at(1) }, { id: 'b', type: 'ai', text: '어제 답', at: at(1) }, { id: 'n', type: 'me', text: '때를 모름' }, { id: 'c', type: 'me', text: '오늘 말', at: at(0) }];
  const p = await open(t, { entries });
  assert.deepEqual(p.all('.day-line').map((x) => [x.parentNode.getAttribute('data-eid'), x.textContent]), [['a', '어제'], ['c', '오늘']]);
});

test('파일 목록·명령 목록이 뜬 채 보내면 비운 입력칸에 목록이 남지 않고, 포커스가 잠깐 나갔다 돌아오면 지금 글과 커서로 다시 정함(S2P-06)', async (t) => {
  const p = await open(t);
  const api = new Proxy({ ...p.own, mentions: async (q) => ({ items: [{ path: `src/${q}.js`, name: `${q}.js` }] }) }, { get: (o, k) => (k in o ? o[k] : async () => null) });
  await p.show({ api });
  const box = p.input();
  box.setSelectionRange = (a, b) => { box.selectionStart = a; box.selectionEnd = b; };
  const opened = () => p.propsOf(p.input())['aria-expanded'];
  const type = async (value, at = value.length) => { box.value = value; box.setSelectionRange(at, at); await p.on(box, 'onChange'); await p.settle(); };
  const focus = () => p.run(() => p.propsOf(p.input()).onFocus({ target: p.input(), currentTarget: p.input() }));
  await type('이 파일 봐 줘 @앱');
  assert.equal(opened(), true);
  await p.on(box, 'onBlur');
  await p.press(/^보내기/); await p.settle();
  assert.equal(p.chats.length, 1);
  assert.equal(opened(), false, '보낸 바로 뒤');
  await focus(); await p.frames(200);
  assert.equal(opened(), false);
  await type('/없는'); await p.on(box, 'onBlur'); await p.press(/^보내기/); await p.settle();
  assert.equal(opened(), false);
  await type('@앱 안녕', 2);
  assert.equal(opened(), true);
  await p.on(box, 'onBlur'); box.setSelectionRange(5, 5); await focus(); await p.settle();
  assert.equal(opened(), false, '커서가 이름 밖');
});

test('[채널에 공유]: 화면에 없는 전달 항목 목록은 글을 고치지 않았을 때만 함께 넘김', async (t) => {
  const list = '{"items":[{"n":1,"to":"all","text":"금요일까지 고르기","must":true}]}';
  const boxes = [];
  const sent = [];
  const channel = { roomId: 1, meId: 1, dm: false, members: [], ShareBox: (p) => { boxes.push(p); return null; }, onShare: (...a) => sent.push(a) };
  const p = await open(t, { channel, entries: [{ id: 'm', type: 'me', text: '해 줘' }, { id: 'a', type: 'ai', text: `시안 두 장이에요.\n\n\`\`\`deliver\n${list}\n\`\`\``, rewind: { ai: 'codex' } }] });
  assert.ok(!p.text().includes('금요일까지'), '화면에는 없음');
  await p.press('채널에 공유');
  const { initial, onSubmit } = boxes.at(-1);
  assert.equal(initial, '시안 두 장이에요.');
  onSubmit(initial, { clientId: 'c' });
  onSubmit(`${initial} 골라 주세요.`, { clientId: 'c' });
  assert.deepEqual(sent.map(([, o]) => o), [{ clientId: 'c', platform: 'codex', deliver: list }, { clientId: 'c', platform: 'codex' }]);
});

test('질문 카드에 쓴 답은 카드에 한 번만 보임: 도는 중에 답했을 때도, 답이 다음 차례를 시작했을 때도(S2A-90)', async (t) => {
  const p = await open(t, { ai: 'codex' });
  const count = () => p.text().split('연두색이 좋아요').length - 1;
  const card = { id: 'ask:q', kind: 'question', title: '', state: 'answered', later: true, questions: [{ id: 'q:0', question: '색은 무엇으로 할까요?', options: [{ label: '빨강' }, { label: '파랑' }] }], answers: { 'q:0': '연두색이 좋아요' } };
  const me = { id: 'm1', type: 'me', text: '물어봐', at: new Date().toISOString() };
  const mine = { id: 'm2', type: 'me', text: '연두색이 좋아요', askRef: 'ask:q', at: new Date().toISOString() };
  const steered = { ...mine, steered: true, streamId: 's1', afterPart: 'ask:q', userEntryId: 'm1' };
  await p.show({ entries: [me, steered], working: true, live: { on: true, streamId: 's1', startedAt: 1, parts: [card, { id: 'p', kind: 'text', text: '바꾸는 중' }], queue: [] } });
  assert.deepEqual([count(), /진행 중에 보냄/.test(p.text())], [1, false], '도는 중');
  await p.show({ entries: [me, steered, { id: 'a1', type: 'ai', text: '연두로 했어요', streamId: 's1', userEntryId: 'm1', parts: [card] }], working: false, live: IDLE });
  assert.deepEqual([count(), /진행 중에 보냄/.test(p.text())], [1, false], '끝난 뒤');
  await p.show({ entries: [me, { id: 'a1', type: 'ai', text: '기다릴게요', streamId: 's1', parts: [card] }, mine, { id: 'a2', type: 'ai', text: '했어요', streamId: 's2', parts: [] }] });
  assert.equal(count(), 1, '다음 차례');
  assert.deepEqual(p.all('.ai-me').map((x) => x.textContent), ['물어봐']);
});

test('질문 카드에 쓴 답은 차례가 어떻게 끝나든 꼭 한 번 보임(보기 방식 둘)', async (t) => {
  const seen = {}, want = {};
  const p = await open(t, { ai: 'codex' });
  for (const view of ['compact', 'verbose']) {
    await p.run(() => mods.setAiView(view));
    for (const [name, entries] of Object.entries(cardEndings)) {
      await p.show({ entries, working: false, live: IDLE });
      seen[`${view} ${name}`] = p.text().split(ANSWER).length - 1; want[`${view} ${name}`] = 1;
    }
    for (const on of [true, false]) {
      const { entries, parts } = cardLive(on);
      await p.show({ entries, working: true, live: { on: true, streamId: 's1', startedAt: 1, parts, queue: [] } });
      seen[`${view} 도는 중 ${on}`] = p.text().split(ANSWER).length - 1; want[`${view} 도는 중 ${on}`] = 1;
    }
  }
  await p.run(() => mods.setAiView('compact'));
  assert.deepEqual(seen, want);
});

test('간단히 보기의 하는 중 줄: 누르면 지금 하는 일이 그 줄 바로 아래(입력칸 위)에 펼쳐지고, 다시 누르면 접힘. 다음 차례는 접힌 채', async (t) => {
  const p = await open(t);
  const me = { id: 'm1', type: 'me', text: '돌려 줘', at: new Date().toISOString() };
  const run = { id: 'c1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: 'npm test', input: 'npm test', status: 'running' };
  const live = (streamId, parts) => ({ on: true, streamId, startedAt: Date.now(), parts, queue: [] });
  const line = () => p.all('button.ai-status-line')[0];
  const said = { id: 'x', kind: 'text', text: '시험을 돌려 볼게요.' };
  await p.show({ entries: [me], working: true, activity: { text: 'x' }, live: live('s1', [said]) });
  assert.equal(line(), undefined, '한 일이 없으면 누르는 줄이 아님');
  await p.show({ live: live('s1', [said, run]) });
  assert.equal(line().getAttribute('aria-expanded'), 'false');
  assert.ok(!p.text().includes('npm test'), '마지막 말 뒤의 일은 대화에 두지 않음');
  const press = () => p.run(() => p.propsOf(line()).onClick({ currentTarget: line(), preventDefault() {}, stopPropagation() {} }));
  await press();
  assert.equal(line().getAttribute('aria-expanded'), 'true');
  const box = () => p.all('.turn-now')[0];
  assert.match(box().textContent, /npm test/);
  const slot = box().parentNode, kids = [...slot.parentNode.childNodes];
  assert.ok(slot.matches('.ai-status-now') && slot.parentNode.matches('.ai-status.with-now'), '상태 줄 안의 펼침 자리');
  assert.equal(kids.indexOf(slot) > kids.indexOf(line()) && line().parentNode === slot.parentNode, true, '줄 다음(아래)');
  assert.equal(line().getAttribute('aria-controls'), slot.getAttribute('id'), '줄이 펼친 자리를 가리킴');
  assert.equal(box().closest('.ai-log-wrap'), null, '대화 기록 끝(줄 위)에는 두지 않음');
  await press();
  assert.equal(box(), undefined);
  await press();
  await p.show({ live: live('s2', [said, { ...run, id: 'c2' }]) });
  assert.equal(line().getAttribute('aria-expanded'), 'false', '다음 차례');
  assert.equal(box(), undefined);
});

test('간단히 보기: 펼쳐 둔 지금 하는 일은 차례가 끝나거나 답을 쓰기 시작해도 그 자리의 한 줄로 이어지고, 같은 일이 두 번 보이지 않음', async (t) => {
  const p = await open(t);
  const me = { id: 'm1', type: 'me', text: '돌려 줘', at: new Date().toISOString() };
  const cmd = (id, target, more) => ({ id, kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target, input: target, status: 'done', ...more });
  const live = (parts) => ({ on: true, streamId: 't1', startedAt: Date.now(), parts, queue: [] });
  const line = () => p.all('button.ai-status-line')[0];
  const press = () => p.run(() => p.propsOf(line()).onClick({ currentTarget: line(), preventDefault() {}, stopPropagation() {} }));
  const folds = () => p.all('.turn-fold-line').map((x) => x.getAttribute('aria-expanded'));
  const times = (word) => p.text().split(word).length - 1;
  const said = { id: 'x', kind: 'text', text: '시험을 돌려 볼게요.' };
  const work = [said, cmd('c1', 'npm test'), cmd('c2', 'npm run lint')];
  await p.show({ entries: [me], working: true, activity: { text: 'x' }, live: live(work) });
  await press();
  assert.deepEqual([p.all('.turn-now').length, times('npm test')], [1, 1]);
  // 답을 쓰기 시작: 맨 아래 목록은 닫히고 글 위의 줄이 펼친 채로
  const answer = { id: 'y', kind: 'text', text: '두 가지 모두 통과했어요.' };
  await p.show({ live: live([...work, answer]) });
  assert.deepEqual([p.all('.turn-now').length, folds(), times('npm test')], [0, ['true'], 1]);
  // 새 일을 시작하면 펼친 것도 새 일로
  await p.show({ live: live([...work, answer, cmd('c3', 'git status', { status: 'running' })]) });
  assert.deepEqual([p.all('.turn-now').length, folds(), times('git status'), times('npm test')], [1, ['false'], 1, 0]);
  // 끝나면 마지막 일의 줄이 펼친 채로 남음
  await p.show({ entries: [me, { id: 'a1', type: 'ai', streamId: 't1', text: '끝났어요.', at: new Date().toISOString(), parts: [...work, answer, cmd('c3', 'git status'), cmd('c4', 'git diff')] }], working: false, activity: null, live: IDLE });
  assert.deepEqual([p.all('.turn-now').length, folds(), times('git status')], [0, ['false', 'true'], 1]);
});

test('간단히 보기의 하는 중 줄: 일이 하나뿐이거나 접은 줄이 아직 없어도 누른 대로 펼침 표시가 맞음', async (t) => {
  const p = await open(t);
  const me = { id: 'm1', type: 'me', text: '돌려 줘', at: new Date().toISOString() };
  const live = (parts) => ({ on: true, streamId: 'u1', startedAt: Date.now(), parts, queue: [] });
  const line = () => p.all('button.ai-status-line')[0];
  const press = () => p.run(() => p.propsOf(line()).onClick({ currentTarget: line(), preventDefault() {}, stopPropagation() {} }));
  const cmd = { id: 'c1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: 'npm test', input: 'npm test', status: 'running' };
  const answer = { id: 'y', kind: 'text', text: '기다리는 동안 살펴볼게요.' };
  await p.show({ entries: [me], working: true, activity: { text: 'x' }, live: live([cmd]) });
  await press();
  assert.deepEqual([line().getAttribute('aria-expanded'), p.all('.turn-now').length], ['true', 1]);
  // 도는 일뿐이라 접은 줄이 없으면 글을 쓰는 동안에도 목록은 그대로, 눌러 닫을 수 있음
  await p.show({ live: live([cmd, answer]) });
  assert.deepEqual([line().getAttribute('aria-expanded'), p.all('.turn-now').length], ['true', 1]);
  await press();
  assert.deepEqual([line().getAttribute('aria-expanded'), p.all('.turn-now').length], ['false', 0]);
  await press();
  // 끝난 일 하나는 한 줄이 되고, 상태 줄은 그 줄이 펼쳐졌는지를 말함
  await p.show({ live: live([{ ...cmd, status: 'done' }, answer]) });
  const fold = () => p.all('.turn-fold-line')[0].getAttribute('aria-expanded');
  assert.deepEqual([line().getAttribute('aria-expanded'), fold(), p.all('.turn-now').length], ['false', 'false', 0]);
});
