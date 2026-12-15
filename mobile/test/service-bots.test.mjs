// 폰의 서비스 봇(서비스 봇 설계안 7.8, 결정 7·8, 목업 30~36·94):
//   계산(확인 카드 글·조사·두기 시트·곧 실행·상태 칩), 자료(잠긴 설정·요약 풀기, 실시간 알림, 폰에서 하는 일의 요청),
//   보내기(멘션 후보·meta.svcMentions·부를 수 없는 봇), 화면(나눔 칩·한 목록·진행 카드의 단추는 주인에게만·승인 시트·방 정보·두기 시트)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SvcStore, RoomSvc, askKind, askQuestion, askSheetTitle, askWhere, botChip, liveRuns, missedOf, needCount, nextOf, placeChoices, placeName, placeNote, runStateText, svcApprovals, svcEnabled, upcoming,
} from '../src/ui/serviceBots.js';
import { mentionChoices, messageRequest, pickMentionEdit, svcBotsIn } from '../src/ui/roomDraft.js';
import { approvalQuestion, approvalSubject } from '../src/ui/aiState.js';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};
const NOW = Date.parse('2026-12-02T09:00:00+09:00');
const pcWork = { id: 'a1', kind: 'tool', tool: '서비스 봇 PC 작업', canRespond: true, scope: { kind: 'room', roomId: 50 }, roomTitle: '배포 준비', ai: 'claude', detail: '테스트를 고쳐요\n\n**봇이 지금까지 쓴 답**\n\n- **한 일:** 원인 찾음', svcBot: { botId: 1, botName: 'CI 지킴이', runId: 9, pcWork: true } };
const bash = { id: 'a2', kind: 'tool', tool: 'Bash', canRespond: true, scope: { kind: 'room', roomId: 50 }, roomTitle: '배포 준비', ai: 'claude', detail: 'npm test -- payment', svcBot: { botId: 1, botName: 'CI 지킴이', runId: 9 } };

test('켠 계정만, 승인 가운데 서비스 봇 것만', () => {
  assert.equal(svcEnabled({ features: { serviceBots: true } }), true);
  assert.equal(svcEnabled({ features: {} }), false);
  assert.deepEqual(svcApprovals([pcWork, { id: 'x', kind: 'tool' }, bash]).map((a) => a.id), ['a1', 'a2']);
});

test('확인 카드의 어디서: 채널이면 채널 이름, 채널 없는 실행은 Mac 이 실은 깨운 것(이벤트 출처), 옛 Mac 은 예전대로', () => {
  const title = (id) => (id === 50 ? '배포 준비' : '');
  assert.equal(askWhere(pcWork, title), '배포 준비');
  const ev = { ...pcWork, scope: null, roomTitle: 'CI 지킴이 · 서비스 봇', svcBot: { ...pcWork.svcBot, where: 'GitHub 이벤트(CI 실패) · acme/api#12' } };
  assert.equal(askWhere(ev, title), 'GitHub 이벤트(CI 실패) · acme/api#12');
  assert.equal(askWhere({ ...ev, svcBot: pcWork.svcBot }, title), 'CI 지킴이 · 서비스 봇', '옛 Mac(where 없음)');
  assert.equal(askWhere({ ...ev, roomTitle: '', svcBot: pcWork.svcBot }, title), '봇 대화');
});

test('확인 카드 글(목업 31·34): 종류 · 질문 한 줄 · 시트 제목, 봇 이름 받침에 맞춘 조사', () => {
  assert.equal(askKind(pcWork), 'Mac 작업 확인');
  assert.equal(askKind(bash), '명령 실행 승인');
  assert.equal(askKind({ act: 'file' }), '파일 수정 승인');
  assert.deepEqual(askQuestion(bash), { code: 'npm test -- payment', before: '', text: '을 실행할까요?' });
  assert.equal(askQuestion(pcWork).text, 'CI 지킴이가 이 Mac에서 일해도 될까요?');
  assert.equal(askQuestion({ ...pcWork, svcBot: { ...pcWork.svcBot, botName: '릴리스 봇' } }).text, '릴리스 봇이 이 Mac에서 일해도 될까요?');
  assert.ok(askQuestion({ ...bash, detail: 'x'.repeat(100) }).code.endsWith('…'), '긴 명령은 줄여요(전문은 시트)');
  assert.equal(askSheetTitle(bash), 'CI 지킴이가 명령을 실행하려고 해요');
  assert.equal(askSheetTitle(pcWork), 'CI 지킴이가 이 Mac에서 일하려고 해요');
  // 공용 승인 글: PC 작업 확인은 Mac 의 svcRun 과 같은 제목·주어
  assert.equal(approvalQuestion(pcWork), '서비스 봇이 이 Mac에서 일해도 될까요?');
  assert.equal(approvalSubject(bash), '서비스 봇이');
});

