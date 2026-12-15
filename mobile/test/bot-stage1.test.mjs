// 봇·작업 공간 개편 1단계의 폰 화면: Mac 과 같은 이름·같은 설정·같은 호출 규칙.
//   · 설정 › 봇: 별칭(PUT /api/me/bot), 다른 사람이 내 봇 부르기(공유 설정 bot, Mac 과 같은 값), 사용 기록(GET /api/me/bot/usage)
//   · 입력칸 @ 목록: 사람 다음에 부를 수 있는 봇("@별칭 · ○○님의 봇"), 서비스 봇은 "서비스 봇" 꼬리표
//   · 보낼 때 부른 봇을 meta.aiMentions 로(Mac 과 같은 resolveAiMentions), 봇 호출 표기는 사람 멘션으로 세지 않음
//   · 메시지 메뉴 [봇에게 묻기], 남이 부른 봇 답의 "○○님의 요청"
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
const noop = () => {};
async function withServer(run) {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await run(server); } finally { await server.close(); }
}

test('설정 › 봇: 별칭·다른 사람이 내 봇 부르기·사용 기록(Mac 설정 › 봇과 같은 말), 옛 게임 심판 줄은 없음', async () => {
  await withServer(async (server) => {
    const { BotPage, default: Settings } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const user = { id: 3, name: '박밥', email: 'a@b.c', features: { personalBot: true } };
    const html = renderToStaticMarkup(React.createElement(BotPage, { room: { api: async () => ({}) }, user, shared: { bot: { others: 'off' }, gameReferee: { allow: true } }, onShared: noop, toast: noop, onBack: noop }));
    assert.match(html, /별칭/);
    // 별칭은 줄 하나(→ 고치는 화면). 기본 이름 안내는 그 화면에서
    const { BotAliasPage } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const alias = renderToStaticMarkup(React.createElement(BotAliasPage, { room: { api: async () => ({}) }, user, toast: noop, onBack: noop }));
    assert.match(alias, /기본 이름은 ‘박밥님의 봇’이에요/);
    assert.match(alias, /<button type="button" class="bar-save" disabled="" aria-busy="false">저장<\/button>/);
    assert.match(html, /다른 사람이 내 봇 부르기<\/span>[\s\S]*?role="switch"(?:(?!checked)[^>])*>/, '공유 설정 bot.others 가 off 면 꺼짐');
    assert.match(html, /사용 기록/);
    const legacy = renderToStaticMarkup(React.createElement(BotPage, { room: { api: async () => ({}) }, user: { ...user, features: {} }, shared: { gameReferee: { allow: false } }, onShared: noop, toast: noop, onBack: noop }));
    assert.match(legacy, /이 서버는 아직 봇 별칭을 지원하지 않아요/);
    assert.match(legacy, /role="switch"(?:(?!checked)[^>])*>/, '봇 설정을 정한 적 없으면 옛 게임 심판 허용을 따름');
    assert.doesNotMatch(legacy, /사용 기록/);
    const settings = renderToStaticMarkup(React.createElement(Settings, { room: {}, push: null, user, org: null, onGo: noop, onBack: noop, toast: noop, tab: true }));
    assert.match(settings, /<span class="nav-title">봇<\/span>/);
    assert.doesNotMatch(settings, /게임 심판|내 AI/);
  });
  assert.match(read('ui/routes.jsx'), /'settings\.bot': \(p, c\) => <BotPage room=\{c\.room\} user=\{c\.user\} shared=\{c\.shared\} onShared=\{c\.setShared\}/);
  const me = read('ui/Me.jsx');
  assert.match(me, /room\.api\('PUT', '\/api\/me\/bot', \{ alias: next \}\)/);
  assert.match(me, /room\.api\('GET', '\/api\/me\/bot\/usage'\)/);
  assert.match(me, /onShared\?\.\('bot', \{ others: v \? 'members' : 'off', chain: chainOn \}\)/);
});

