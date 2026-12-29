// iPhone 에이전트·승인 화면 검토에서 나온 것들(2026-12-25): 답을 기다린다는 띠, 돌아온 순간의 때, 모두 답한 뒤의 시트, 모르는 한도 상태, 접히는 넘기기 카드.
// Mac 확인 창의 첫 초점과 Tab 차례도 여기서 작은 문서에 실제로 띄워 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { load, loadApp, phone } from './support/screen.mjs';

const h = React.createElement;
const noop = () => {};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const { setLocale } = await loadApp('core/i18n/index.mjs');
const { I18nProvider } = await loadApp('src/lib/i18n.jsx');
const html = (C, p, locale = 'ko') => renderToStaticMarkup(h(I18nProvider, { locale }, h(C, p)));
const tool = (id, more = {}) => ({ id, kind: 'tool', tool: 'Bash', act: 'command', ai: 'claude', detail: `ls ${id}`, canRespond: true, ...more });
const flow = { id: 9, kind: 'flowForeign', canRespond: true, roomTitle: '로그인', ai: 'kiro', detail: '', flow: { title: '로그인 버그 고치기', platform: 'kiro', askMode: '' } };

for (const [lang, words, danger] of [['ko', ['취소', '묻고 실행', '묻지 않고 실행'], '묻지 않고 실행'], ['en', ['Cancel', 'Run with approvals', 'Run without asking'], 'Run without asking']]) test(`Mac 확인 창: Tab 차례는 [취소]→[묻고 실행]→[묻지 않고 실행]이고 처음 초점은 단추가 아니에요 · ${lang}`, async (t) => {
  const { default: ApprovalDialog } = await loadApp('src/dialogs/ApprovalDialog.jsx');
  const s = await phone(t, lang);
  const sent = [];
  await s.open(ApprovalDialog, { req: { ...flow, roomId: 1 }, more: 0, onAnswer: (v) => { sent.push(v); } });
  await s.run(() => wait(50));
  const tabs = s.all('button').filter((b) => s.propsOf(b).tabIndex !== -1).map((b) => b.textContent);
  assert.deepEqual(tabs, words);
  const at = s.doc.activeElement;
  assert.notEqual(at.textContent, danger);
  assert.notEqual(at.tagName, 'BUTTON', `Enter 만으로 눌리는 단추 없음: ${at.tagName}.${at.className}`);
  await s.run(() => wait(700));
  await s.press(danger);
  assert.deepEqual(sent, ['once']);
});

test('흐름 확인을 기다리는 띠: 제목 글 대신 승인을 기다린다고 말하고 할 일을 붙여요. 다른 승인의 띠는 그대로', async () => {
  const { ApprovalStrip } = await load('ui/Approvals.jsx');
  const strip = (list, lang) => { try { setLocale(lang); return html(ApprovalStrip, { list, onOpen: noop }, lang).match(/ap-strip-text">(.*?)<\/span><span class="ap-strip-go/)[1].replace(/<[^>]+>/g, '|'); } finally { setLocale('ko'); } };
  assert.equal(strip([flow], 'ko'), '|승인을 기다려요||로그인 버그 고치기|');
  assert.equal(strip([flow], 'en'), '|Waiting for approval||로그인 버그 고치기|');
  assert.equal(strip([tool(1)], 'ko'), '|이 명령을 실행할까요?||ls 1|');
  assert.equal(strip([flow, tool(1)], 'ko'), '|답을 기다리는 작업 2개|');
});

test('승인 목록: 앱으로 돌아온 순간 "5분 전"을 바로 새로 읽어요', async (t) => {
  const { ApprovalsScreen, ApprovalContext } = await load('ui/Approvals.jsx');
  const s = await phone(t);
  const real = Date.now;
  t.after(() => { Date.now = real; });
  const heard = [];
  const add = s.doc.addEventListener;
  s.doc.addEventListener = function on(n, f, ...r) { if (n === 'visibilitychange') heard.push(f); return add.call(this, n, f, ...r); };
  const list = [tool(1, { createdAt: new Date(real() - 5 * 60e3).toISOString() })];
  await s.open(() => h(ApprovalContext.Provider, { value: { list, open: noop, respond: noop } }, h(ApprovalsScreen, { onBack: noop })), {});
  assert.match(s.text(), /5분 전/);
  Date.now = () => real() + 10 * 60e3;
  await s.run(() => heard.forEach((f) => f()));
  assert.match(s.text(), /15분 전/);
});