test('두기 시트(목업 35): 내가 구성원인 곳만(보관 뺌), 지금 둔 곳 → 바꿀 곳 → 채널 → 다이렉트 메시지, "내 봇 ○○을 바꿔요"', () => {
  const rooms = [
    { id: 4, title: '이동료', dm: { userId: 2, name: '이동료' }, joined: true },
    { id: 1, title: '배포 준비', joined: true }, { id: 2, title: '운영 장애 대응', joined: true }, { id: 3, title: '점심방', joined: true },
    { id: 5, title: '옛 채널', joined: true, archived: true }, { id: 6, title: '안 들어간 곳', joined: false },
  ];
  const bot = { id: 10, name: 'CI 지킴이', places: [{ roomId: 1 }] };
  const mine = [bot, { id: 11, name: '릴리스 봇', places: [{ roomId: 2 }] }];
  const c = placeChoices(rooms, bot, mine);
  assert.deepEqual(c.map((x) => [x.room.id, x.state]), [[1, 'here'], [2, 'replace'], [3, 'free'], [4, 'free']]);
  assert.deepEqual(c.map(placeNote), ['지금 둔 곳', '내 봇 릴리스 봇을 바꿔요', '', '']);
  assert.equal(placeName(rooms[0]), '이동료 님과의 다이렉트 메시지');
});

test('곧 실행·진행 중·상태 칩·실행 한 줄', () => {
  const bots = [{ id: 1, name: 'CI 지킴이', state: 'on' }, { id: 2, name: '주간 보고 봇', state: 'on' }, { id: 3, name: '멈춘 봇', state: 'paused' }];
  const triggers = {
    1: [{ id: 7, kind: 'schedule', state: 'paused', nextAt: '2026-12-02T01:00:00Z', schedule: { cron: '0 9 * * 1-5' } }],
    2: [{ id: 8, kind: 'schedule', state: 'on', nextAt: '2026-12-07T00:00:00Z', schedule: { cron: '0 9 * * 1', tz: 'Asia/Seoul' }, targetRoom: 4 }, { id: 9, kind: 'webhook', state: 'on' }],
    3: [{ id: 10, kind: 'schedule', state: 'on', nextAt: '2026-12-02T03:00:00Z', schedule: { cron: '0 12 * * *' } }],
  };
  const soon = upcoming(bots, triggers, (id) => (id === 4 ? '주간 회의' : ''));
  assert.deepEqual(soon.map((u) => [u.bot.id, u.trigger.id, u.target]), [[2, 8, '주간 회의']], '멈춘 트리거·멈춘 봇은 빼요');
  assert.equal(nextOf(bots[1], triggers[2]), '2026-12-07T00:00:00Z');
  assert.equal(nextOf(bots[2], triggers[3]), '');
  const runs = { 1: [{ id: 1, state: 'running', startedAt: '2026-12-02T00:00:00Z' }, { id: 2, state: 'done' }], 2: [{ id: 3, state: 'waiting_mac', createdAt: '2026-12-01T00:00:00Z' }] };
  assert.deepEqual(liveRuns(bots, runs).map((x) => x.run.id), [1, 3]);
  assert.equal(botChip(bots[0], { asks: 1 }).text, '확인 필요');
  assert.equal(botChip(bots[0], { runs: runs[1] }).text, '일하는 중');
  assert.equal(botChip(bots[2], {}).text, '멈춤');
  assert.equal(botChip({ id: 4, state: 'on', places: [] }, {}).text, '아직 둔 곳이 없어요');
  assert.equal(runStateText({ state: 'failed', error: 'expired' }), '실패 · 주인 Mac이 꺼져 있어 24시간 안에 실행하지 못했어요.');
  assert.match(runStateText({ state: 'running', startedAt: '2026-12-02T08:54:00+09:00' }, NOW), /^일하는 중 · 6분째$/);
  assert.deepEqual(missedOf([{ id: 'a', state: 'queued' }, { id: 'b', state: 'expired' }, { id: 'c', state: 'failed' }]).map((i) => i.id), ['b', 'c']);
});

