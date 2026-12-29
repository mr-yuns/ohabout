// 폰 채널 봇(phase B, Mac 과 같은 규칙): 채널 봇 글 그리기, 입력칸 / 매크로 목록·선택·보낼 meta, 채널 설정 › 채널 봇 묶음.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { macroChoices, messageRequest, pickMacroEdit, roomDraft } from '../src/ui/roomDraft.js';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const textOf = (html) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|').replace(/&#x27;/g, "'");

const STATE = {
  bot: { on: true, name: '배포봇', rev: 3, canEdit: true },
  items: [
    { id: 5, kind: 'macro', mode: 'text', on: true, rev: 2, name: '배포체크', desc: '배포 전 점검 목록', text: '1. 테스트' },
    { id: 6, kind: 'macro', mode: 'agent', on: true, rev: 4, name: 'summary', desc: '최근 메시지 요약', text: '세 줄로 요약' },
  ],
};

test('채널 봇 글: 봇 이름 · (이름을 정했으면) "채널 봇" · 문구({name}·{channel} 채움), 열 수 없으면 기본 문구, 매크로 답은 "○○님의 /이름"(ko·en)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const draw = (locale, element) => { setLocale(locale); return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, element)); };
    const row = (m) => React.createElement(Message, { m, me: { id: 1, name: 'Mina' }, names: [], byId: new Map(), people: new Map(), channel: '배포 준비', roomId: 10, onMenu() {}, onJump() {} });
    const line = (roomBot, id = 40) => ({ id, kind: 'system', authorId: null, body: '', createdAt: '2026-12-14T01:06:00Z', meta: { event: 'room_bot', roomBot } });
    const join = line({ event: 'join', item: 1, botName: '배포봇', people: [{ id: 2, name: '김하나' }], text: '{name}님, {channel}에 오신 걸 환영해요!' });
    const leave = line({ event: 'leave', item: 2, locked: true, people: [{ id: 3, name: '이둘' }] }, 41);
    const macro = line({ event: 'macro', item: 5, name: '배포체크', replyTo: 39, people: [{ id: 2, name: '김하나' }], text: '1. 테스트\n2. 배포' }, 42);
    const ko = textOf(draw('ko', React.createElement(React.Fragment, null, row(join), row(leave), row(macro))));
    assert.ok(ko.includes('배포봇|채널 도우미|'), ko);
    assert.ok(ko.includes('김하나님, 배포 준비에 오신 걸 환영해요!'), ko);
    assert.ok(ko.includes('이둘 님이 나갔어요.'), ko);
    assert.ok(ko.includes('김하나님의 /배포체크'), ko);
    assert.ok(!ko.includes('채팅'), ko);
    const en = textOf(draw('en', React.createElement(React.Fragment, null, row(leave), row(line({ event: 'macro', locked: true, people: [] }, 43)))));
    assert.ok(en.includes('|Channel helper|') && !en.includes('Channel helper|Channel helper'), en); // 이름을 정하지 않았으면 "채널 봇" 꼬리표를 겹쳐 붙이지 않아요
    assert.ok(en.includes('이둘 left.'), en);
    assert.ok(en.includes("Couldn't open this macro's content."), en);
  } finally {
    await server.close();
    const { setLocale } = await import('../../app/core/i18n/index.mjs');
    setLocale('ko');
  }
});

test('입력칸 / 목록: 채널 본문에서만(다이렉트 메시지·스레드·질문 제외), 선택하면 "/이름 " 과 선택 기억, 맨 앞을 고치면 버려요', () => {
  const ok = { ok: true, why: '' };
  assert.deepEqual(macroChoices('/', 1, STATE, ok).map((c) => c.name), ['배포체크', 'summary']);
  assert.deepEqual(macroChoices('/su', 3, STATE, ok).map((c) => c.name), ['summary']);
  assert.deepEqual(macroChoices('/su', 3, STATE, ok, { dm: true }), []);
  assert.deepEqual(macroChoices('/su', 3, STATE, ok, { thread: true }), []);
  assert.deepEqual(macroChoices('/su', 3, STATE, ok, { asking: true }), []);
  assert.deepEqual(macroChoices('안녕 /su', 7, STATE, ok), []); // 맨 앞에서만
  assert.deepEqual(macroChoices('/su', 3, null, ok), []);
  const dim = macroChoices('/', 1, STATE, { ok: false, why: '내 봇이 꺼져 있어요' });
  assert.equal(dim.find((c) => c.name === 'summary').canUse, false);

  const draft = roomDraft({ epoch: 1 }, 1, 2);
  const edit = pickMacroEdit('/su', macroChoices('/su', 3, STATE, ok)[0]);
  assert.deepEqual(edit, { text: '/summary ', caret: 9, macroPick: { item: 6, rev: 4, name: 'summary', mode: 'agent' } });
  draft.edit({ text: edit.text, macroPick: edit.macroPick });
  draft.edit({ text: '/summary 오늘 것만' });
  assert.deepEqual(draft.snapshot().macroPick, { item: 6, rev: 4, name: 'summary', mode: 'agent' });
  draft.edit({ text: '/summar 오늘 것만' });
  assert.equal(draft.snapshot().macroPick, null);
});

