// 봇 표시(최종 디자인 검토 취향 5, 봇·작업 공간 개편 1단계): 화면·이름은 Mac 이 기준이라 폰도 Mac 과 같은 모양으로 그려요.
//   · 봇이 쓴 글: 아바타는 둥근 네모 + '봇' 글자(로봇 그림 아님), 색은 글쓴이 번호 색(Mac toneOf)
//   · 이름 "○○님의 봇"(별칭이 있으면 별칭) 뒤에 그 사람이 쓰는 플랫폼 이름을 회색으로(Claude ·), 보라 꼬리표는 없음
//   · 대화 정보 구성원 줄: Mac 처럼 점 + "○○님의 봇 · Claude · 호출 가능"
// 폰 에이전트 대화(AiParts)의 플랫폼 로고는 그대로예요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const noop = () => {};
async function withServer(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
}

test('봇이 쓴 글: Mac 처럼 "봇" 글자 아바타(글쓴이 번호 색) + 이름 뒤 회색 플랫폼 이름, 보라 꼬리표 없음', async () => {
  await withServer(async (server) => {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const people = new Map([[8, { userId: 8, name: '박밥', ai: 'claude', tone: 4 }]]);
    const html = renderToStaticMarkup(React.createElement(Message, {
      m: { id: 51, roomId: 7, kind: 'chat', authorId: 8, authorName: '박밥', authorIsAi: true, body: '점심 후보예요.', createdAt: '2026-11-29T09:00:00Z', reactions: [], meta: { botPlatform: 'claude' } },
      room: {}, roomId: 7, me: { id: 3, name: '나' }, names: [], byId: new Map(), people, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    // 프로필 색(tone 4)이 아니라 번호 색(8 % 6 = 2), Mac ui.jsx Avatar 와 같음
    assert.match(html, /<span class="avatar md tone-2 ai" aria-hidden="true">봇<\/span>/);
    // 플랫폼은 아이콘 + 이름(2026-12-15 소유자 결정: 플랫폼은 어디서나 아이콘과 함께)
    assert.match(html, /<span class="msg-author">박밥님의 봇<\/span><span class="msg-role msg-platform"><span class="agent-icon"><svg [^>]*>.*?<\/svg><\/span><span>Claude Code<\/span><\/span><time class="msg-time">/);
    assert.doesNotMatch(html, /class="ai-tag"/);
    // 2단계: 플랫폼 이름은 그 글을 쓴 플랫폼(서버가 남긴 meta.botPlatform)이에요. 그 사람이 지금 Kiro 로 바꿔도 지난 글은 Claude 그대로,
    // 쓴 플랫폼 기록이 없는 옛 글은 지금 플랫폼으로 꾸며 보이지 않아요(예전에는 지금 플랫폼으로 바뀌어 보였음).
    const moved = new Map([[8, { userId: 8, name: '박밥', ai: 'kiro', tone: 4 }]]);
    const kept = renderToStaticMarkup(React.createElement(Message, {
      m: { id: 53, roomId: 7, kind: 'chat', authorId: 8, authorName: '박밥', authorIsAi: true, body: '예전 답', createdAt: '2026-11-29T09:02:00Z', reactions: [], meta: { botPlatform: 'claude' } },
      room: {}, roomId: 7, me: { id: 3, name: '나' }, names: [], byId: new Map(), people: moved, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    assert.match(kept, /<span class="msg-role msg-platform">.*?<span>Claude Code<\/span><\/span>/);
    assert.doesNotMatch(kept, /Kiro/);
    const old = renderToStaticMarkup(React.createElement(Message, {
      m: { id: 54, roomId: 7, kind: 'chat', authorId: 8, authorName: '박밥', authorIsAi: true, body: '옛 답', createdAt: '2026-11-29T09:03:00Z', reactions: [] },
      room: {}, roomId: 7, me: { id: 3, name: '나' }, names: [], byId: new Map(), people: moved, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    assert.doesNotMatch(old, /msg-role/);
    // 사람 글은 그대로 글자 아바타 + 프로필 색, 플랫폼 이름 없음
    const person = renderToStaticMarkup(React.createElement(Message, {
      m: { id: 52, roomId: 7, kind: 'chat', authorId: 8, authorName: '박밥', body: '좋아요', createdAt: '2026-11-29T09:01:00Z', reactions: [] },
      room: {}, roomId: 7, me: { id: 3, name: '나' }, names: [], byId: new Map(), people, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    assert.match(person, /<span class="avatar md tone-4" aria-hidden="true">박<\/span>/);
    assert.doesNotMatch(person, /msg-role/);
  });
});

test('대화 정보 구성원 줄: Mac 처럼 봇 이름·플랫폼과 부를 수 있는지(점·도는 표시), 봇을 쉬게 했거나 사용 중지면 없음', async () => {
  await withServer(async (server) => {
    const { RoomMembers } = await server.ssrLoadModule('/src/ui/RoomDetails.jsx');
    const members = [
      { userId: 4, name: '도윤', ai: 'claude', aiMentionStatus: 'online', botAlias: '도우미' },
      { userId: 5, name: '지민', ai: 'codex', aiMentionStatus: 'busy' },
      { userId: 6, name: '서연', ai: 'claude' },
      { userId: 7, name: '하준', ai: 'none' },
      { userId: 9, name: '민서', ai: 'claude', disabled: true },
    ];
    const html = renderToStaticMarkup(React.createElement(RoomMembers, { info: { id: 1, title: '점검' }, members, onProfile: noop }));
    // 플랫폼 이름 앞에는 Mac 구성원 줄(.member-ai-plat)과 같은 플랫폼 아이콘
    const plat = '<span class="member-ai-plat"><span class="agent-icon"><svg[^]*?</svg></span>';
    assert.match(html, new RegExp(`<small class="member-ai"><i class="member-ai-dot online" aria-hidden="true"></i><span>도우미 · ${plat}Claude Code</span> · 부를 수 있음</span></small>`));
    assert.match(html, new RegExp(`<small class="member-ai"><i class="spin sm work" aria-hidden="true">(?:<b style="[^"]+"></b>){6}</i><span>지민님의 봇 · ${plat}Codex</span> · 부를 수 있음 · 작업 중</span></small>`));
    assert.match(html, new RegExp(`<i class="member-ai-dot offline" aria-hidden="true"></i><span>서연님의 봇 · ${plat}Claude Code</span> · 부를 수 없음</span>`));
    assert.equal((html.match(/class="member-ai"/g) || []).length, 3);
  });
});

test('봇 아바타 모양: 둥근 네모(25%)에 보라 덮어쓰기 없음, 채널 방의 봇 표지 글자도 기기 글씨 크기를 따름', () => {
  const css = read('mobile.css');
  assert.match(css, /\.avatar\.ai \{ border-radius: 25%; font-size: var\(--fs-sub\); letter-spacing: \.02em; \}/, "글자 7단계(§5)");
  assert.doesNotMatch(css, /\.avatar\.ai \{ background/);
  assert.doesNotMatch(css, /^\.ai-tag \{/m);
  const room = read('ui/room.css');
  assert.match(room, /\.room-screen \.msg \.avatar\.md\.ai \{ font-size: var\(--fs-sm\); \}/);
  assert.match(room, /\.room-screen \.msg-role::after \{ content: '·';/);
  assert.match(read('ui/parts.jsx'), /ai \? t\('chat\.msg\.bot'\) :/);
  assert.equal(ko('chat.msg.bot'), '봇');
});

test('판정 요청 카드: 바로 앞 글이 그 요청의 봇 답(afterDraft)일 때만 머리(아바타·이름)를 빼고, 아니면 머리를 보여요', async () => {
  await withServer(async (server) => {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const draw = (extra) => renderToStaticMarkup(React.createElement(Message, {
      m: { id: 60, roomId: 7, kind: 'decision_request', authorId: 3, authorName: '나주인', body: '재시도 3회로 충분한지', createdAt: '2026-11-29T09:00:00Z', reactions: [], meta: { decisionKind: 'tech', draftId: 59 } },
      room: {}, roomId: 7, me: { id: 3, name: '나주인' }, names: [], byId: new Map(), people: new Map(), onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop, ...extra,
    }));
    assert.doesNotMatch(draw({ afterDraft: true, cont: true }), /class="msg-author"|class="avatar /);
    const withHead = draw({ afterDraft: false, cont: true });
    assert.match(withHead, /class="msg-author"/);
    assert.match(withHead, /class="avatar /);
  });
});