test('멘션: 후보에 그 방의 서비스 봇(부를 수 없으면 표시), 보낼 때 meta.svcMentions, 부를 수 없는 봇은 막음', () => {
  const members = [{ userId: 1, name: '나주인' }, { userId: 2, name: '이동료' }];
  const svc = [{ id: 10, name: 'CI 지킴이', handle: 'ci-guard', ownerName: '나주인', canAsk: true }, { id: 11, name: '릴리스 봇', handle: 'release', ownerName: '이동료', canAsk: false }];
  const picks = mentionChoices(members, 1, '', svc);
  const bots = picks.filter((p) => p.svcBot);
  assert.deepEqual(bots.map((b) => [b.name, b.canAsk]), [['CI 지킴이', true], ['릴리스 봇', false]]);
  assert.deepEqual(mentionChoices(members, 1, 'guard', svc).filter((p) => p.svcBot).map((b) => b.id), [10], '핸들로도 찾아요');
  const edit = pickMentionEdit('봐 줘 @CI', 7, 'CI', bots[0]);
  assert.equal(edit.text, '봐 줘 @CI 지킴이 ');
  assert.deepEqual(edit.addAiPicks, []);
  const req = messageRequest({ text: '@CI 지킴이 테스트 봐 줘', clientId: 'c1' }, { members, meId: 1, svcBots: svc });
  assert.deepEqual(req.meta, { svcMentions: [10] });
  assert.equal(messageRequest({ text: '@CI 지킴이 봐 줘', askTo: { userId: 2 } }, { members, meId: 1, svcBots: svc }).meta?.svcMentions, undefined, '질문에는 붙이지 않아요');
  assert.equal(svcBotsIn({ text: '@릴리스 봇 봐 줘' }, svc).error, '‘릴리스 봇’은 이동료님만 부를 수 있어요.');
});

// 폰 다리(room) 흉내: 요청을 적고 정해 둔 응답을 돌려줘요
function fakeRoom(routes) {
  const calls = [];
  const subs = new Map();
  return {
    calls, epoch: 1,
    on: (ev, fn) => subs.set(ev, [...(subs.get(ev) || []), fn]),
    off: (ev, fn) => subs.set(ev, (subs.get(ev) || []).filter((x) => x !== fn)),
    emit: (ev, msg) => (subs.get(ev) || []).forEach((fn) => fn(msg)),
    openSvcSealed: (body, key, rev) => (body === 'sealed-bot' && key === 'svcbot:1' && rev === 3 ? { platform: 'codex' } : body === 'sealed-run' && key === 'svcrun:9' && rev === 1 ? { text: '끝냈어요' } : null),
    api: async (method, path, body) => {
      calls.push([method, path, body]);
      const hit = Object.entries(routes).find(([k]) => k === `${method} ${path}`);
      if (!hit) return {};
      return typeof hit[1] === 'function' ? hit[1](body) : hit[1];
    },
  };
}

test('자료: 봇 설정은 이 폰 열쇠로 풀어 플랫폼만, 실행 요약을 풀고, 지시문은 버림, 실시간 알림으로 고침', async () => {
  const room = fakeRoom({
    'GET /api/svc-bots': { bots: [{ id: 1, name: 'CI 지킴이', handle: 'ci-guard', state: 'on', sealed: 'sealed-bot', rev: 3, places: [] }] },
    'GET /api/svc-bots/1/triggers': { triggers: [{ id: 7, kind: 'schedule', state: 'on', sealed: '지시문' }] },
    'GET /api/svc-bots/1/runs?limit=30': { runs: [{ id: 9, botId: 1, state: 'done', summary: 'sealed-run' }] },
    'GET /api/svc-bots/1/inbox': { items: [{ id: 'x', botId: 1, kind: 'schedule', state: 'expired' }] },
  });
  const store = new SvcStore(room);
  const off = store.subscribe(noop);
  await new Promise((r) => setTimeout(r, 20));
  const s = store.snapshot();
  assert.equal(s.bots[0].platform, 'codex');
  assert.equal('sealed' in s.bots[0], false, '잠긴 설정은 화면 자료에 두지 않아요');
  assert.equal('sealed' in s.triggers[1][0], false, '지시문은 폰에서 보이지 않아요');
  assert.deepEqual(s.runs[1][0].summary, { text: '끝냈어요' });
  assert.equal(s.inbox[1][0].state, 'expired');
  room.emit('event', { type: 'svc.run', run: { id: 12, botId: 1, state: 'running' } });
  assert.equal(store.snapshot().runs[1][0].id, 12, '새 실행은 맨 앞에');
  // 폰에서 하는 일(결정 7): 봇 멈춤 · 트리거 멈춤 · 두기 · 빼기 · 다시 보내기
  await store.setBotState(1, 'paused');
  await store.setTriggerState(1, 7, 'paused');
  await store.place(50, 1);
  await store.unplace(50, 1);
  await store.retry(1, 'x');
  const writes = room.calls.filter(([m]) => m !== 'GET').map(([m, p, b]) => [m, p, b]);
  assert.deepEqual(writes, [
    ['PATCH', '/api/svc-bots/1', { state: 'paused' }],
    ['PATCH', '/api/svc-bots/1/triggers/7', { state: 'paused' }],
    ['PUT', '/api/rooms/50/svc-bots/mine', { botId: 1 }],
    ['DELETE', '/api/rooms/50/svc-bots/1', undefined],
    ['POST', '/api/svc-bots/inbox/x/retry', undefined],
  ]);
  // 두기는 서버 배치 줄 하나뿐: 열쇠 건네기·방 열쇠 바꾸기 요청이 없어요(봇은 계정이 아님, 설계안 2.3 가·결정 4)
  assert.equal(room.calls.some(([, p]) => /key|grant/i.test(p)), false);
  off();
});