test('보낼 본문: 선택한 매크로가 글 맨 앞에 그대로면 meta.roomMacro(에이전트는 { item, rev } + 내 봇 부르기), 아니면 붙이지 않아요', async () => {
  const ctx = { members: [{ userId: 1, name: 'Mina', ai: 'codex' }], meId: 1, roomBot: STATE };
  const pickAgent = { item: 6, rev: 4, name: 'summary', mode: 'agent' };
  const pickText = { item: 5, rev: 2, name: '배포체크', mode: 'text' };
  const agent = messageRequest({ text: '/summary 오늘 것만', macroPick: pickAgent, clientId: 'c1' }, ctx);
  assert.deepEqual(agent.meta, { aiMentions: [1], roomMacro: { item: 6, rev: 4 } });
  const text = messageRequest({ text: '/배포체크', macroPick: pickText, clientId: 'c2' }, ctx);
  assert.deepEqual(text.meta, { roomMacro: { item: 5 } });
  assert.equal(messageRequest({ text: '/배포체크', macroPick: pickText }, { ...ctx, dm: true }).meta, undefined);
  assert.equal(messageRequest({ text: '/배포체크', macroPick: pickText }, { ...ctx, threadId: 9 }).meta, undefined);
  assert.equal(messageRequest({ text: '그냥 글', macroPick: pickText }, ctx).meta, undefined);
  assert.equal(messageRequest({ text: '/배포체크', macroPick: pickText }, { ...ctx, roomBot: { ...STATE, bot: { ...STATE.bot, on: false } } }).meta, undefined);

  // 고르지 않고 이름을 다 친 글도 같아요(S2B-15). 매크로가 없는 스레드·다이렉트 메시지·질문과 이름이 없는 "/글"은 보통 글
  assert.deepEqual(messageRequest({ text: '/summary 오늘 것만', clientId: 'c1' }, ctx), agent);
  assert.deepEqual(messageRequest({ text: '/배포체크', clientId: 'c2' }, ctx), text);
  for (const more of [{ dm: true }, { threadId: 9 }]) assert.equal(messageRequest({ text: '/배포체크' }, { ...ctx, ...more }).meta, undefined);
  assert.equal(messageRequest({ text: '/배포체크', askTo: { userId: 1 } }, ctx).meta.roomMacro, undefined);
  assert.equal(messageRequest({ text: '/배포체 크' }, ctx).meta, undefined);

  // 낙관적 보내기(post): 선택한 매크로가 보낼 칸에 실려 가고 입력칸은 비워요
  const draft = roomDraft({ epoch: 2 }, 1, 2);
  draft.edit({ text: '/배포체크', macroPick: pickText });
  let fields = null;
  await draft.post((f, cid) => { fields = f; return { cid, state: 'sending' }; }, async () => {});
  assert.deepEqual(fields.macroPick, pickText);
  assert.equal(draft.snapshot().macroPick, null);
});

test('폰 화면이 Mac 과 같은 자리에 둬요: 채널 설정 › 입장 인사·매크로, 입력칸 / 목록, 방 화면의 채널 봇 상태·보내기 막힘', () => {
  const settings = read('../src/ui/RoomSettings.jsx');
  assert.match(settings, /<RoomBotPage key=\{`bot:\$\{opened\}`\} c=\{c\} roomId=\{roomId\} open=\{page === 'bot'\} onClose=\{close\} \/>/);
  const section = read('../src/ui/RoomBotSettings.jsx');
  // 저장이 엇갈렸을 때 다시 읽고 기준만 새로 잡는 일은 Mac·폰이 함께 쓰는 roomBotForm.js 한 곳에서 해요(roomBotEdit.test.mjs)
  assert.match(section, /useRoomBotForm\(/);
  assert.match(section, /disabled=\{!canEdit\}/);
  assert.match(section, /macroNameProblem\(name, items, item\?\.id \?\? null\)/);
  const composer = read('../src/ui/Composer.jsx');
  assert.match(composer, /macroChoices\(text, caret, roomBot, myBotForMacro\(/);
  assert.match(composer, /className="mention-picks macro-picks"/);
  assert.match(composer, /const startsAi = \(\) => asking \|\| !!macroPick \|\| \(!dm && !thread && !!roomMacroOf\(text, null, roomBot\)\)/); // 이름을 다 친 것도 AI 가 일을 시작하는 글
  const screen = read('../src/ui/RoomScreen.jsx');
  assert.match(screen, /useRoomBot\(roomId, !!snap\?\.room && !dm && !threadId, roomBotWays\(room\)\)/);
  assert.match(screen, /roomBot: roomBot\.state \}\);/);
  assert.match(screen, /draft\.update\(\{ error: t\('composer\.macro\.needsBot'\) \}\)/);
  assert.match(screen, /channel=\{snap\?\.room\?\.title \|\| ''\}/);
  // 폰 CSS: 반복 움직임 없음, 둥글기는 토큰
  for (const css of ['../src/ui/roomSettings.css', '../src/mobile.css', '../src/ui/room.css']) {
    const text = read(css);
    const mine = text.slice(Math.max(0, text.search(/채널 봇/)));
    assert.doesNotMatch(mine, /infinite/);
    assert.doesNotMatch(mine.split('\n').filter((l) => /rs-bot|macro-pick|room-bot/.test(l)).join('\n'), /border-radius:\s*\d+px/);
  }
});
