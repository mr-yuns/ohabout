// 전체 점검 "다시 확인"에서 찾은 폰 화면의 어긋남(2026-12-27, RI-01~23)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { load, loadApp, phone, quietRoom } from './support/screen.mjs';
import { ko, en } from './support/dict.mjs';

const setup = await load('ui/SetupMac.jsx');
const notices = await load('ui/Notices.jsx');
const parts = await load('ui/parts.jsx');
const actions = await load('ui/RowActions.jsx');
const home = await load('ui/HomeAi.jsx');
const ai = await load('ui/AiParts.jsx');
const details = await load('ui/RoomDetails.jsx');
const profiles = await loadApp('src/lib/profiles.js');
const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const html = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));
const sheets = ['mobile.css', ...readdirSync(new URL('../src/ui/', import.meta.url)).filter((f) => f.endsWith('.css')).map((f) => `ui/${f}`)];

test('RI-01 고른 수(.pick-count)는 두 화면이 같은 이름을 써서, 규칙마다 그 화면의 이름을 붙여요(한쪽 여백이 다른 쪽으로 새지 않게)', () => {
  const rules = sheets.flatMap((f) => read(f).split('\n').filter((l) => /\.pick-count\b[^{]*\{/.test(l)).map((l) => l.trim().split('{')[0].trim()));
  assert.ok(rules.length >= 3, rules.join());
  for (const r of rules) assert.match(r, /^\.(new-chat|pick-bar)\b/, r);
});

test('RI-23 보내기는 고른 강조색 원, 멈추기는 Mac 과 같은 회색 원 안 네모(정함 115). 화면마다 따로 칠하지 않아요', () => {
  const css = read('ui/composer.css');
  assert.match(css, /\.composer-tools \.composer-send\.ready \{ background-color: var\(--accent\); color: var\(--on-accent\); \}/);
  assert.match(css, /\.composer-tools \.composer-send\.stop \{ background-color: var\(--chip\); color: var\(--ink\); \}/);
  for (const f of sheets.filter((x) => x !== 'ui/composer.css')) {
    for (const l of read(f).split('\n').filter((x) => /\.composer-send\.(ready|stop)\b/.test(x))) assert.doesNotMatch(l, /background(-color)?: var\(--ink\)/, `${f}: ${l}`);
  }
});

for (const [locale, need, bot, find] of [['ko', 'Mac이 켜져 있어야 해요', '서비스 봇', '전체 메시지 검색'], ['en', 'Needs your Mac on', 'service bots', 'Searching all messages']]) {
  test(`RI-11 Mac 연결 방법(${locale}): 서비스 봇과 전체 메시지 검색은 Mac 이 켜져 있어야 하는 쪽에`, async (t) => {
    const page = await phone(t, locale);
    await page.open(setup.MacHowPage, { user: { email: 'a@example.com' }, onBack() {} });
    const [without, needs] = page.text().split(need);
    assert.doesNotMatch(without, new RegExp(`${bot}|${bot[0].toUpperCase()}${bot.slice(1)}|검색|찾기|[Ss]earch`));
    assert.match(needs, new RegExp(bot));
    assert.match(needs, new RegExp(find));
  });
}

test('RI-12 답을 기다리는 작업 화면: 머리의 수가 제목을 되풀이하지 않아요', () => {
  assert.equal(ko('mobile.approvals.waitingSub', { tasks: 3, n: 3 }), '작업 3개');
  assert.equal(ko('mobile.approvals.waitingSub', { tasks: 3, n: 4 }), '작업 3개 · 요청 4건', '한 작업이 여러 건을 물었을 때만 요청 수도');
  assert.equal(en('mobile.approvals.waitingSub', { tasks: 1, n: 1 }), '1 task');
  assert.equal(en('mobile.approvals.waitingSub', { tasks: 1, n: 2 }), '1 task · 2 requests');
});

const face = (markup) => /class="(avatar [^"]*)"/.exec(markup)[1];
const board = (decisions, questions = []) => ({ rooms: [], back() {}, room: quietRoom(), toast() {}, openRoom() {}, loadTurn: async () => true, turn: { list: { decisions, questions } } });
const ask = (over) => ({ type: 'decision', messageId: 9, roomId: 3, roomTitle: '배포', authorId: 1, createdAt: '2026-12-27T00:00:00Z', title: '올릴까요?', ...over });

test('RI-15 받은 질문 목록의 얼굴은 물은 사람: 판정 요청 글의 글쓴이(답할 나)가 아니에요. 봇이 물었으면 봇 얼굴', () => {
  const draw = (item) => face(html(notices.TurnList, { c: board([ask(item)]), kind: 'question' }));
  assert.match(draw({ fromId: 5, from: '이동료' }), /tone-5/);
  assert.match(draw({ fromId: 5, from: '이동료님의 봇', fromBot: true }), /tone-5 ai/);
  assert.doesNotMatch(draw({ from: '이동료' }), /tone-1\b/, '물은 사람을 모르는 옛 서버에서도 내 색이 아님');
  assert.match(face(html(notices.TurnList, { c: board([], [ask({ type: 'question', authorId: 4, from: '김하늘' })]), kind: 'question' })), /tone-4/);
});

for (const [locale, name] of [['en', "이동료's bot"], ['ko', '이동료님의 봇']]) {
  test(`RI-24 별칭 없는 봇이 물었으면 이름도 화면 언어로(${locale}, 저장된 한국어 이름이 남지 않게)`, async (t) => {
    const page = await phone(t, locale);
    await page.open(notices.TurnList, { c: board([ask({ fromId: 5, from: '이동료님의 봇', fromBot: true, botOwner: '이동료' })]), kind: 'question' });
    assert.ok(page.text().includes(name), page.text());
    assert.ok(notices.notifyText({ kind: 'question', from: '이동료님의 봇', fromBot: true, botOwner: '이동료' }).startsWith(name));
  });
}