test('방 자료: 그 방의 봇·진행 중 실행, 방 이벤트 svc.run 으로 실행을 고치고 svc.placed 면 다시 읽음', async () => {
  let n = 0;
  const room = fakeRoom({ 'GET /api/rooms/50/svc-bots': () => ({ bots: [{ id: 1, name: 'CI 지킴이', mine: true }], runs: [{ id: 9, state: 'running' }], n: ++n }) });
  const box = new RoomSvc(room, 50);
  const off = box.subscribe(noop);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(box.snapshot().bots[0].name, 'CI 지킴이');
  room.emit('event', { type: 'event', roomId: 50, event: 'svc.run', data: { id: 9, state: 'needs_owner' } });
  assert.equal(box.snapshot().runs.get(9).state, 'needs_owner');
  room.emit('event', { type: 'event', roomId: 51, event: 'svc.placed' });
  room.emit('event', { type: 'event', roomId: 50, event: 'svc.placed' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(n, 2, '다른 방의 알림은 보지 않아요');
  off();
});

async function withUi(run) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const ui = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const ap = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const msg = await server.ssrLoadModule('/src/ui/Message.jsx');
    await run({ ...ui, ...ap, Message: msg.default });
  } finally { await server.close(); }
}

test('화면: 나눔 칩 [작업 · 서비스 봇 n], 확인 카드(질문 한 줄 + [거절][이번만 승인]), Mac 에서만 답할 수 있으면 단추 대신 안내', async () => {
  await withUi(({ AgentSeg, AskCard, ApprovalContext }) => {
    const seg = renderToStaticMarkup(React.createElement(AgentSeg, { value: 'svc', onChange: noop, count: 3 }));
    assert.match(seg, /aria-label="서비스 봇, 확인 필요 3개"/);
    assert.match(seg, /class="svc-seg-n"[^>]*>3</);
    const wrap = (node) => renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: { list: [bash], open: noop, respond: noop } }, node));
    const card = wrap(React.createElement(AskCard, { a: bash, where: '배포 준비' }));
    assert.ok(card.includes('CI 지킴이') && card.includes('· 명령 실행 승인') && card.includes('<code>npm test -- payment</code>을 실행할까요?'));
    assert.match(card, />거절<\/button>/);
    // 카드 단추는 승인 시트와 같은 이름 [이번만 승인](U-122)
    assert.match(card, />이번만 승인<\/button>/);
    const mac = wrap(React.createElement(AskCard, { a: { ...bash, canRespond: false } }));
    assert.ok(mac.includes('Mac에서 답해 주세요') && !mac.includes('승인</button>'));
  });
});

