// 입력칸 위 상태 줄(StatusLine.jsx · lib/statusLine.js · 폰 RoomScreen .status-line):
// 입력 중·에이전트 진행·봇끼리 대화·봇 답변 대기/준비 중을 메시지 목록 안의 줄로 두지 않고, 목록 밖 입력칸 위에 늘 같은 높이로 잡아 둔 한 줄에 모아요.
// 예전에는 목록 끝(.thread-inner)·글 아래에 줄이 생겼다 없어져 목록 높이가 바뀌고, 맨 아래를 보던 중이면 목록이 위로 올라갔다 내려왔어요.
// 입력 중 표시만 입력칸 위에 띄웠을 때는 목록 끝의 봇 진행 줄과 글자가 겹쳤어요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { chainStopBody, isLiveCall, liveBotCalls, statusSummary, statusText, stopBots, stoppableCalls, typingNames } from '../src/lib/statusLine.js';
import { createI18n } from '../core/i18n/index.mjs';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-room-status-line-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [fileURLToPath(new URL(rel, import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty' } });
  return import(pathToFileURL(out).href);
}

test('입력 중인 사람 이름은 구성원 목록의 이름이고, 나와 구성원이 아닌 사람은 빼요', () => {
  const members = [{ userId: 1, name: '나' }, { userId: 2, name: '이동료' }, { userId: 3, name: 'Kim' }];
  assert.deepEqual(typingNames([{ userId: 1 }, { userId: 2, name: '가짜 이름' }, { userId: 9, name: '밖' }, { userId: 3 }], members, 1), ['이동료', 'Kim']);
  assert.deepEqual(typingNames(undefined, members, 1), []);
  assert.deepEqual(typingNames([{ userId: 2 }], undefined, 1), []);
});

test('진행 중인 봇 호출(답변 대기·준비 중)은 봇마다 하나씩 모으고, 끝났거나 연결 대기(꺼진 봇)는 빼요', () => {
  assert.ok(isLiveCall('pending') && isLiveCall('working'));
  assert.ok(!isLiveCall('answered') && !isLiveCall('failed') && !isLiveCall('held') && !isLiveCall(undefined));
  const people = new Map([[8, { userId: 8, name: '박밥', on: true }], [9, { userId: 9, name: '최국', on: true }], [10, { userId: 10, name: '꺼짐', on: false }]]);
  const messages = [
    { id: 1, meta: { aiMentions: [8, 9], aiMentionStates: { 8: 'pending', 9: 'answered' } } },
    { id: 2, meta: { aiMentions: [8, 10], aiMentionStates: { 8: 'working', 10: 'pending' } } },
    { id: 3, pending: 'sending', meta: { aiMentions: [9], aiMentionStates: { 9: 'working' } } }, // 보내는 중인 내 글은 아직 아님
    { id: 4, meta: { aiMentions: [9], aiMentionStates: { 9: 'failed' } } },
    { id: 5 },
  ];
  const calls = liveBotCalls(messages, (id) => people.get(id), (m) => !m || !m.on);
  assert.deepEqual(calls.map((c) => [c.id, c.state, c.messageId]), [[8, 'working', 2]]);
  assert.equal(calls[0].member.name, '박밥');
  assert.deepEqual(liveBotCalls(undefined, () => null, () => false), []);
});

test('[멈추기]가 멈추는 봇: 답하는 중인 것 가운데 내가 부른 봇과 내 봇만, 봇이 부른 것·연결 대기·옛 서버는 빼요(S2B-06)', async () => {
  const people = new Map([[1, { on: true }], [8, { on: true }], [10, { on: false }]]);
  const messages = [
    { id: 1, authorId: 1, meta: { aiMentions: [8, 10], aiMentionStates: { 8: 'working', 10: 'pending' } } }, // 내가 부름: 8 만(10 은 연결 대기)
    { id: 2, authorId: 5, meta: { aiMentions: [8, 1], aiMentionStates: { 8: 'working', 1: 'pending' } } }, // 남이 부름: 내 봇(1)만
    { id: 3, authorId: 1, authorIsAi: true, meta: { aiMentions: [8], aiMentionStates: { 8: 'working' } } }, // 봇끼리 대화: 줄기째 멈춤
    { id: 4, authorId: 1, meta: { aiMentions: [8], aiMentionStates: { 8: 'answered' } } },
    { id: 6, authorId: 1, meta: { aiMentions: [8], aiMentionStates: { 8: 'review' } } }, // 상태 줄에 없음: 글 아래 줄에서 멈춤
    { id: 5, authorId: 1, deleted: true, meta: { aiMentions: [8], aiMentionStates: { 8: 'working' } } },
  ];
  const at = (features) => stoppableCalls(messages, (id) => people.get(id), (m) => !m?.on, { meId: 1, features });
  assert.deepEqual(at({ botStop: true }), [{ messageId: 1, userId: 8 }, { messageId: 2, userId: 1 }]);
  assert.deepEqual(at({}), [], '옛 서버');
  const sent = [];
  await stopBots(async (...a) => { sent.push(a); }, 7, { calls: at({ botStop: true }) });
  assert.deepEqual(sent, [['POST', '/api/rooms/7/messages/1/bot-stop', { userId: 8 }], ['POST', '/api/rooms/7/messages/2/bot-stop', { userId: 1 }]]);
  sent.length = 0;
  await stopBots(async (...a) => { sent.push(a); }, 7, { chains: [{ root: 40 }], calls: [] });
  assert.deepEqual(sent.map((x) => x[1]), ['/api/rooms/7/bot-chain/stop']);
  for (const file of ['src/components/Room.jsx', '../mobile/src/ui/RoomScreen.jsx']) assert.match(src(file), /stoppableCalls\(/, file);
});

test('여럿이면 " · " 로 한 줄에 이어요', () => {
  assert.equal(statusText([{ text: '이동료 님이 입력하고 있어요' }, { text: '' }, { text: '나주인님의 봇 답변 준비 중' }]), '이동료 님이 입력하고 있어요 · 나주인님의 봇 답변 준비 중');
  assert.equal(statusText([]), '');
});

test('화면 읽기 프로그램 요약: 어떤 일이 진행 중인지만 i18n 목록으로 잇고, 진행 문구가 바뀌어도 그대로예요', () => {
  const { t, list } = createI18n('ko');
  const en = createI18n('en');
  const a = [{ text: '내 에이전트가 파일을 읽고 있어요', say: '내 에이전트가 일하는 중' }, { text: '봇끼리 대화 중', say: '봇끼리 대화 중' }];
  const b = [{ text: '내 에이전트가 테스트를 돌리고 있어요', say: '내 에이전트가 일하는 중' }, { text: '봇끼리 대화 중', say: '봇끼리 대화 중' }];
  assert.notEqual(statusText(a), statusText(b));
  assert.equal(statusSummary(a, list), statusSummary(b, list), '진행 문구만 바뀌면 요약은 그대로');
  assert.equal(statusSummary(a, list), '내 에이전트가 일하는 중 및 봇끼리 대화 중');
  assert.equal(statusSummary([{ say: 'x' }, { say: 'x' }, { text: 'y' }], list), 'x', '같은 글은 한 번, say 없는 항목은 빼요');
  assert.equal(statusSummary([], list), '');
  assert.equal(t('chat.room.agentBusy', { agent: t('chat.room.myAgent') }), '내 에이전트가 일하는 중');
  assert.equal(en.t('chat.room.agentBusy', { agent: en.t('chat.room.agentOf', { name: 'Kim' }) }), "Kim's agent is working");
  // 입력 중인 사람 목록은 i18n 목록 헬퍼로, 영어는 사람 수에 맞춰 is/are
  assert.equal(t('chat.room.typing', { names: ['이동료'] }), '이동료 님이 입력하고 있어요');
  assert.equal(t('chat.room.typing', { names: ['이동료', 'Kim', '박'] }), '이동료, Kim 및 박 님이 입력하고 있어요');
  assert.equal(en.t('chat.room.typing', { names: ['Lee'] }), 'Lee is typing…');
  assert.equal(en.t('chat.room.typing', { names: ['Lee', 'Kim'] }), 'Lee and Kim are typing…');
});

test('[멈추기] 한 번은 줄기들을 한 요청으로(옛 서버용 첫 줄기 chain 도 함께, 20줄기까지)', () => {
  assert.deepEqual(chainStopBody([7, 3]), { chain: 7, chains: [7, 3] });
  const many = Array.from({ length: 25 }, (_, i) => i + 1);
  assert.equal(chainStopBody(many).chains.length, 20);
  const mac = src('src/components/Room.jsx');
  assert.match(mac, /await stopBots\(window\.room\.api, room\.id, what\);/);
  assert.doesNotMatch(mac, /for \(const chain of chains\)/, '줄기마다 따로 보내지 않음');
  const phone = fs.readFileSync(new URL('../../mobile/src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(phone, /stopBots\(room\.api\.bind\(room\), roomId, \{ chains, calls: stopCalls \}\)/);
  assert.doesNotMatch(phone, /for \(const chain of chains\)/);
});

test('상태 줄은 비어 있을 때도 같은 상자로 그려 두고, 여럿이면 한 줄로 잇고 전체 글을 title 에 넣어요', async () => {
  const { default: StatusLine } = await load('../src/components/StatusLine.jsx', 'status-line');
  const render = (props) => renderToStaticMarkup(React.createElement(StatusLine, props));
  assert.equal(render({ items: [] }), '<div class="status-line" aria-live="off"></div><span class="sr-only" role="status"></span>');
  const joined = '이동료 님이 입력하고 있어요 · 나주인님의 봇 답변 준비 중';
  const both = render({ items: [{ key: 'typing', text: '이동료 님이 입력하고 있어요' }, { key: 'call-8', busy: true, text: '나주인님의 봇 답변 준비 중' }], summary: '요약' });
  assert.ok(both.startsWith(`<div class="status-line" aria-live="off" title="${joined}">`), both);
  assert.ok(both.includes(`<span class="status-text">${joined}</span>`), both);
  assert.match(both, /class="spin sm work" aria-hidden="true">(<b style="[^"]+"><\/b>){6}<\/i>/, '진행 중이면 일하는 중 O 고리(점 여섯)');
  assert.equal((both.match(/role="status"/g) || []).length, 1, '알림 자리는 숨은 요약 하나');
  assert.ok(both.endsWith('<span class="sr-only" role="status">요약</span>'), '보이는 줄은 알리지 않고, 숨은 요약만 알려요');
  assert.match(render({ items: [{ key: 'ai-1', review: true, text: '확인을 기다려요' }] }), /class="dot accent"/, '사람이 확인하는 중이면 정지 점');
  const act = render({ items: [{ key: 'chain', busy: true, text: '봇끼리 대화 중' }], actions: React.createElement('button', { className: 'status-act' }, '멈추기') });
  assert.match(act, /<span class="status-text">봇끼리 대화 중<\/span><button class="status-act">멈추기<\/button>/, '줄 끝 [멈추기]');
  assert.doesNotMatch(render({ items: [], actions: React.createElement('button', null, 'x') }), /button/, '빈 줄에는 단추도 없음');
});

test('Mac: 지나가는 상태 줄은 목록 안에 없고 입력칸 묶음(.dock) 맨 앞 상태 줄에만 있어요', () => {
  const room = src('src/components/Room.jsx');
  const listStart = room.indexOf('<div className="thread-inner">');
  const dockStart = room.indexOf('<div className="dock">\n', listStart);
  assert.ok(listStart > 0 && dockStart > listStart);
  const list = room.slice(listStart, dockStart);
  assert.doesNotMatch(list, /live-line|chat\.room\.typing|typers|working\.map|botChains\.map|chainLive|StatusLine/, '목록 안에는 입력 중·진행 줄이 없음');
  assert.match(room.slice(dockStart, dockStart + 400), /<RoomStatusLine items=\{statusItems\} typingStore=\{typingStore\}/, '입력칸 묶음 맨 앞, 숨은 요약과 함께');
  assert.match(src('src/components/StatusLine.jsx'), /t\('chat\.room\.typing'/);
  for (const key of ['chat.room.agentWork', 'chat.room.reviewMine', 'bots.core.chainLive', 'chat.room.botCallLive']) assert.ok(room.includes(`'${key}'`), key);
  // 불러오는 동안의 입력칸 자리에도 같은 높이의 빈 상태 줄을 둬요(다 불러온 뒤 목록이 줄어들지 않게).
  assert.match(room, /<div className="dock"><div className="status-line" aria-hidden="true" \/><div className="skel-composer" aria-hidden="true" \/><\/div>/, '끊긴 동안에도 입력칸 자리에 안내 글 없음(앱 맨 위 안내 띠)');
  // 상태가 바뀌어도 맨 아래로 다시 내리지 않아요(목록 높이가 그대로라 내릴 일이 없음).
  const follow = room.match(/if \(el && stick\.current\) el\.scrollTop = el\.scrollHeight;\n {2}\}, \[([^\]]*)\]\);/);
  assert.ok(follow, '맨 아래 따라가기 효과');
  assert.doesNotMatch(follow[1], /typing|progress/);
  // 글 아래 봇 줄: 채널·DM 본문(ctx.statusLine)에서는 답변 대기·준비 중을 그리지 않고 상태 줄에 맡겨요. 스레드 창은 그대로.
  const msg = src('src/components/Message.jsx');
  assert.match(msg, /if \(liveInStatus && !why && isLiveCall\(state\)\) return null;/);
  assert.match(msg, /liveInStatus=\{!!ctx\.statusLine && !ctx\.inThread\}/);
  assert.match(room, /statusLine: true,/);
});

test('Mac: 상태 줄은 흐름 안의 고정 높이(20~22px) 한 줄이고 떠 있지 않아요(겹치지 않게)', () => {
  const css = src('src/styles.css');
  const rule = css.match(/\.dock > \.status-line \{([^}]*)\}/);
  assert.ok(rule, '.dock > .status-line 규칙');
  assert.doesNotMatch(rule[1], /position: absolute|position: fixed/);
  assert.match(rule[1], /flex: none;/);
  assert.match(rule[1], /height: var\(--status-h\);/);
  const h = Number(css.match(/\.dock \{ --status-h: (\d+)px;/)?.[1]);
  assert.ok(h >= 20 && h <= 22, `높이 ${h}px`);
  assert.match(css, /\.dock > \.status-line > \.status-text \{[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/);
  assert.doesNotMatch(css, /typing-line|live-line\.bot-chain/);
  // 목록 아래 여백은 떠 있는 줄 자리를 비워 둘 필요가 없어 원래대로
  assert.match(src('src/chatFidelity.css'), /\.thread-inner \{ max-width: none; margin: 0; padding: 12px 16px 16px; \}/);
});

test('폰: 봇끼리 대화·봇 답변 대기/준비 중도 목록 안이 아니라 입력칸 위 상태 줄(22px)에 모아요', () => {
  const screen = fs.readFileSync(new URL('../../mobile/src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  const listStart = screen.indexOf('<div className="scroll messages"');
  const slot = screen.indexOf('className="status-line"', listStart);
  assert.ok(listStart > 0 && slot > listStart && screen.indexOf('<Composer', listStart) > slot, '상태 줄은 목록 뒤, 입력칸 앞');
  assert.doesNotMatch(screen.slice(listStart, slot), /bot-chain-line|chainLive|activeChains\(/, '목록 안에는 봇끼리 대화 줄이 없음');
  assert.match(screen, /<div className="status-line" aria-live="off" title=\{statusLineText \|\| undefined\}>/);
  assert.match(screen, /<span className="sr-only" role="status">\{statusSay\}<\/span>/, '화면 읽기 프로그램에는 숨은 요약만');
  assert.match(screen, /const statusSay = statusSummary\(statusItems, list\);/);
  // 지난 기록 창(hasNewer)에서도 모아요(글 아래 봇 줄은 늘 상태 줄에 맡김, Mac 과 같음)
  assert.match(screen, /const chains = !threadId \? activeChains\(shown\) : \[\];/);
  assert.match(screen, /const liveCalls = !threadId \? liveBotCalls\(shown,/);
  assert.match(screen, /<span className="status-text">\{statusLineText\}<\/span>/);
  assert.match(screen, /\{!threadId \? <div className="status-line" aria-hidden="true" \/> : null\}/, '불러오는 동안에도 같은 자리');
  const msg = fs.readFileSync(new URL('../../mobile/src/ui/Message.jsx', import.meta.url), 'utf8');
  assert.match(msg, /if \(liveInStatus && !why && !offline && isLiveCall\(state\)\) return null;/);
  assert.equal((msg.match(/liveInStatus=\{!inThread\}/g) || []).length, 2);
  const css = fs.readFileSync(new URL('../../mobile/src/ui/room.css', import.meta.url), 'utf8');
  const rule = css.match(/\.room-screen \.status-line \{([^}]*)\}/);
  assert.ok(rule);
  assert.match(rule[1], /flex: none; height: 22px;/);
  // [멈추기] 누르는 칸은 위(목록 쪽)로 넓히지 않아요(마지막 글의 작은 단추를 덮지 않게)
  const hit = css.match(/\.room-screen \.status-line > \.status-act::after \{[^}]*inset: (-?\d+)(?:px)? /);
  assert.ok(hit && Number(hit[1]) >= 0, '위로 넓히지 않음');
  assert.doesNotMatch(rule[1], /position: absolute/);
  assert.match(css, /\.room-screen \.status-line > \.status-text \{[^}]*text-overflow: ellipsis;/);
  assert.doesNotMatch(css, /bot-chain-line/);
});
