// iPhone 에이전트·승인 화면의 작은 문제들(2026-12-24): 긴 코드, 승인 카드의 때, Mac 에서만 답하는 요청, 한도 카드, 차례 기다림, 다음 요청 보기의 초점.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { load, loadApp, phone } from './support/screen.mjs';

const h = React.createElement;
const noop = () => {};
const html = (C, p, locale = 'ko') => renderToStaticMarkup(h(I18nProvider, { locale }, h(C, p)));
const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
const rule = (sel) => css.split('\n').find((l) => l.startsWith(`${sel} {`)) || '';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const { setLocale } = await loadApp('core/i18n/index.mjs');
const { I18nProvider } = await loadApp('src/lib/i18n.jsx');
const tool = (id, more = {}) => ({ id, kind: 'tool', tool: 'Bash', act: 'command', ai: 'claude', detail: `ls ${id}`, canRespond: true, expiresAt: Date.now() + 6e5, ...more });

test('긴 코드: 언어와 복사는 코드 위 한 줄, [더 보기]는 테두리 없는 글자 단추(DP-26)', () => {
  assert.match(rule('.code-tools'), /display: flex/);
  assert.doesNotMatch(rule('.code-tools'), /position: absolute/, '코드 위에 떠서 첫 줄을 가리지 않음');
  assert.match(rule('.code-copy'), /margin-inline-start: auto/);
  const more = rule('.code-more');
  assert.match(more, /min-height: var\(--tap\)/);
  assert.match(more, /color: var\(--accent-ink\)/);
  assert.match(more, /border: 0/);
});

test('승인 목록 카드: 언제 물었는지 아래 줄 오른쪽 끝에(DP-48). 시각을 보내지 않는 옛 Mac 이면 두지 않아요', async () => {
  const { ApprovalCard } = await load('ui/Approvals.jsx');
  const now = Date.now();
  const card = (more, p = {}) => html(ApprovalCard, { a: tool(1, more), where: 'Claude Code · 배포', now, onRespond: noop, onOpen: noop, ...p });
  const asked = new Date(now - 5 * 60e3).toISOString();
  assert.match(card({ createdAt: asked }), new RegExp(`<span>Claude Code · 배포</span><time dateTime="${asked}">5분 전</time></p>`));
  assert.doesNotMatch(card({}), /<time/);
  assert.doesNotMatch(card({ createdAt: asked }, { where: '', now: 0 }), /<time/, '대화 안의 카드에는 두지 않아요');
  try { setLocale('en'); assert.match(card({ createdAt: asked }), /<time[^>]*>5 min ago<\/time>/); } finally { setLocale('ko'); }
});

test('폰에서 답할 수 없는 요청: 카드는 "Mac에서 답해 주세요"와 회색 [자세히 보기], 답할 수 있으면 파란 [열어서 답하기](DP-51)', async () => {
  const { ApprovalCard } = await load('ui/Approvals.jsx');
  const draw = (a) => html(ApprovalCard, { a, where: '배포', now: Date.now(), onRespond: noop, onOpen: noop });
  const mac = draw(tool(1, { canRespond: false, macOnly: 'long', detail: '' }));
  assert.match(mac, /<p class="ap-card-mac">Mac에서 답해 주세요<\/p><div class="ap-btns one"><button type="button" class="btn ap-card-open">자세히 보기</);
  assert.doesNotMatch(mac, /btn primary/);
  assert.match(draw({ id: 2, kind: 'flowForeign', ai: 'claude', canRespond: true, flow: { title: '가' } }), /class="btn ap-card-open primary"/);
  assert.match(draw({ id: 2, kind: 'flowForeign', ai: 'claude', canRespond: true, flow: { title: '로그인 버그 고치기' } }), /class="ap-card-sum">로그인 버그 고치기</, '무슨 작업인지 카드에서 보여요');
});

test('한도 카드: 차례는 Mac 과 같게 [그 시각에 이어서 하기] 다음 [지금 다시 시도], 떠 있는 동안 같은 말의 대화 줄은 숨겨요(DP-58)', async () => {
  const { LimitCard } = await load('ui/AiTasks.jsx');
  const { AiEntry } = await load('ui/AiParts.jsx');
  const card = html(LimitCard, { wait: { state: 'offer', resetAt: new Date(Date.now() + 36e5).toISOString() }, onAction: async () => {} });
  const buttons = [...card.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));
  assert.equal(buttons.length, 2);
  assert.match(buttons[1], /다시 시도/);
  assert.match(css, /\.ai-limit-actions > \.btn \{ flex: 1 1 0;/, '두 단추는 반씩');
  const e = { id: 'e', type: 'error', limit: true, text: '사용 한도에 닿았어요.' };
  const line = (limitCard) => html(AiEntry, { e, ai: 'claude', me: { id: 1, name: '나' }, limitCard });
  assert.equal(line(true), '');
  assert.match(line(false), /사용 한도/, '카드가 없어지면 왜 멈췄는지 이 줄로');
  assert.match(html(AiEntry, { e: { ...e, limit: false }, ai: 'claude', me: { id: 1 }, limitCard: true }), /사용 한도/, '다른 오류는 그대로');
});