test('채널 진행 카드: 이름 줄은 봇 이름 + "서비스 봇" + 주인 + 요청한 사람, "수정됨" 없음, [승인]·[거절]은 주인에게만', async () => {
  await withUi(({ Message, SvcRoomContext, ApprovalContext }) => {
    const people = new Map([[1, { userId: 1, name: '나주인' }], [2, { userId: 2, name: '이동료' }]]);
    const m = { id: 70, roomId: 50, kind: 'chat', authorId: 1, authorName: '나주인', authorIsAi: true, editedAt: '2026-12-02T00:01:00Z', body: '🟠 주인의 확인을 기다려요 · 서비스 봇 PC 작업', createdAt: '2026-12-02T00:00:00Z', reactions: [],
      meta: { svcBot: { id: 1, name: 'CI 지킴이', run: 9 }, svcAskedBy: 2 } };
    const draw = (meId) => renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: { list: [pcWork], open: noop, respond: noop } },
      React.createElement(SvcRoomContext.Provider, { value: { bots: [], runs: new Map([[9, { id: 9, state: 'needs_owner' }]]) } },
        React.createElement(Message, { m, room: {}, roomId: 50, me: { id: meId, name: meId === 1 ? '나주인' : '이동료' }, names: [], byId: new Map(), people, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop }))));
    const owner = draw(1);
    assert.match(owner, /class="msg-author">CI 지킴이</);
    assert.ok(owner.includes('svc-tag">서비스 봇') && owner.includes('나주인님') && owner.includes('이동료님의 요청'));
    assert.ok(!owner.includes('수정됨'), '실행 Mac 이 고쳐 가는 카드라 수정됨을 보이지 않아요');
    assert.ok(owner.includes('주인의 확인을 기다려요') && owner.includes('기한 없음'));
    assert.match(owner, />승인<\/button>/);
    assert.ok(owner.includes('단추는 나에게만 보여요'));
    const viewer = draw(2);
    assert.ok(viewer.includes('주인의 확인을 기다려요') && !viewer.includes('>승인<'), '다른 구성원은 상태만');
    // 끝 카드: 본문 + 칩(PR 은 링크)
    const done = renderToStaticMarkup(React.createElement(SvcRoomContext.Provider, { value: { bots: [], runs: new Map([[9, { id: 9, state: 'done' }]]) } },
      React.createElement(Message, { m: { ...m, body: '고쳤어요\n\n— PR #128 https://github.com/o/r/pull/128 · 파일 4개 바뀜 · 6분' }, room: {}, roomId: 50, me: { id: 2, name: '이동료' }, names: [], byId: new Map(), people, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop })));
    assert.match(done, /<a class="svc-chip acc" href="https:\/\/github.com\/o\/r\/pull\/128"[^>]*>PR #128<\/a>/);
    assert.ok(done.includes('파일 4개 바뀜') && !done.includes('— PR'));
  });
});

test('승인 시트: 서비스 봇 PC 작업은 "○○가 이 Mac에서 일하려고 해요"·"서비스 봇 · 곳", 봇이 쓴 마크다운을 글로, 계속 허용은 Mac 에서만', async () => {
  await withUi(({ ApprovalSheet }) => {
    const html = renderToStaticMarkup(React.createElement(ApprovalSheet, { a: { ...pcWork, tool: 'Computer work' }, rooms: [{ id: 50, title: '배포 준비' }], onClose: noop, onRespond: noop }));
    assert.ok(html.includes('CI 지킴이가 이 Mac에서 일하려고 해요'));
    assert.ok(html.includes('서비스 봇 · ‘배포 준비’ 채널'));
    assert.ok(html.includes('서비스 봇 PC 작업') && !html.includes('Computer work'));
    assert.ok(html.includes('봇이 하려는 일') && html.includes('<b>한 일:</b>'));
    assert.ok(!html.includes('**'), '마크다운 기호가 그대로 보이지 않아요');
    assert.ok(html.includes('항상 승인은 Mac에서만 할 수 있어요. 기한 없이 기다려요.'));
    const cmd = renderToStaticMarkup(React.createElement(ApprovalSheet, { a: bash, rooms: [], onClose: noop, onRespond: noop }));
    assert.ok(cmd.includes('CI 지킴이가 명령을 실행하려고 해요') && cmd.includes('실행할 명령'));
  });
});

