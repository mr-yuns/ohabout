// 채널 봇·묻기를 Mac 과 같게(agent-parity WP12): 닫힌 판정 카드의 까닭(Mac closedWhy), 봇 답 참고 자료 파일 칩을 채널의 참고 폴더에서 열기(줄 번호까지),
// 묻기 실패 카드의 [에이전트 연결 확인] → 폰 설정 › 에이전트, "모든 워크스페이스에서 찾아요", 봇끼리 이어 물은 질문 표시.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { load, phone, quietRoom } from './support/screen.mjs';
import { ko } from './support/dict.mjs';

const noop = () => {};
const at = '2027-01-02T09:00:00Z';
const me = { id: 1, name: '나주인' };
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const count = (text, part) => text.split(part).length - 1;

async function drawMessage(s, m, { people = [], place = 'room' } = {}) {
  const { default: Message } = await load('ui/Message.jsx');
  await s.open(Message, {
    m: { roomId: 7, createdAt: at, reactions: [], ...m }, room: { blockedUserIds: null }, roomId: 7, place, me, names: [], byId: new Map(), people: new Map(people.map((x) => [x.userId, x])),
    onMenu: noop, onReply: noop, onReact: noop, onFile: noop, onThread: noop, onJump: noop,
  });
  await s.settle();
  return s;
}

test('닫힌 판정 요청: 머리의 "닫힌 요청" 한 번과 Mac 과 같은 닫힌 까닭(담당자가 나감·물은 사람이 닫음·물은 사람이 나감·새 요청)', async (t) => {
  const base = { id: 30, kind: 'decision_request', authorId: 2, authorName: '박서준', targetUserId: 2, body: '답', meta: { questionId: 10, askerId: 1 } };
  const closed = ko('chat.msg.dkClosed');
  let s = await phone(t);
  // 담당자가 채널에서 나가 닫힘(협의가 아닌 요청)
  s = await drawMessage(s, { ...base, decision: { outcome: 'closed', decidedBy: 2 } });
  assert.equal(count(s.text(), closed), 1, '닫힌 요청을 두 번 쓰지 않아요');
  assert.match(s.text(), new RegExp(ko('chat.msg.ownerLeftClosed', { where: '채널을', dm: false }).replace(/[.()]/g, '\\$&')));
  // 협의: 물은 사람(나)이 닫음
  s = await drawMessage(s, { ...base, meta: { ...base.meta, consult: true }, decision: { outcome: 'closed', decidedBy: 1 } }, { people: [{ userId: 1, name: '나주인' }, { userId: 2, name: '박서준' }] });
  assert.match(s.text(), new RegExp(ko('chat.msg.askerClosedMe')));
  // 협의: 다른 사람이 물었고 그 사람이 닫음(이름으로)
  s = await drawMessage(s, { ...base, meta: { ...base.meta, consult: true, askerId: 3 }, decision: { outcome: 'closed', decidedBy: 3 } }, { people: [{ userId: 2, name: '박서준' }, { userId: 3, name: '이도윤' }] });
  assert.match(s.text(), new RegExp(ko('chat.msg.askerClosed', { name: '이도윤' })));
  // 협의: 물은 사람이 나가 닫힘(담당자는 남아 있음)
  s = await drawMessage(s, { ...base, meta: { ...base.meta, consult: true, askerId: 3 }, decision: { outcome: 'closed', decidedBy: 2 } }, { people: [{ userId: 2, name: '박서준' }] });
  assert.match(s.text(), new RegExp(ko('chat.msg.askerLeftClosed', { where: '채널을', dm: false }).replace(/[.()]/g, '\\$&')));
  // 다이렉트 메시지에서는 그 말로
  s = await drawMessage(s, { ...base, decision: { outcome: 'closed', decidedBy: 2 } }, { place: 'dm' });
  assert.match(s.text(), new RegExp(ko('chat.msg.ownerLeftClosed', { where: '다이렉트 메시지를', dm: true }).replace(/[.()]/g, '\\$&')));
  // 새 요청이 올라와 닫힘(봇이 쓴 답의 요청)
  s = await drawMessage(s, { ...base, decision: { outcome: 'superseded' } });
  assert.match(s.text(), new RegExp(ko('chat.msg.superseded').replace(/[.()]/g, '\\$&')));
  assert.equal(count(s.text(), closed), 1);
  // 판정한 요청은 그대로 "판정: …"
  s = await drawMessage(s, { ...base, decision: { outcome: 'approve', decidedBy: 2 } });
  assert.match(s.text(), new RegExp(ko('mobile.message.decisionOutcome', { label: '' }).trim()));
  for (const l of ['ko', 'en']) assert.doesNotMatch(read(`../../app/core/i18n/${l}/mobile.mjs`), /^    superseded: /m, '쓰지 않는 옛 문구는 지웠어요');
});

test('봇끼리 이어 물은 질문: 종류 칩에 "봇끼리 n번째 질문"(Mac msg-context-note 와 같은 글)', async (t) => {
  const q = { id: 11, kind: 'question', authorId: 3, authorName: '이도윤', authorIsAi: true, targetUserId: 2, targetName: '박서준', body: '배포해도 될까요?' };
  let s = await phone(t);
  s = await drawMessage(s, { ...q, meta: { hop: 2 } });
  assert.match(s.text(), new RegExp(ko('chat.msg.botHop', { n: 2 })));
  s = await drawMessage(s, { ...q, meta: {} });
  assert.doesNotMatch(s.text(), new RegExp(ko('chat.msg.botHop', { n: 1 }).replace(/1/, '\\d')));
});