test('RI-15 색을 모르는 자리(받은 질문·투표한 사람·게임)도 서버가 준 그 사람의 프로필 색이에요. 로그아웃하면 잊어요', () => {
  const draw = () => face(html(parts.Avatar, { id: 5, name: '이동료' }));
  assert.match(draw(), /tone-5/);
  profiles.rememberProfiles([{ userId: 5, tone: 2, photoV: 0 }]);
  assert.match(draw(), /tone-2/);
  assert.match(face(html(parts.Avatar, { id: 5, name: '이동료', tone: 3 })), /tone-2/, '기억한 색이 먼저(준 값은 그 화면이 처음 받은 것이라 낡을 수 있음)');
  assert.match(face(html(parts.Avatar, { id: 6, name: '박동료', tone: 3 })), /tone-3/, '아직 모르는 사람은 준 색');
  assert.match(face(html(parts.Avatar, { id: 5, name: '배포', channel: true })), /tone-5/, '채널 번호는 사람 번호가 아님');
  parts.clearPhotos();
  assert.match(draw(), /tone-5/);
  assert.match(read('ui/MobileApp.jsx'), /rememberProfiles\(\[user, \.\.\.rooms\.map\(\(r\) => r\.dm\)\]\)/);
  assert.match(read('ui/RoomScreen.jsx'), /rememberProfiles\(members\)/);
});

test('RI-17 작업 시트: 흐린 까닭은 그 항목 바로 아래에(따로 두면 무엇의 까닭인지 몰라요). 작업 화면의 ⋯ 도', () => {
  const list = html(actions.SheetItems, { items: [{ id: 'fork', text: '복사해서 이어 하기', disabled: true, why: '에이전트가 일하는 중이에요.', icon: 'Branch' }, { id: 'delete', text: '삭제', danger: true, icon: 'Trash' }], onPick() {} });
  assert.match(list, /<span>복사해서 이어 하기<\/span><small>에이전트가 일하는 중이에요\.<\/small><\/span><\/button><button[^>]*danger/);
  assert.doesNotMatch(html(actions.SheetItems, { items: [{ id: 'pin', text: '고정', icon: 'Pin' }], onPick() {} }), /sheet-note/);
  assert.match(read('ui/HomeAi.jsx'), /<SheetItems items=\{taskScreenItems\(row\)\} busy=/);
});

test("RI-18 새 작업 › 모델 시트: 시트 제목이 '모델'이라 같은 묶음 이름을 또 두지 않아요", () => {
  const pane = (over) => html(home.StartPlatformPane, { available: [{ id: 'claude', label: 'Claude Code' }], ais: [{ id: 'claude', choices: [{ id: 'opus', name: 'Opus 4.5', efforts: [] }] }], connection: 'claude', withEffort: true, onAgent() {}, onPick: async () => true, ...over });
  const head = new RegExp(`>${ko('ai.chat.model')}<`);
  assert.match(pane(), head, '플랫폼과 함께 보일 때는 묶음 이름이 있음');
  assert.doesNotMatch(pane({ only: 'model' }), head);
  assert.match(pane({ only: 'model' }), /Opus 4\.5/);
});

test('RI-08 붙인 파일 칸: 확장자가 줄바꿈으로 갈라지지 않아요(".m / d")', () => {
  assert.match(html(ai.AiFileTiles, { files: [{ key: 'a', name: '배포순서.md', size: 12 }], onRemove() {} }), /<span class="up-name" role="text" aria-label="배포순서\.md">배포순서<span style="white-space:nowrap">\.md<\/span><\/span>/);
  assert.match(read('ui/Composer.jsx'), /<FileName className="up-name" lines=\{2\} name=\{f\.name\} \/>/);
});

test('RI-21 채널 정보의 구성원 수도 쉼표로', () => {
  assert.match(html(details.RoomInfoRows, { info: { title: '전체' }, memberCount: 1000, onMembers() {} }), /구성원 1,000명[\s\S]*<span class="nav-value">1,000<\/span>/);
});

test('RI-03·05·22 같은 것은 같은 이름으로, 겹치거나 끊기는 말 없이', () => {
  assert.match(read('ui/RoomSettings.jsx'), /<FormScreen open=\{open\} title=\{t\('room\.set\.name'\)\}/, '줄 이름과 들어간 화면의 제목이 같음');
  assert.equal(ko('composer.permissions.future'), '앞으로 참여할 채널 포함 · 다이렉트 메시지 제외');
  assert.equal(ko('composer.consent.channel'), '채널 또는 다이렉트 메시지');
  assert.match(read('ui/Ladder.jsx'), /title=\{t\('games\.names\.ladder'\)\}/, '다른 게임처럼 이름만');
});

test('RI-07 플랫폼 고르기: 넘치면 끝을 흐리게 하고, 옆으로 미는 줄이라 뒤로 가기와 부딪히지 않아요', () => {
  assert.match(read('ui/AiConsentSettings.jsx'), /<SlideGroup ref=\{tabs\} className=\{`consent-tabs\$\{fade\}`\} data-hscroll role="radiogroup"/);
  assert.match(read('ui/chatsFidelity.css'), /:is\(\.chat-chips, \.consent-tabs\)\.fade-end \{/);
});