test('두기 시트·방 정보: 지금 둔 곳은 체크된 채 흐리게, 바꿀 곳은 "바꿔요", 남의 봇 [빼기]와 내 봇 [바꾸기]·[빼기]', async () => {
  await withUi(({ PlaceSheet, RoomSvcSection, SvcRoomContext }) => {
    const bot = { id: 10, name: 'CI 지킴이', places: [{ roomId: 1 }] };
    const rooms = [{ id: 1, title: '배포 준비', joined: true }, { id: 2, title: '운영', joined: true }];
    const html = renderToStaticMarkup(React.createElement(PlaceSheet, { open: true, bot, myBots: [bot, { id: 11, name: '릴리스 봇', places: [{ roomId: 2 }] }], rooms, store: {}, onClose: noop }));
    assert.ok(html.includes('CI 지킴이 두기') && html.includes('내가 구성원인 곳만 보여요. 한 곳에 내 봇은 하나까지예요.'));
    assert.match(html, /class="svc-place here"[^>]*aria-pressed="true"[^>]*disabled=""/);
    assert.ok(html.includes('내 봇 릴리스 봇을 바꿔요'));
    assert.match(html, /<button[^>]*disabled=""[^>]*>두기<\/button>|<button[^>]*class="btn primary wide big"[^>]*disabled/, '고르기 전에는 [두기]가 꺼져 있어요');
    const room = { epoch: 9, on: noop, off: noop, api: async () => ({ bots: [] }) };
    const ctx = { bots: [{ id: 10, name: 'CI 지킴이', mine: true, triggers: [{ kind: 'schedule', schedule: { cron: '0 9 * * 1-5', tz: 'Asia/Seoul' } }] }, { id: 12, name: '배포 알림 봇', ownerName: '이동료', canAsk: false, triggers: [{ kind: 'webhook', preset: 'github', action: 'raw' }] }], runs: new Map(), reload: noop };
    const sec = renderToStaticMarkup(React.createElement(SvcRoomContext.Provider, { value: ctx }, React.createElement(RoomSvcSection, { room, roomId: 50, info: { id: 50, title: '배포 준비' } })));
    assert.ok(sec.includes('서비스 봇 2') && sec.includes('내 서비스 봇') && sec.includes('예약 평일 09:00')); // 채널의 '내 봇'(봇 칩)과 헷갈리지 않게 Mac 서비스 봇 창 말로
    assert.ok(sec.includes('배포 알림 봇') && sec.includes('이동료님') && sec.includes('트리거: GitHub 웹훅(그대로 올리기) · 나는 부를 수 없어요'));
    assert.equal((sec.match(/>빼기<\/button>/g) || []).length, 2);
    assert.equal(renderToStaticMarkup(React.createElement(SvcRoomContext.Provider, { value: ctx }, React.createElement(RoomSvcSection, { room, roomId: 50, info: { id: 50, archived: true } }))), '', '보관한 곳은 없음');
    assert.equal(renderToStaticMarkup(React.createElement(RoomSvcSection, { room, roomId: 50, info: { id: 50 } })), '', '서비스 봇을 끈 계정(방 자료 없음)은 없음');
  });
});

test('폰에서 하지 않는 일: 만들기·트리거 폼 고치기·기억·[지금 실행]은 화면에 없고 "Mac에서 해요"로 알림(결정 7, 2026-12-13 부터 봇 대화·에이전트·권한 방식은 폰도)', () => {
  const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  const settings = readFileSync(new URL('../src/ui/ServiceBotsSettings.jsx', import.meta.url), 'utf8');
  const chat = readFileSync(new URL('../src/ui/BotChat.jsx', import.meta.url), 'utf8');
  for (const gone of ['/ask', 'runNow', 'saveTriggerText', 'writeMemory', "'POST', '/api/svc-bots'"]) assert.ok(!src.includes(gone), gone);
  // 설정 화면(2026-12-14): 원본 답 확인은 보기만(보호를 낮추는 일은 Mac), 성격·기억 파일·동시 실행 수·이름·핸들은 다루지 않아요
  for (const gone of ['runNow', 'saveTriggerText', 'writeMemory', 'writeSoul', 'replyConfirm:', 'svcBotsSetMaxRuns', '/photo', 'handle:']) assert.ok(!settings.includes(gone), gone);
  assert.ok(settings.includes("t('mobile.svc.memFilesMac')") && settings.includes("t('mobile.svc.replyCheckMac')"));
  for (const gone of ['runNow(', '/run`', 'writeMemory', "'POST', '/api/svc-bots'", "'POST', `/api/svc-bots`"]) assert.ok(!chat.includes(gone), gone);
  assert.ok(src.includes("t('mobile.svc.macOnlyMake')") && ko('mobile.svc.macOnlyMake') === '봇 만들기·이름 바꾸기·트리거 고치기·연결 설치는 Mac에서 해요. 에이전트·승인 방식·누가 부를 수 있나는 여기서도 바꿀 수 있어요.');
  // 봇 이름 뒤 겹친 조사를 쓰지 않아요(josa)
  for (const f of ['../src/ui/ServiceBots.jsx', '../src/ui/ServiceBotsSettings.jsx', '../src/ui/serviceBots.js']) assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /이\(가\)|을\(를\)|은\(는\)|\(으\)로/, f);
});