test('봇 답 참고 자료: 파일을 여는 Mac 이면 파일 칩을 눌러 채널의 참고 폴더에서 열고(줄 번호는 그 줄로), 아니면 보기만', async (t) => {
  const { Sources } = await load('ui/MessageLinks.jsx');
  const { MacFileOpen } = await load('ui/macFiles.jsx');
  const opened = [];
  const mac = { open: (...a) => opened.push(a), fetch: noop, show: noop };
  const s = await phone(t);
  const Wrap = (p) => React.createElement(MacFileOpen.Provider, { value: p.mac }, React.createElement(Sources, { text: p.text }));
  await s.open(Wrap, { mac, text: 'src/deploy.js:12-20, lib/a.js, 배포 일정' });
  await s.settle();
  const chips = s.all('.src-chip');
  assert.equal(chips[0].tagName, 'BUTTON');
  assert.equal(chips[1].tagName, 'BUTTON');
  await s.on(chips[0], 'onClick');
  await s.on(chips[1], 'onClick');
  assert.deepEqual(opened, [[{ path: 'src/deploy.js' }, 'deploy.js', 12, 20], [{ path: 'lib/a.js' }, 'a.js', 0, 0]]);
  // 옛 Mac(파일을 열지 않음): 글자로만
  await s.open(Wrap, { mac: null, text: 'src/deploy.js' });
  await s.settle();
  assert.equal(s.all('.src-chip')[0].tagName, 'SPAN');
});

test('채널 화면은 봇 답 칩만 열고 글 속 경로는 Mac 처럼 글자로: MacFiles(links=false), file.read 를 아는 Mac 에서만', () => {
  const room = read('../src/ui/RoomScreen.jsx');
  assert.match(room, /<MacFiles remote=\{room\.remote\} scope=\{fileScope\} toast=\{toast\} on=\{filesOn\} links=\{false\}>/);
  assert.match(room, /const filesOn = useMacFlag\(room\.remote, 'files'\);/);
  assert.match(room, /const fileScope = useMemo\(\(\) => \(\{ kind: 'room', roomId \}\), \[roomId\]\);/);
  assert.match(read('../src/ui/macFiles.jsx'), /<LocalFiles\.Provider value=\{links \? value : null\}>/);
});

const STATUS = { enabled: true, noticed: true, agent: { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' }, ready: 'ok', reason: '', assist: false };
async function openAsk(s, { spaceId = null, start }) {
  const { default: Ask } = await load('ui/Ask.jsx');
  const make = s.doc.createElement;
  if (!make.wrapped) { s.doc.createElement = Object.assign((tag) => Object.assign(make(tag), { toggleAttribute() {} }), { wrapped: true }); }
  const went = [];
  const remote = { mac: { sid: 'mac-a', device: 'MacBook' }, picked: 'mac-a', macs: [], on() {}, off() {}, ask: { on() {}, off() {}, stop: async () => true, status: async () => STATUS, start } };
  await s.open(Ask, { c: { room: quietRoom({ remote, epoch: 1, user: me }), rooms: [], space: null, askContext: () => null, back() {}, go: (...a) => went.push(a), openRoom() {}, toast: (...a) => went.push(['toast', ...a]) }, question: '언제?', spaceId, status: STATUS });
  for (let i = 0; i < 4; i += 1) await s.settle();
  return { went };
}

test('묻기 실패: [에이전트 연결 확인](Mac 과 같은 글)을 누르면 폰의 설정 › 에이전트로 가요(알림만 띄우지 않음)', async (t) => {
  const s = await phone(t);
  const { went } = await openAsk(s, { start: async () => { throw Object.assign(new Error('x'), { code: 'not_ready' }); } });
  assert.ok(s.all('.ak-err').length, '실패 카드');
  await s.press(ko('ai.ask.checkAgents'));
  assert.deepEqual(went, [['settings.agents']]);
  for (const l of ['ko', 'en']) assert.doesNotMatch(read(`../../app/core/i18n/${l}/mobile.mjs`), /^    (checkToast|checkHow): /m, '쓰지 않는 알림 문구는 지웠어요');
});

test('묻기: 기본 워크스페이스에서 물으면(spaceId null) Mac 처럼 "모든 워크스페이스에서 찾아요", 워크스페이스 안에서는 없음', async (t) => {
  const pending = () => new Promise(() => {});
  const s = await phone(t);
  await openAsk(s, { spaceId: null, start: pending });
  assert.equal(s.all('.ak-scope').length, 1);
  assert.match(s.all('.ak-scope')[0].textContent, new RegExp(ko('ai.ask.allSpaces')));
  await openAsk(s, { spaceId: 3, start: pending });
  assert.equal(s.all('.ak-scope').length, 0);
});

test('묻기: 그려지지 않던 ai.ask.cap 분기(첫 질문 전에만)는 없어요', () => {
  const ask = read('../src/ui/Ask.jsx');
  assert.doesNotMatch(ask, /ai\.ask\.cap/);
  assert.doesNotMatch(ask, /turns\.length \? null/);
});
