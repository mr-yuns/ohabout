// 폰 기능 맞추기: 판정·나에게 온 질문 목록, 북마크 목록, 목록으로 보기 줄, 사다리 카드·만들기, 계정 상태 메시지, 채널 초대 시트.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ladderOutcome, ladderProblem, makeRungs, tracePath } from '../../app/core/ladder.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};
const vite = () => createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const room = (over = {}) => ({ on: noop, off: noop, api: async () => ({}), bookmarks: { refs: () => [{ roomId: 1, messageId: 2 }], has: () => false, list: async () => [], set: async () => [] }, ...over });
const ctx = (over = {}) => ({
  room: room(), user: { id: 1, name: '나주인', email: 'me@example.com' }, rooms: [{ id: 5, title: '배포 준비', joined: true }], toast: noop, back: noop, go: noop, openRoom: noop, loadTurn: noop,
  turn: { list: {
    decisions: [{ messageId: 11, roomId: 5, roomTitle: '배포 준비', title: '결제 재시도 3회로 충분한지', from: '이동료', dueAt: null }],
    questions: [{ messageId: 12, roomId: 5, roomTitle: '배포 준비', title: '토요일 모임 장소', from: '이동료', createdAt: '2026-12-06T04:20:00Z' }],
  } }, ...over,
});

test('판정 목록: 줄마다 [판정하기], 받은 질문 목록: 판정까지 한 목록에 [판정하기]·[답하기]와 ⋯', async () => {
  const server = await vite();
  try {
    const notices = await server.ssrLoadModule('/src/ui/Notices.jsx');
    const { TurnList } = notices;
    const decs = renderToStaticMarkup(React.createElement(TurnList, { c: ctx(), kind: 'decision' }));
    assert.match(decs, /<h1>판정<\/h1><p>판정 1건<\/p>/);
    assert.match(decs, /결제 재시도 3회로 충분한지/);
    assert.match(decs, /<b>이동료<\/b>/);
    assert.match(decs, /<span class="turn-place"><span class="turn-room"># 배포 준비<\/span><\/span>/);
    assert.match(decs, />판정하기<\/button>/);
    assert.doesNotMatch(decs, /답하지 않기/);
    const qs = renderToStaticMarkup(React.createElement(TurnList, { c: ctx(), kind: 'question' }));
    assert.match(qs, /<h1>나에게 온 질문<\/h1><p>질문 2건<\/p>/, '홈 카드가 센 수(판정 + 질문)와 같게');
    assert.ok(qs.indexOf('결제 재시도 3회로 충분한지') < qs.indexOf('토요일 모임 장소'), '판정이 먼저');
    assert.match(qs, />판정하기<\/button>/);
    assert.match(qs, />답하기<\/button>/);
    // [답하지 않기]는 줄마다 두지 않고 질문 줄의 ⋯ 시트 안에(봇이 부탁한 판정 줄에는 닫을 질문이 없어 ⋯ 없음)
    assert.equal(qs.match(/class="icon-btn turn-more"/g)?.length, 1);
    assert.match(readFileSync(new URL('../src/ui/Notices.jsx', import.meta.url), 'utf8'), /<SheetAction icon="Close" onClick=\{\(\) => \{ setMenu\(false\); close\(item\)[^\n]*\{t\('mobile\.message\.dontAnswer'\)\}<\/SheetAction>/);
    const none = ctx({ turn: { list: { decisions: [], questions: [] } } });
    assert.match(renderToStaticMarkup(React.createElement(TurnList, { c: none, kind: 'decision' })), /기다리는 판정이 없어요/);
    assert.match(renderToStaticMarkup(React.createElement(TurnList, { c: none, kind: 'question' })), /답할 질문이 없어요/);
    // 알림 화면 맨 아래 "목록으로 보기"는 홈 숫자 카드와 같아 뺐어요(B9). 판정·질문 목록은 홈 숫자 카드로 열어요
    assert.equal(notices.TurnEntry, undefined);
  } finally { await server.close(); }
});

test('북마크 목록 화면은 비어 있으면 길게 눌러 넣는 법을 알려 줘요', async () => {
  const server = await vite();
  try {
    const { BookmarkList } = await server.ssrLoadModule('/src/ui/Notices.jsx');
    const html = renderToStaticMarkup(React.createElement(BookmarkList, { c: ctx() }));
    assert.match(html, /<h1>북마크<\/h1><p>나만 볼 수 있어요<\/p>/);
  } finally { await server.close(); }
});

test('사다리 카드는 이름을 누르기 전에는 가로줄을 가리고 모두 보기 단추가 있어요', async () => {
  const server = await vite();
  try {
    const { LadderCard } = await server.ssrLoadModule('/src/ui/Ladder.jsx');
    const ladder = { title: '커피 살 사람', players: ['이동료', '김하늘', '나주인'], results: ['당첨', '꽝', '꽝'], ...makeRungs(3, () => 0.3) };
    assert.equal(ladderProblem(ladder), null);
    const html = renderToStaticMarkup(React.createElement(LadderCard, { ladder }));
    assert.match(html, /커피 살 사람/);
    assert.match(html, /이동료/);
    assert.match(html, /이름을 눌러 사다리를 타 보세요/);
    assert.match(html, /모두 보기/);
    assert.equal((html.match(/class="ladder-line"/g) || []).length, 3, '세로줄만 보여요');
    // 결과는 늘 한 사람에 하나씩 맞물려요
    assert.deepEqual([...ladderOutcome(ladder)].sort(), [0, 1, 2]);
    assert.equal(tracePath(ladder, 0).points.at(-1)[1], ladder.rows + 1);
  } finally { await server.close(); }
});

test('계정 화면에 상태 메시지 칸과 읽기 전용 이메일 칸이 있고 저장 단추는 머리 오른쪽에 있어요', async () => {
  const server = await vite();
  try {
    const { AccountPage } = await server.ssrLoadModule('/src/ui/Me.jsx');
    const html = renderToStaticMarkup(React.createElement(AccountPage, { room: { ...room(), health: async () => ({}) }, user: { id: 1, name: '나주인', title: '백엔드', statusText: '회의 중', email: 'me@example.com' }, onUser: noop, toast: noop, onBack: noop, onDelete: noop }));
    assert.match(html, /상태 메시지</);
    assert.match(html, /value="회의 중"/);
    assert.match(html, /maxLength="60"|maxlength="60"/i);
    assert.match(html, /<dd>me@example.com<\/dd>/);
    assert.doesNotMatch(html, /<input[^>]*value="me@example.com"/);
    // 색 여섯 개는 얼굴을 누르면 열리는 시트 안(처음에는 닫혀 있음), 저장은 머리 오른쪽
    assert.equal((html.match(/type="radio"/g) || []).length, 0);
    assert.match(html, /<button type="button" class="profile-pic" aria-label="프로필 사진과 색">/);
    assert.ok(html.indexOf('>저장<') < html.indexOf('이메일') && html.indexOf('이메일') < html.indexOf('상태 메시지'), '머리 [저장], 이메일 아래 상태 메시지');
    assert.match(html, /<button type="button" class="bar-save" disabled="" aria-busy="false">저장<\/button>/);
    assert.deepEqual(html.match(/>\d+\/\d+</g)?.map((x) => x.split('/')[1]), ['30<', '30<', '60<'], '이름·직함·상태 메시지의 글자 수는 늘 보여요(D-42)');
  } finally { await server.close(); }
});