// 홈의 서비스 봇 섹션(2026-12-03): 꼭 답해야 할 것만(Mac 홈 카드와 같은 homeSvcItems), 할 것이 없으면 섹션이 없음. 둘러보기 제안은 [넘기기]·[시키기].
test('홈 서비스 봇 섹션: 승인 → 외부 요청 → 못 한 요청 → 둘러보기 제안 차례로 5개까지, 할 것이 없거나 봇이 없으면 그리지 않아요', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const ui = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const { ApprovalContext } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const { svcStore } = await server.ssrLoadModule('/src/ui/serviceBots.js');
    let openMore;
    const Group = ({ title, n, children, onLink }) => {
      openMore = onLink;
      return React.createElement('section', null, React.createElement('h2', null, title, n ? React.createElement('span', null, n) : null), children);
    };
    const draw = (room, list = [], onMore = noop) => renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: { list, open: noop, respond: noop } },
      React.createElement(ui.HomeSvcSection, { room, rooms: [{ id: 50, title: '배포 준비', joined: true }], Group, onMore })));
    const room = { on: noop, off: noop, api: async () => ({}), epoch: 1 };
    const store = svcStore(room);
    store.state = { ...store.state, bots: [{ id: 1, name: 'CI 지킴이' }], runs: {}, inbox: {}, extAsks: [] };
    assert.equal(draw(room), '', '할 것이 없으면 섹션이 없음');
    store.state = { ...store.state, extError: '외부 요청을 새로 불러오지 못했어요.', extLoading: false };
    const queue = (kind = 'all') => renderToStaticMarkup(React.createElement(ui.SvcQueueScreen, { room, rooms: [], kind, onBack: noop }));
    assert.doesNotMatch(queue(), /role="alert"|다시 시도/, '새로 읽지 못함은 화면 안 줄 대신 앱 맨 위 안내 띠(2026-12-15)');
    assert.doesNotMatch(queue(), /지금 확인할 것이 없어요/);
    store.state = { ...store.state, extError: '' };
    assert.match(queue(), /지금 확인할 것이 없어요/);
    assert.match(queue('ext'), /선택한 종류에는 확인할 항목이 없어요/);
    store.state = {
      ...store.state,
      inbox: { 1: [{ id: 'i1', state: 'expired', kind: 'schedule', roomId: 50, createdAt: new Date().toISOString() }] },
      runs: { 1: [{ id: 40, botId: 1, kind: 'lookaround', state: 'done', endedAt: new Date().toISOString(), marks: {}, summary: { look: { suggestions: [{ title: 'PR #12 리뷰 답하기', body: '리뷰어가 기다려요' }] } } }] },
    };
    const html = draw(room, [bash]);
    assert.match(html, /<h2>서비스 봇<span>3<\/span><\/h2>/);
    assert.match(html, /aria-label="서비스 봇 확인 필요 종류"/, '종류가 둘 이상이면 가로 칩');
    for (const k of ['전체', '승인', '제안', '실패']) assert.match(html, new RegExp(`<span class="chat-chip-name">${k}</span>`));
    assert.doesNotMatch(html, /chat-chip-name">외부 요청/, '없는 종류의 칩은 없음');
    const at = (t) => html.indexOf(t);
    assert.ok(at('명령 실행 승인') < at('실행하지 못한 요청') && at('실행하지 못한 요청') < at('둘러보기 제안'), '확인 → 못 한 요청 → 제안');
    assert.match(html, /PR #12 리뷰 답하기/);
    assert.match(html, />넘기기<\/button>/);
    assert.match(html, />시키기<\/button>/);
    room.prefs = { get: () => 'suggest' };
    let openedKind;
    draw(room, [bash], (kind) => { openedKind = kind; });
    openMore();
    assert.equal(openedKind, 'suggest');
    const full = renderToStaticMarkup(React.createElement(ui.SvcQueueScreen, { room, kind: openedKind, onBack: noop }));
    assert.match(full, /PR #12 리뷰 답하기/);
    assert.doesNotMatch(full, /실행하지 못한 요청/);
    const anotherSpace = renderToStaticMarkup(React.createElement(ui.SvcQueueScreen, {
      room, rooms: [{ id: 50, spaceId: 1, title: '배포 준비' }], space: { id: 2 }, kind: 'all', onBack: noop,
    }));
    assert.doesNotMatch(anotherSpace, /실행하지 못한 요청/);
    assert.match(anotherSpace, /PR #12 리뷰 답하기/, '방에 묶이지 않은 제안은 현재 공간에서도 보임');
    const none = { on: noop, off: noop, api: async () => ({}), epoch: 1 };
    svcStore(none).state = { ...svcStore(none).state, bots: [] };
    assert.equal(draw(none, [bash]), '', '봇이 없는 계정은 섹션이 없음');
  } finally { await server.close(); }
});

test('홈 제안 [시키기]: 이 폰 열쇠로 봉해 봇 대화로 보낸 뒤 asked 표시, [넘기기]는 dismissed 표시만(Mac 과 같은 순서·같은 글)', async () => {
  const calls = [];
  const room = {
    on: noop, off: noop,
    svcAsk: async (botId, ask) => { calls.push(['ask', botId, ask.text]); return {}; },
    api: async (m, p, b) => { calls.push([m, p, b]); return p.endsWith('/runs?limit=30') ? { runs: [] } : p.endsWith('/triggers') ? { triggers: [] } : { items: [] }; },
  };
  const store = new SvcStore(room);
  const s = { runId: 40, index: 2, title: 'PR #12 리뷰 답하기', body: '리뷰어가 기다려요' };
  await store.suggest(1, s, 'asked');
  assert.deepEqual(calls[0], ['ask', 1, '둘러보기에서 남긴 제안대로 해 주세요.\n\n제안: PR #12 리뷰 답하기\n리뷰어가 기다려요']);
  assert.deepEqual(calls[1], ['POST', '/api/svc-bots/runs/40/marks', { key: 's2', value: 'asked' }]);
  calls.length = 0;
  await store.suggest(1, s, 'dismissed');
  assert.ok(!calls.some((c) => c[0] === 'ask'));
  assert.deepEqual(calls[0], ['POST', '/api/svc-bots/runs/40/marks', { key: 's2', value: 'dismissed' }]);
});

test('내 확인 필요 수(LOW8): 에이전트 탭 칩과 서비스 봇 칸 머리가 같은 규칙(승인 + 기다리는 외부 요청 + 실행하지 못한 요청)', () => {
  const approvals = [pcWork, { id: 'x', kind: 'tool', tool: 'Bash' }];
  const snap = { bots: [{ id: 1 }, { id: 2 }], extAsks: [{ id: 'e1', state: 'pending' }, { id: 'e2', state: 'expired' }], inbox: { 1: [{ id: 'm1', state: 'expired' }, { id: 'q', state: 'queued' }], 2: [{ id: 'm2', state: 'failed' }] } };
  assert.equal(needCount(approvals, snap), 1 + 1 + 2, '만료된 외부 요청·줄 선 요청은 세지 않고, 실행하지 못한 요청은 셈');
  assert.equal(needCount([], {}), 0);
  const ai = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  const pane = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.match(ai, /const svcCount = svcOn \? needCount\(approvals\.list, svcSnap\) : 0;/);
  assert.match(pane, /const checkN = needCount\(approvals\.list, svc\);/);
});

test('서비스 봇 화면 당기기(U-119)·단추 이름(U-122): 목록·봇 자세히·대기 목록·연결은 당기기, 곧 실행 줄의 단추는 [멈추기]', async () => {
  const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.equal((src.match(/usePull\(\(\) => Promise\.all\(\[pullSvc\(room\), approvals\.refresh\?\.\(\)\]\)/g) || []).length, 3, '대기 목록·내 봇 목록·봇 자세히');
  assert.match(src, /<div className="scroll grouped svc-conn-page" \{\.\.\.pull\.bind\}>/, '설정 › 연결');
  assert.match(src, />\{t\('mobile\.svc\.pauseSched'\)\}<\/Busy>/);
  assert.doesNotMatch(src, /\{t\('ai\.status\.stopped'\)\}<\/Busy>/, '상태처럼 보이던 [멈춤] 없음');
  assert.doesNotMatch(src, /className="link-btn" onClick=\{\(\) => setAgain/, '[다시 시도] 는 한 모양(ErrorLine)');
  assert.match(readFileSync(new URL('../src/ui/BotChat.jsx', import.meta.url), 'utf8'), /usePull\(\(\) => pullSvc\(room\), \{ edge: 'bottom' \}\)/, '봇 대화는 아래 끝');
  assert.match(readFileSync(new URL('../src/ui/ServiceBotsSettings.jsx', import.meta.url), 'utf8'), /usePull\(\(\) => pullSvc\(room\)\)/);
  // pullSvc: 다시 읽고, 받지 못하면 던짐(보이던 자료는 그대로)
  const { pullSvc, svcStore } = await import('../src/ui/serviceBots.js');
  const failing = fakeRoom({ 'GET /api/svc-bots': () => { throw new Error('서버 끊김'); } });
  svcStore(failing).state.bots = [{ id: 1, name: 'CI 지킴이' }];
  await assert.rejects(() => pullSvc(failing), /서버 끊김|불러오지/);
  assert.deepEqual(svcStore(failing).snapshot().bots.map((b) => b.name), ['CI 지킴이'], '보이던 봇은 그대로');
  assert.equal(ko('mobile.svc.pauseSched'), '멈추기');
  assert.equal(ko('bots.ask.pcWork'), 'Mac 작업 확인');
});