test('답한 뒤 남은 요청을 다른 기기가 모두 답하면 [다음 요청 보기]가 사라지고 시트가 닫혀요', async (t) => {
  const { ApprovalSheet } = await load('ui/Approvals.jsx');
  const s = await phone(t);
  let elsewhere;
  let closed = 0;
  const opened = [];
  const Page = () => {
    const [list, set] = React.useState([tool('a'), tool('b')]);
    const [id, setId] = React.useState('a');
    elsewhere = () => set([]);
    return h(ApprovalSheet, { a: list.find((x) => x.id === id) || null, list, onOpen: (x) => { opened.push(x); setId(x); }, onClose: () => { closed += 1; setId(null); }, onRespond: async (a) => { set((l) => l.filter((x) => x !== a && x.id !== a.id)); } });
  };
  await s.open(Page); await s.run(() => wait(700));
  await s.press('거절'); await s.run(() => wait(700));
  assert.ok(s.button(/다음 요청 보기/));
  await s.run(() => elsewhere());
  assert.ok(!s.button(/다음 요청 보기/), '볼 요청이 없는 단추가 남지 않음');
  assert.equal(closed, 1);
  assert.deepEqual(opened, []);
  await s.run(() => wait(500));
  assert.ok(!s.button('거절'), '내려가는 동안 답한 요청의 단추가 다시 보이지 않음');
});

test('폰이 모르는 한도 상태: 빈 카드를 그리지 않고, 카드가 있다고도 보지 않아 까닭 줄이 남아요', async () => {
  const { LimitCard, hasLimitCard } = await load('ui/AiTasks.jsx');
  const { AiEntry } = await load('ui/AiParts.jsx');
  const at = new Date(Date.now() + 36e5).toISOString();
  assert.equal(html(LimitCard, { wait: { state: 'later', platform: 'codex', resetAt: at }, onAction: noop }), '');
  const seen = (state) => { const w = { state, platform: 'codex', resetAt: at }; return [hasLimitCard(w), html(LimitCard, { wait: w, onAction: noop }) !== '']; };
  for (const state of ['scheduled', 'confirm', 'offer', 'unknown', 'repeat']) assert.deepEqual(seen(state), [true, true], state);
  assert.deepEqual([seen('later'), seen('running'), seen('cancelled'), hasLimitCard(null)], [[false, false], [false, false], [false, true], false]);
  const e = { id: 'e', type: 'error', limit: true, text: '사용 한도에 닿았어요.' };
  assert.match(html(AiEntry, { e, ai: 'claude', me: { id: 1, name: '나' }, limitCard: hasLimitCard({ state: 'later' }) }), /사용 한도/);
});

for (const [where, bottom, moved] of [['화면 위로 지나간 뒤', -40, true], ['보이는 채', 180, false]]) test(`넘기기 카드가 ${where} 한 줄로 접힘: 읽던 자리`, async (t) => {
  const { default: HandoffCard } = await load('ui/HandoffCard.jsx');
  const { STILL_MS } = await loadApp('src/lib/rowShift.js');
  const s = await phone(t);
  const watching = [];
  globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe() { watching.push(this.fn); } unobserve() {} disconnect() {} };
  const css = globalThis.CSS;
  globalThis.CSS = { supports: () => false }; // iOS: 스크롤 자리를 스스로 맞추지 않음
  t.after(() => { globalThis.CSS = css; });
  let settle;
  const Page = () => {
    const [state, set] = React.useState('ask');
    settle = () => set('declined');
    return h('div', { className: 'messages' }, h('p', null, '앞 글'), h('div', { className: 'msg' }, h(HandoffCard, { m: { id: 51, authorId: 3, authorIsAi: true, meta: { botHandoff: { state, title: '로그인 버그 고치기', summary: '토큰 만료 처리' } } }, room: { api: noop }, roomId: 7, place: 'channel', people: new Map(), meId: 3, onJump: noop })), h('p', null, '읽던 글'));
  };
  await s.open(Page, {});
  const box = s.all('.messages')[0];
  const row = s.all('.msg')[0];
  const size = (el, get) => Object.defineProperty(el, 'offsetHeight', { configurable: true, get });
  size(row, () => (s.all('.handoff-ask').length ? 220 : 60));
  row.getBoundingClientRect = () => ({ top: bottom - 220, bottom });
  Object.assign(box, { clientHeight: 300, scrollTop: 600, scrollHeight: 2000, firstElementChild: s.all('p')[0], getBoundingClientRect: () => ({ top: 0, bottom: 300 }) });
  watching.length = 0;
  await s.run(() => settle());
  assert.equal(s.all('.handoff-fold').length, 1);
  await s.run(() => { for (const fn of watching.splice(0)) fn([]); });
  const pad = s.all('p')[0].style.marginTop;
  assert.equal(pad || '', moved ? '160px' : '', '줄어든 만큼 바로 채워 읽던 글이 제자리');
  await s.run(() => wait(STILL_MS + 60));
  assert.equal(box.scrollTop, moved ? 440 : 600);
});