test('차례 기다림: 목록 줄은 도는 표시 없이 그 말만, 작업 화면은 언제 시작하는지(시간을 세지 않음)', async () => {
  const { TaskList } = await load('ui/HomeAi.jsx');
  const { LiveText } = await load('ui/AiSteps.jsx');
  const now = Date.now();
  const rows = [{ key: 'solo:claude:a', ai: 'claude', name: '줄 선 작업', at: now, busy: true, busyAt: now - 5 * 60e3, slotWait: true }];
  for (const [lang, word, long] of [['ko', '차례 기다림', '다른 작업이 끝난 뒤 시작해요'], ['en', 'Queued', 'Starts after other tasks finish']]) {
    try {
      setLocale(lang);
      const list = html(TaskList, { rows, onOpen: noop, now }, lang);
      assert.match(list, new RegExp(`class="task-tail[^"]*">${word}</span>`), lang);
      assert.doesNotMatch(list, /class="spin/, '아직 돌지 않으니 도는 표시 없음');
      const live = html(LiveText, { since: now - 5 * 60e3, activity: { slotWait: true } }, lang);
      assert.ok(live.includes(long), live);
      assert.doesNotMatch(live, /5분|5m/);
    } finally { setLocale('ko'); }
  }
});

test('보관 해제는 상자에서 꺼내는 그림, 사람에게 질문은 Mac 과 같은 그림', async () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  for (const p of ['../src/ui/rowActions.js', '../../app/src/lib/roomActions.js']) assert.match(read(p), /'Unarchive'/, p);
  assert.match(read('../src/ui/Composer.jsx'), /Icon\.AskPerson/);
  assert.match(read('../src/ui/RoomScreen.jsx'), /Icon\.AskPerson/);
  const { Icon } = await load('ui/parts.jsx');
  for (const k of ['Unarchive', 'AskPerson']) assert.match(html(Icon[k], { size: 16 }), /<svg/, k);
});

test('끝나거나 거절한 넘기기 카드는 한 줄로 접혀요: 상태와 제목, 펼치면 요약(Mac 과 같음)', async () => {
  const { default: HandoffCard } = await load('ui/HandoffCard.jsx');
  const m = (state, more = {}) => ({ id: 51, authorId: 3, authorIsAi: true, meta: { botHandoff: { state, title: '로그인 버그 고치기', summary: '토큰 만료 처리', ...more } } });
  const draw = (x) => html(HandoffCard, { m: x, roomId: 7, place: 'channel', people: new Map(), meId: 3, onJump: noop });
  for (const state of ['done', 'declined']) {
    const out = draw(m(state));
    assert.match(out, /<details class="handoff-fold"><summary>[\s\S]*<b role="status">[^<]+<\/b><span class="handoff-brief">「로그인 버그 고치기」<\/span><\/summary>[\s\S]*토큰 만료 처리[\s\S]*<\/details>/, state);
    assert.doesNotMatch(out, /class="btn/, state);
  }
  assert.doesNotMatch(draw(m('ask')), /<details/, '정하기 전에는 펼친 카드');
});

test('답한 뒤 [다음 요청 보기]: 초점은 시트로(외장 키보드 Esc 가 들어요). 단추에는 두지 않아 치던 글쇠가 다음 답이 되지 않아요', async (t) => {
  const { ApprovalSheet } = await load('ui/Approvals.jsx');
  const s = await phone(t);
  const sent = [];
  const list = [tool('a'), tool('b')];
  const Page = () => {
    const [id, set] = React.useState('a');
    const [gone, drop] = React.useState([]);
    const left = list.filter((x) => !gone.includes(x.id));
    return h(ApprovalSheet, { a: left.find((x) => x.id === id) || null, list: left, onOpen: set, onClose: noop, onRespond: async (a, v) => { sent.push(`${a.id}:${v}`); drop((g) => [...g, a.id]); } });
  };
  const last = () => s.all('button').filter((b) => b.closest('.ap-btns')).at(-1);
  await s.open(Page); await s.run(() => wait(700));
  await s.run(() => s.button('거절').focus());
  await s.press('거절'); await s.run(() => wait(300));
  assert.deepEqual(sent, ['a:deny']);
  assert.match(last().textContent, /다음 요청 보기/);
  const at = s.doc.activeElement;
  assert.ok(at !== s.doc.body && /(^| )sheet( |$)/.test(at.className), `${at.tagName}.${at.className}`);
});

for (const [label, answer] of [['취소', 'deny'], ['묻고 실행', 'ask'], ['묻지 않고 실행', 'once']]) test(`남의 글 확인 시트: 단추 둘 [취소]·[묻고 실행](파랑, 오른쪽)과 그 아래 글자 단추 [묻지 않고 실행](위험, DP-52) · ${label}`, async (t) => {
  const { ApprovalSheet } = await load('ui/Approvals.jsx');
  const s = await phone(t);
  const sent = [];
  const a = { id: 9, kind: 'flowForeign', canRespond: true, roomTitle: '로그인', ai: 'kiro', flow: { title: '로그인 버그 고치기', platform: 'kiro', askMode: '' }, expiresAt: Date.now() + 6e5 };
  await s.open(ApprovalSheet, { a, list: [a], onClose: noop, onRespond: async (x, v) => { sent.push(v); } });
  await s.run(() => wait(700));
  const row = s.all('button').filter((b) => b.closest('.ap-flow'));
  assert.deepEqual(row.map((b) => [b.textContent, b.className]), [['취소', 'btn lg'], ['묻고 실행', 'btn lg primary'], ['묻지 않고 실행', 'btn text danger-text']]);
  await s.press(label);
  assert.deepEqual(sent, [answer]);
  assert.match(css, /\.ap-flow > \.btn \{ flex: 1 1 0; min-width: max-content;[^}]*\}\n\.ap-flow > \.danger-text \{ flex-basis: 100%;/);
});