test('남이 부른 봇 답에는 "○○님의 요청", 옛 서비스 봇 글에는 "옛 서비스 봇", 별칭이 있으면 글쓴이도 별칭', async () => {
  await withServer(async (server) => {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const people = new Map([[8, { userId: 8, name: '박밥', ai: 'claude', botAlias: '도우미' }], [9, { userId: 9, name: '최캐롤' }]]);
    const draw = (m) => renderToStaticMarkup(React.createElement(Message, {
      m: { roomId: 7, kind: 'chat', createdAt: '2026-11-29T09:00:00Z', reactions: [], ...m },
      room: {}, roomId: 7, me: { id: 3, name: '나' }, names: [], byId: new Map(), people, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    const answer = draw({ id: 51, authorId: 8, authorName: '박밥', authorIsAi: true, body: '정리했어요.', meta: { botRequestBy: 9 } });
    assert.match(answer, /<span class="msg-author">도우미<\/span>/);
    assert.match(answer, /<span class="msg-role msg-request">최캐롤님의 요청<\/span>/);
    assert.doesNotMatch(draw({ id: 52, authorId: 8, authorName: '박밥', authorIsAi: true, body: '내가 부름', meta: { botRequestBy: 8 } }), /님의 요청/, '내가 부른 내 봇은 표시 없음');
    assert.match(draw({ id: 53, authorId: 11, authorName: '알림', authorBot: true, body: '배포 끝' }), /<span class="msg-role">옛 서비스 봇<\/span>/);
    assert.doesNotMatch(draw({ id: 54, authorId: 8, authorName: '박밥', body: '사람 글' }), /서비스 봇/);
  });
});

test('입력칸 @ 목록: 사람 다음에 부를 수 있는 봇, 고른 봇 자리를 기억하고 보낼 때 meta.aiMentions 로(동작)', async () => {
  const { mentionChoices, pickMentionEdit, messageRequest, roomDraft } = await import('../src/ui/roomDraft.js');
  const members = [
    { userId: 1, name: '나', ai: 'claude', aiMentionStatus: 'online' },
    { userId: 2, name: '도우미', ai: 'none' }, // 별칭과 같은 이름의 사람
    { userId: 3, name: '박밥', ai: 'codex', aiMentionStatus: 'online', botAlias: '도우미' },
    { userId: 4, name: '최캐롤', ai: 'claude', aiMentionStatus: 'online', botOthersOff: true },
  ];
  const choices = mentionChoices(members, 1, '도우');
  assert.deepEqual(choices.map((m) => [m.userId, !!m.aiMention, m.mentionName || m.name]), [[2, false, '도우미'], [3, true, '도우미']], '사람 먼저, 이어 봇');
  assert.ok(!mentionChoices(members, 1, '').some((m) => m.aiMention && m.userId === 4), '남이 부르기를 끈 남의 봇은 빠짐');
  // 봇을 고르면 그 자리를 기억해요
  const draft = roomDraft({ epoch: 1 }, 1, 501);
  const picked = pickMentionEdit('요약 @도우', 6, '도우', choices[1]);
  assert.equal(picked.text, '요약 @도우미 ');
  draft.edit({ text: picked.text, addAiPicks: picked.addAiPicks });
  draft.edit({ text: picked.text + '해 줘' });
  const st = draft.snapshot();
  const body = messageRequest({ text: st.text, rawText: st.text, aiPicks: st.aiPicks }, { members, meId: 1 });
  assert.deepEqual(body.meta.aiMentions, [3], '고른 박밥의 봇');
  assert.equal(body.mentions, undefined, '같은 이름의 사람(도우미)은 부르지 않음');
  // 고르지 않고 친 "@도우미"는 사람 멘션(같은 이름의 사람이 있는 별칭)
  const typed = messageRequest({ text: '@도우미 해 줘' }, { members, meId: 1 });
  assert.deepEqual(typed.mentions, [2]);
  assert.equal(typed.meta?.aiMentions, undefined);
  // "@○○님의 봇"은 봇 호출이고 그 사람 멘션으로 세지 않아요
  const byName = messageRequest({ text: '@박밥님의 봇 정리' }, { members, meId: 1 });
  assert.deepEqual([byName.meta.aiMentions, byName.mentions], [[3], undefined]);
});

test('[봇에게 묻기](동작): 방 본문은 인용 답장 + "@내 봇", 스레드는 인용 블록 + "@내 봇", 이미 고른 봇 자리는 그대로 맞아요', async () => {
  const { askBotPatch, messageRequest, roomDraft } = await import('../src/ui/roomDraft.js');
  const { askBotQuote } = await import('@core/botName.mjs');
  const me = { userId: 1, name: '나', ai: 'claude', aiMentionStatus: 'online', botAlias: '비서' };
  const members = [me, { userId: 3, name: '박밥', ai: 'codex', aiMentionStatus: 'online', botAlias: '도우미' }];
  const msg = { id: 40, authorId: 3, authorName: '박밥', body: '원문' };
  const draft = roomDraft({ epoch: 1 }, 1, 502);
  draft.edit({ text: '@도우미 도', addAiPicks: [{ userId: 3, name: '도우미', start: 0, end: 4 }] });
  draft.edit(askBotPatch(draft.snapshot(), me, msg, { reply: true }));
  let st = draft.snapshot();
  assert.equal(st.text, '@비서 @도우미 도');
  assert.equal(st.replyTo, msg);
  assert.deepEqual(messageRequest({ text: st.text, aiPicks: st.aiPicks, replyTo: st.replyTo }, { members, meId: 1 }).meta, { replyTo: 40, aiMentions: [1, 3] }, '글 속 차례대로: 내 봇 다음 박밥의 봇');
  // 스레드: 인용 답장 대신 인용 블록
  const thread = roomDraft({ epoch: 1 }, 1, 502, 9);
  thread.edit(askBotPatch(thread.snapshot(), me, msg, { quote: askBotQuote('박밥', '원문') }));
  st = thread.snapshot();
  assert.equal(st.text, '> 박밥:\n> 원문\n@비서 ');
  assert.equal(st.replyTo, null);
  assert.deepEqual(messageRequest({ text: st.text + '요약', aiPicks: st.aiPicks }, { members, meId: 1, threadId: 9 }).meta, { aiMentions: [1] });
});

test('폰 화면 글에 "내 AI"·"○○님의 AI"가 남지 않음(주석과 옛 앱 호환 표기는 제외)', () => {
  const dir = new URL('../src/', import.meta.url);
  const walk = (u) => readdirSync(u, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(new URL(`${d.name}/`, u)) : /\.(jsx?|mjs)$/.test(d.name) ? [new URL(d.name, u)] : []);
  const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const hits = [];
  for (const u of walk(dir)) {
    const lines = strip(readFileSync(u, 'utf8')).split('\n');
    lines.forEach((l0, i) => { const l = /\/src\/ui\/(Search\.jsx|Ask\.jsx|ask\.js)$/.test(u.pathname) ? l0.replace(/AI에게 (묻기|물어|물은)/g, '') : l0; /* 찾기·묻기 화면의 "AI에게 묻기"는 정해진 이름(물어볼·물은 답 포함) */ if (/내 AI|님의 AI|(?<![A-Za-z0-9_$-])AI(?![A-Za-z0-9_-])[가-힣]/.test(l)) hits.push(`${u.pathname.split('/src/')[1]}:${i + 1}: ${l.trim().slice(0, 120)}`); });
  }
  assert.deepEqual(hits, []);
});

test('대화 목록 마지막 글: 서버가 실은 별칭(authorBotAlias)으로 봇 이름을 써요(Mac 과 같음)', async () => {
  await withServer(async (server) => {
    const { RoomRow } = await server.ssrLoadModule('/src/ui/Rooms.jsx');
    const row = renderToStaticMarkup(React.createElement(RoomRow, { r: { id: 3, title: '점심', last: { id: 9, authorName: '박밥', authorIsAi: true, authorBotAlias: '도우미', body: '정리했어요.' } }, onOpen() {} }));
    assert.match(row, /도우미: 정리했어요\./);
  });
});
