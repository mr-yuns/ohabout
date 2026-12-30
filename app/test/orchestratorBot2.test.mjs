// 봇 호출 2a단계의 조정부(orchestrator.answerMention → botTurn) 시험(docs/features.md "봇"):
//   주인 모드는 방 기억을 넣고 기억한 줄을 답의 글 번호와 함께 저장, 안전 모드는 기억을 쓰지 않고 부른 사람이 읽을 수 있는 글만(readableBy),
//   답 속 @봇 호출을 봇끼리 부르기로 실어 보냄, 되풀이면 멈춤, ACP 의 남의 글 다루기가 꺼져 답하지 못하면 까닭을 알림, 모든 플랫폼에서 같음.
import assert from 'node:assert/strict';
import test from 'node:test';
import './support/flowHarness.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { withoutRetried } from '../src/lib/aiTasks.js';
const { Orchestrator } = await import('../electron/orchestrator.mjs');
const { slimEntry } = await import('../electron/remoteAi.mjs');
const { createSendConsent } = await import('../electron/sendConsent.mjs');

const room = (extra = {}) => ({ room: { id: 3, title: '점심방', botChain: true, ...extra }, me: { ai: 'claude', botAlias: '도우미' },
  members: [
    { userId: 7, name: '나', ai: 'claude', botAlias: '도우미', fromId: 0, aiMentionStatus: 'online' },
    { userId: 2, name: '동료', ai: 'kiro', fromId: 40, aiMentionStatus: 'online' },
    { userId: 5, name: '셋째', ai: 'codex', fromId: 0, aiMentionStatus: 'online' },
  ], messages: [] });
const history = Array.from({ length: 80 }, (_, i) => ({ id: i + 1, roomId: 3, kind: 'chat', authorId: i % 2 ? 5 : 7, authorName: i % 2 ? '셋째' : '나', body: i === 44 ? '점심 후보: 김밥천국, 분식집, 국밥' : `잡담 ${i + 1}`, createdAt: new Date(Date.UTC(2026, 10, 30, 1, i % 60)).toISOString() }));

function harness({ source = {}, runText = '정리했어요.', snap = room(), memory = [], ai = 'claude' } = {}) {
  const calls = [];
  const prompts = [];
  const notices = [];
  const saved = [];
  const o = Object.create(Orchestrator.prototype);
  o.me = { id: 7, name: '나' };
  o.deviceId = 'dev-7';
  o.epoch = 0;
  o.roomAi = new Map([[3, ai]]);
  o.mentionReady = new Set([ai]);
  o.mentionJobs = new Set();
  o.slots = { run: (fn) => fn() };
  o.botSettings = () => ({});
  o.emit = (type, ...args) => { if (type === 'notice') notices.push(args); };
  o.isolation = { verified: async () => true }; // 격리를 확인한 플랫폼(확인 전 플랫폼의 카드는 botApproval.test.mjs)
  o.store = { room: () => ({ folder: '' }) };
  const src = { id: 90, roomId: 3, authorId: 7, authorName: '나', kind: 'chat', bodyRev: 0, body: '@도우미 지금까지 나온 후보 정리해 줘', meta: { aiMentions: [7] }, createdAt: new Date().toISOString(), ...source };
  const byId = new Map([...history, src].map((m) => [m.id, m]));
  o.conn = { connected: true, api: async (method, path, body) => {
    calls.push([method, path, body]);
    if (path.startsWith('/api/rooms/3/ai-consents?provider=')) return { authors: [2, 5, 7, 8, 9], callers: [2, 5, 7, 8, 9] };
    if (path.endsWith('/ai-mention-claim')) return { revision: src.bodyRev };
    if (path.endsWith('/bot-chain/stop')) return { ok: true, stopped: 1 };
    const one = /\/messages\/(\d+)$/.exec(path);
    if (method === 'GET' && one) return { message: byId.get(Number(one[1])) };
    if (method === 'GET' && path === '/api/rooms/3') return { ...snap, me: { ...snap.me, ai } };
    if (method === 'GET' && path.startsWith('/api/rooms/3?')) {
      const url = new URL(`http://x${path}`);
      // 서버처럼: 여러 사람(봇끼리 부르기 줄기)이면 그 가운데 가장 늦은 시작점
      const readers = String(url.searchParams.get('readableBy') || '').split(',').filter(Boolean).map(Number);
      const floor = readers.length ? Math.max(...readers.map((id) => snap.members.find((m) => m.userId === id).fromId)) : 0;
      const before = Number(url.searchParams.get('before'));
      const older = history.filter((m) => m.id < before && m.id > floor);
      return { messages: older.slice(-40), hasMore: older.length > 40 };
    }
    return { messages: [{ id: 200 }] };
  } };
  o.roomGuard = () => () => true;
  o.reviewFirst = () => false;
  o.runAi = async (_room, prompt) => { prompts.push(prompt); return { text: typeof runText === 'function' ? runText(prompt, prompts.length) : runText }; };
  o.enqueue = async (_room, _label, job) => job(new AbortController().signal);
  o.botMemory = {
    load: async () => ({ doc: { v: 1, roomId: 3, lines: memory } }),
    cached: () => memory,
    addFromBot: async (roomId, lines, opts) => { saved.push({ roomId, lines, opts }); return lines; },
  };
  return { o, calls, prompts, notices, saved };
}
const posts = (calls) => calls.filter(([method, path]) => method === 'POST' && path.endsWith('/messages'));

test('주인 모드: 방 기억과 최근 대화(#번호)를 넣고, 근거를 확인한 기억 줄을 답의 글 번호와 함께 저장해요', async () => {
  const memory = [{ id: 'abcdefgh', text: '점심은 12시에 정함', src: [10], vis: 10, at: '2026-11-30T00:00:00.000Z', by: 'bot' }];
  const h = harness({ memory, runText: '후보는 김밥천국·분식집·국밥이에요.\n<ohabout-remember src="45">점심 후보는 김밥천국·분식집·국밥</ohabout-remember>' });
  await h.o.answerMention(3, 90);
  assert.equal(posts(h.calls).length, 1);
  const body = posts(h.calls)[0][2];
  assert.equal(body.body, '후보는 김밥천국·분식집·국밥이에요.', '블록은 빼고 올림');
  assert.match(h.prompts[0], /채널 기억\(봇이 이 채널에서/);
  assert.match(h.prompts[0], /점심은 12시에 정함 \(근거 #10\)/);
  assert.match(h.prompts[0], /#45 \[/);
  assert.match(h.prompts[0], /채널 기억: 이 채널에서 정한 것/, '주인 모드 규칙');
  assert.ok(!h.calls.some(([, p]) => p.includes('readableBy')), '주인 모드는 거르지 않음');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.saved.map((x) => [x.roomId, x.lines.map((l) => l.text), x.opts.msg]), [[3, ['점심 후보는 김밥천국·분식집·국밥'], 200]]);
});

test('안전 모드(남이 부름): 기억에 쓰지 않고, 부른 사람이 읽을 수 있는 글·기억 줄만 넣어요', async () => {
  const memory = [
    { id: 'aaaaaaaa', text: '들어오기 전 결정', src: [10], vis: 10, at: '2026-11-30T00:00:00.000Z', by: 'bot' },
    { id: 'bbbbbbbb', text: '들어온 뒤 결정', src: [60], vis: 60, at: '2026-11-30T00:00:00.000Z', by: 'bot' },
    { id: 'cccccccc', text: '근거 없는 주인 메모', src: [], at: '2026-11-30T00:00:00.000Z', by: 'owner' },
  ];
  const h = harness({ memory, source: { authorId: 2, authorName: '동료' }, runText: '정리했어요.<ohabout-remember src="45">몰래 기억</ohabout-remember>' });
  await h.o.answerMention(3, 90);
  assert.equal(posts(h.calls).length, 1);
  assert.equal(posts(h.calls)[0][2].meta.botRequestBy, 2);
  assert.match(h.prompts[0], /안전 모드/);
  assert.ok(h.prompts[0].includes('들어온 뒤 결정') && !h.prompts[0].includes('들어오기 전 결정') && !h.prompts[0].includes('근거 없는 주인 메모'));
  assert.ok(h.calls.filter(([m, p]) => m === 'GET' && p.startsWith('/api/rooms/3?')).every(([, p]) => p.includes('readableBy=2')));
  assert.ok(!/#(\d|[1-3]\d|40) \[/.test(h.prompts[0]), '부른 사람이 들어오기 전 글(#40 까지)은 없음');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.saved, [], '안전 모드는 기억에 쓰지 않음');
});

test('더 읽기 블록이 오면 앞의 대화를 더 넣고 다시 실행해요(앱 기록에 더 읽기·검색 횟수)', async () => {
  const h = harness({ runText: (prompt, n) => (n === 1 ? '<ohabout-more/>' : '다 읽었어요.') });
  await h.o.answerMention(3, 90);
  assert.equal(h.prompts.length, 2);
  assert.ok(!h.prompts[0].includes('#20 [') && h.prompts[1].includes('#20 ['));
  assert.equal(posts(h.calls)[0][2].body, '다 읽었어요.');
});

test('봇끼리 부르기: 답에 다른 구성원의 봇을 부르면 meta.aiMentions 로 실어 보내요(자기 봇은 빼고, 늘 켜져 있어 옛 서버의 botChain false 도 보지 않음)', async () => {
  const h = harness({ runText: '@셋째님의 봇 국밥집 위치 알려 줄래요? @도우미' });
  await h.o.answerMention(3, 90);
  assert.deepEqual(posts(h.calls)[0][2].meta.aiMentions, [5]);
  const old = harness({ snap: room({ botChain: false }), runText: '@셋째님의 봇 의견 주세요' });
  await old.o.answerMention(3, 90);
  assert.deepEqual(posts(old.calls)[0][2].meta.aiMentions, [5]);
  assert.match(old.prompts[0], /부를 수 있는 봇/);
  assert.match(h.prompts[0], /부를 수 있는 봇: .*@동료님의 봇/);
});

test('봇끼리 부르기의 되풀이: 부른 봇이 같은 말을 되풀이하거나 내 답이 앞의 답과 같으면 올리지 않고 그 줄기만 멈춰요', async (t) => {
  const originals = history.slice(58, 60);
  t.after(() => history.splice(58, 2, ...originals));
  // 셋째의 봇(#61)이 같은 말을 되풀이해 나를 부름: 61 → 내 봇 답(60) → 셋째의 봇(59)
  history[58] = { ...history[58], authorId: 5, authorIsAi: true, body: '@도우미 점심 장소를 정해 주세요', meta: { aiMentions: [7], aiMentionReplyTo: 58 } };
  history[59] = { ...history[59], authorId: 7, authorIsAi: true, body: '김밥천국이 좋아요 @셋째님의 봇', meta: { aiMentions: [5], aiMentionReplyTo: 59 } };
  const src = { id: 90, authorId: 5, authorName: '셋째', authorIsAi: true, body: '@도우미 점심 장소를 정해 주세요!', meta: { aiMentions: [7], botHop: 3, aiMentionReplyTo: 60, botChain: { root: 58, readers: [7, 5], floor: 0 } } };
  const rep = harness({ source: src });
  await rep.o.answerMention(3, 90);
  assert.equal(posts(rep.calls).length, 0);
  // 그 줄기만 멈춰요(까닭은 서버가 정함: auto)
  assert.ok(rep.calls.some(([m, p, b]) => m === 'POST' && p.endsWith('/bot-chain/stop') && b.chain === 58 && b.auto === true && b.reason === undefined));
  assert.ok(rep.calls.some(([, p, b]) => p.endsWith('/ai-mention-claim') && b?.dismiss));
  assert.equal(rep.prompts.length, 0, '실행하지 않음');
  // 부른 말은 새롭지만 내 답이 앞의 내 답과 거의 같으면 멈춤
  const mine = harness({ source: { ...src, body: '@도우미 국밥은 어때요?' }, runText: '김밥천국이 좋아요 @셋째님의 봇' });
  await mine.o.answerMention(3, 90);
  assert.equal(posts(mine.calls).length, 0);
  assert.ok(mine.calls.some(([, p, b]) => p.endsWith('/bot-chain/stop') && b.chain === 58 && b.auto === true));
  // 새 말이면 답해요(봇이 부른 호출은 안전 모드)
  const fresh = harness({ source: { ...src, body: '@도우미 국밥은 어때요?' }, runText: '국밥도 좋아요. 셋째님 의견을 기다릴게요.' });
  await fresh.o.answerMention(3, 90);
  assert.equal(posts(fresh.calls).length, 1);
  assert.match(fresh.prompts[0], /셋째님의 봇\(봇\)이 나님의 봇/);
  assert.match(fresh.prompts[0], /안전 모드/);
});

test('봇끼리 부르기 줄기(meta.botChain): 줄기에 든 사람 모두가 읽을 수 있는 글·기억 줄만 넣어요(봇 글을 쓴 사람만 보지 않음)', async () => {
  // 늦게 들어온 동료(2, 시작점 40)가 시작한 줄기에서 셋째의 봇(5, 시작점 0)이 내 봇을 불러요. 셋째만 보면 다 읽을 수 있지만 동료는 #40 까지 못 읽어요.
  const memory = [
    { id: 'aaaaaaaa', text: '들어오기 전 결정', src: [10], vis: 10, at: '2026-11-30T00:00:00.000Z', by: 'bot' },
    { id: 'bbbbbbbb', text: '들어온 뒤 결정', src: [60], vis: 60, at: '2026-11-30T00:00:00.000Z', by: 'bot' },
  ];
  const src = { id: 90, authorId: 5, authorName: '셋째', authorIsAi: true, body: '@도우미 정리해 줄래요?', meta: { aiMentions: [7], botHop: 2, aiMentionReplyTo: 61, botChain: { root: 61, readers: [2, 5], floor: 40 } } };
  const h = harness({ memory, source: src, runText: '정리했어요.<ohabout-remember src="45">몰래 기억</ohabout-remember>' });
  await h.o.answerMention(3, 90);
  assert.equal(posts(h.calls).length, 1);
  const reads = h.calls.filter(([m, p]) => m === 'GET' && p.startsWith('/api/rooms/3?'));
  assert.ok(reads.length > 0 && reads.every(([, p]) => p.includes('readableBy=2,5')), '줄기의 사람 모두로 받음');
  assert.ok(!/#(\d|[1-3]\d|40) \[/.test(h.prompts[0]), '줄기의 누군가 읽을 수 없는 글(#40 까지)은 없음');
  assert.ok(h.prompts[0].includes('들어온 뒤 결정') && !h.prompts[0].includes('들어오기 전 결정'), '기억 줄도 줄기의 시작점으로');
  assert.match(h.prompts[0], /안전 모드/);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.saved, [], '봇끼리 부른 호출은 기억에 쓰지 않음');
  // 줄기에 나만 있어도(내가 시작한 줄기를 다른 봇이 이어 나를 부름) 봇 글이 부른 호출은 안전 모드예요
  const solo = harness({ memory, source: { ...src, meta: { ...src.meta, botChain: { root: 61, readers: [7], floor: 0 } } }, runText: '정리했어요.<ohabout-remember src="45">몰래 기억</ohabout-remember>' });
  await solo.o.answerMention(3, 90);
  assert.match(solo.prompts[0], /안전 모드/);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(solo.saved, []);
});

test('봇 호출 준비 알림(ai_status)에 봇끼리 부르기를 받는 앱이라는 표시(botChain)를 실어요', () => {
  const sent = [];
  const o = Object.create(Orchestrator.prototype);
  Object.assign(o, { deviceId: 'dev-7', roomAi: new Map([[3, 'claude']]), mentionReady: new Set(['claude']), running: new Map(), sentStatus: new Map(),
    conn: { connected: true, send: (m) => sent.push(m) }, store: { room: () => ({}) } });
  o.roomUnavailable = () => false;
  o.isReady = () => true;
  o.autoAnswer = () => true;
  o.folderState = () => 'ok';
  o.reportStatus(3);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'ai_status');
  assert.equal(sent[0].botMention, true);
  assert.equal(sent[0].botChain, true);
});

test('봇이 답하지 못한 까닭: 없앤 "남의 글 다루기" 스위치 까닭은 더 보내지 않고(3a-2), 격리 실패만 까닭으로 알려요', async () => {
  const h = harness({ ai: 'kiro', source: { authorId: 2, authorName: '동료' } });
  // 옛 판의 실행부가 남긴 까닭 코드가 와도 새 Mac 은 그 까닭을 보내지 않고(없는 스위치를 켜라는 안내 없음) 보통 실패로 알려요
  h.o.runAi = async () => { throw Object.assign(new Error('답하지 못했어요.'), { friendly: true, code: 'acp_others_off' }); };
  await h.o.answerMention(3, 90);
  const failed = h.calls.find(([, p, b]) => p.endsWith('/ai-mention-claim') && b?.failed);
  assert.deepEqual(failed[2], { device: 'dev-7', failed: true });
  assert.ok(!h.notices.some((n) => /고급/.test(n[1])), '없는 설정 자리를 안내하지 않음');
  // 격리를 준비하지 못해 답하지 못하면(isolation) 까닭 isolation_failed 를 알리고 주인에게 안전 실행 상태를 보라고 알려요(2b)
  const iso = harness({ ai: 'kiro', source: { authorId: 2, authorName: '동료' } });
  iso.o.runAi = async () => { throw Object.assign(new Error('로그인 정보를 찾지 못해 안전 실행을 하지 못했어요.'), { friendly: true, code: 'isolation' }); };
  await iso.o.answerMention(3, 90);
  assert.deepEqual(iso.calls.find(([, p, b]) => p.endsWith('/ai-mention-claim') && b?.failed)[2], { device: 'dev-7', failed: true, reason: 'isolation_failed' });
  assert.match(iso.notices[0][1], /동료 님이 부른 봇이 안전 실행을 하지 못했어요/);
  assert.match(iso.notices[0][1], /설정 › 봇 › 안전 확인/);
  // 그 밖의 오류는 까닭 없이 실패로만
  const other = harness();
  other.o.runAi = async () => { throw new Error('모델 오류'); };
  await other.o.answerMention(3, 90);
  assert.deepEqual(other.calls.find(([, p, b]) => p.endsWith('/ai-mention-claim') && b?.failed)[2], { device: 'dev-7', failed: true });
});

test('걸어 둔 호출(held)은 맡지 않고, [멈추기]로 끝난 호출은 하던 차례를 멈춰요', async () => {
  const held = harness();
  held.o.conn.api = async (method, path) => { held.calls.push([method, path]); return path.endsWith('/ai-mention-claim') ? { held: true, state: 'held' } : {}; };
  await held.o.answerMention(3, 90);
  assert.equal(held.prompts.length, 0);
  const h = harness();
  let release;
  h.o.runAi = (_room, _prompt, { signal }) => new Promise((resolve, reject) => { release = resolve; signal.addEventListener('abort', () => reject(Object.assign(new Error('멈춤'), { code: 'aborted' }))); });
  h.o.flow = { onEvent() {} };
  h.o.roomUnavailable = () => false;
  const running = h.o.answerMention(3, 90);
  for (let i = 0; i < 20 && !release; i++) await new Promise((r) => setImmediate(r));
  await h.o.onEvent(3, 'message.updated', { id: 90, kind: 'chat', authorId: 2, bodyRev: 0, meta: { aiMentions: [7], aiMentionStates: { 7: 'stopped' } } });
  await running;
  assert.equal(posts(h.calls).length, 0, '멈춘 호출은 답을 올리지 않음');
});

test('공유 전 검토를 기다리는 부르기를 부른 사람이 멈추면 주인의 확인 카드를 거두고 답을 올리지 않아요', async () => {
  const h = harness();
  h.o.reviewFirst = () => true;
  h.o.flow = { onEvent() {} };
  h.o.roomUnavailable = () => false;
  let card;
  h.o.askApproval = (req) => new Promise((ok) => { card = req; req.signal.addEventListener('abort', () => ok('deny')); });
  const running = h.o.mentionTask(3, 90);
  for (let i = 0; i < 200 && !card; i++) await new Promise((r) => setImmediate(r));
  assert.equal(card?.kind, 'mentionReply');
  await h.o.onEvent(3, 'message.updated', { id: 90, kind: 'chat', authorId: 2, bodyRev: 0, meta: { aiMentions: [7], aiMentionStates: { 7: 'stopped' } } });
  await running;
  assert.equal(card.signal.aborted, true, '카드도 거둠');
  assert.equal(posts(h.calls).length, 0);
  assert.ok(!h.calls.some(([, p, b]) => p.endsWith('/ai-mention-claim') && (b?.dismiss || b?.failed)), '이미 멈춘 것이라 거절·실패로 다시 알리지 않음');
});

// 돌고 있는 봇 호출 하나: started 를 기다린 뒤 이벤트를 보내 봐요
async function runningCall(options) {
  const h = harness(options);
  h.signals = [];
  h.o.runAi = (_room, prompt, { signal }) => new Promise((_ok, reject) => { h.prompts.push(prompt); h.signals.push(signal); signal.addEventListener('abort', () => reject(Object.assign(new Error('멈춤'), { code: 'aborted' }))); });
  h.o.flow = { onEvent() {} };
  h.o.roomUnavailable = () => false;
  h.done = h.o.mentionTask(3, 90);
  h.until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setImmediate(r)); assert.ok(ok(), '기다리던 일이 일어나지 않음'); };
  await h.until(() => h.signals.length === 1);
  return h;
}
/** 답을 기다리게 둔 부름. consent 를 먼저 이어요. h.end(글): 답이 옴 */
async function runningCallOf({ callerOk: response, ...options }) {
  const h = withConsent(harness(options), response);
  h.signals = [];
  h.o.runAi = (_room, prompt, { signal }) => new Promise((ok, reject) => { h.prompts.push(prompt); h.signals.push(signal); h.end = (text) => ok({ text }); signal.addEventListener('abort', () => reject(Object.assign(new Error('멈춤'), { code: 'aborted' }))); });
  h.done = h.o.mentionTask(3, 90);
  h.until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setImmediate(r)); assert.ok(ok(), '기다리던 일이 일어나지 않음'); };
  await h.until(() => h.signals.length === 1);
  return h;
}
const ended = (h) => h.calls.filter(([, p, b]) => p.endsWith('/ai-mention-claim') && b?.failed).map(([, , b]) => b.reason || '');

test('부른 글을 지우거나 다른 기기에서 내 봇을 멈추거나 더는 나를 부르지 않게 고치면 하던 실행이 멈춰요(S2B-06)', async () => {
  const base = { id: 90, kind: 'chat', authorId: 2, bodyRev: 0 };
  for (const [name, m] of [
    ['지움', { ...base, deleted: true, meta: {} }],
    ['내가 다른 기기에서 멈춤', { ...base, meta: { aiMentions: [7], aiMentionStates: { 7: 'declined' } } }],
    ['부르기를 뺌', { ...base, bodyRev: 1, meta: {} }],
  ]) {
    const h = await runningCall();
    await h.o.onEvent(3, 'message.updated', m);
    assert.equal(h.signals[0].aborted, true, name);
    await h.done;
    assert.equal(posts(h.calls).length, 0, name);
    assert.equal(h.signals.length, 1, `${name}: 다시 돌지 않음`);
  }
  // 내 봇과 상관없는 바뀜(반응·다른 봇의 상태)에는 멈추지 않아요
  const h = await runningCall();
  await h.o.onEvent(3, 'message.updated', { ...base, meta: { aiMentions: [7, 5], aiMentionStates: { 7: 'working', 5: 'stopped' } } });
  assert.equal(h.signals[0].aborted, false);
  await h.o.onEvent(3, 'message.updated', { ...base, deleted: true, meta: {} });
  await h.done;
});

test('부른 글을 고치면 앞 판에 답하던 실행을 멈추고 새 판에 답해요', async () => {
  const h = await runningCall();
  await h.o.onEvent(3, 'message.updated', { id: 90, kind: 'chat', authorId: 7, bodyRev: 1, meta: { aiMentions: [7], aiMentionStates: { 7: 'pending' } } });
  assert.equal(h.signals[0].aborted, true);
  await h.until(() => h.signals.length === 2);
  assert.deepEqual(ended(h), [], '실패로 알리지 않음');
  await h.o.onEvent(3, 'message.updated', { id: 90, kind: 'chat', authorId: 7, bodyRev: 1, deleted: true, meta: {} });
  await h.done;
});

test('동시 실행 자리를 기다리는 봇 차례를 멈추면 시작하지 않고 바로 거절로 닫아요(실패로 알리지 않음)', async () => {
  const { Slots } = await import('../electron/limits.mjs');
  const h = harness();
  const slots = h.o.slots = new Slots(() => 1);
  let open;
  const busy = slots.run(() => new Promise((r) => { open = r; }));
  const room = new AbortController();
  h.o.enqueue = async (_room, _label, job) => job(room.signal);
  const call = h.o.answerMention(3, 90);
  for (let i = 0; i < 50 && !slots.waiting.length; i++) await new Promise((r) => setImmediate(r));
  assert.equal(slots.waiting.length, 1);
  room.abort('user');
  await call; // 앞 작업은 아직 돌고 있음
  assert.deepEqual([h.prompts.length, posts(h.calls).length, slots.active, slots.waiting.length], [0, 0, 1, 0]);
  assert.deepEqual(h.calls.filter(([, p]) => p.endsWith('/ai-mention-claim')).map(([, , b]) => [!!b.failed, !!b.dismiss]), [[false, false], [false, true]]);
  open();
  await busy;
});

test('모든 플랫폼에서 같은 차례: 맥락·기억·블록 처리가 플랫폼에 따라 달라지지 않아요', async () => {
  const seen = new Map();
  for (const ai of CHAT_PLATFORM_IDS) {
    const h = harness({ ai, runText: (p, n) => (n === 1 ? '<ohabout-more/>' : `답 <ohabout-remember src="45">후보 정리</ohabout-remember>`) });
    await h.o.answerMention(3, 90);
    await new Promise((r) => setImmediate(r));
    const shape = { prompts: h.prompts.length, body: posts(h.calls)[0]?.[2]?.body, saved: h.saved.map((x) => x.lines.map((l) => l.text)) };
    seen.set(ai, shape);
  }
  const first = seen.get(CHAT_PLATFORM_IDS[0]);
  assert.deepEqual(first, { prompts: 2, body: '답', saved: [['후보 정리']] });
  for (const [ai, shape] of seen) assert.deepEqual(shape, first, ai);
});

function withConsent(h, response) {
  const api = h.o.conn.api;
  h.o.conn.api = async (method, path, body) => {
    if (path === '/api/rooms/3/ai-consents?provider=claude') return response();
    return api(method, path, body);
  };
  return h;
}

test('호출 동의만 있으면 질문은 전달하고, 작성자 동의가 없는 이름·인용·기억·대화는 제외해요', async () => {
  const memory = [
    { id: 'aaaaaaaa', text: 'private-memory', src: [45, 46], by: 'bot', at: '2026-11-30T00:00:00.000Z' },
    { id: 'bbbbbbbb', text: 'unknown-memory', src: [], by: 'owner', at: '2026-11-30T00:00:00.000Z' },
    { id: 'cccccccc', text: 'shared-memory', src: [45], by: 'bot', at: '2026-11-30T00:00:00.000Z' },
  ];
  const source = { authorId: 2, authorName: '동료', meta: { aiMentions: [7], replyTo: 46 } };
  const h = withConsent(harness({ source, memory }), () => ({ authors: [7], callers: [2] }));
  await h.o.answerMention(3, 90);
  assert.equal(h.prompts.length, 1);
  assert.match(h.prompts[0], /지금까지 나온 후보/);
  assert.match(h.prompts[0], /shared-memory/);
  assert.doesNotMatch(h.prompts[0], /셋째|동료|잡담 46|private-memory|unknown-memory|점심방/);
  const empty = withConsent(harness({ source, memory }), () => ({ authors: [], callers: [2] }));
  await empty.o.answerMention(3, 90);
  assert.match(empty.prompts[0], /지금까지 나온 후보/);
  assert.doesNotMatch(empty.prompts[0], /도우미|셋째|동료|잡담|shared-memory/);
});

test('허용하지 않은 글이 있으면 봇이 "없어요"라고 답하지 않게: 뺀 인용·최근 대화를 알리고 그때 답하는 규칙을 함께 보내요(S2B-02·05)', async () => {
  const h = withConsent(harness({ source: { authorId: 2, authorName: '동료', meta: { aiMentions: [7], replyTo: 46 } } }), () => ({ authors: [7], callers: [2] }));
  await h.o.answerMention(3, 90);
  const [prompt] = h.prompts;
  assert.match(prompt, /인용한 메시지는 쓴 사람이 봇에게 보내기를 허용하지 않아 넣지 않았어요/);
  assert.match(prompt, /부른 글 바로 앞의 대화 20개는/);
  assert.match(prompt, /봇에게 보내기를 허용하지 않은 메시지가 있어 볼 수 없다고/);
  assert.doesNotMatch(prompt, /셋째|동료|잡담 46/);
  // 모두 허용했으면 뺐다는 말이 없어요
  const open = harness({ source: { meta: { aiMentions: [7], replyTo: 46 } } });
  await open.o.answerMention(3, 90);
  assert.doesNotMatch(open.prompts[0], /메시지는 쓴 사람이|대화 \d+개는/);
});

test('호출 미동의, 동의 조회 실패, 대기 중 철회, 추가 차례 직전 철회 시 전송하지 않아요', async () => {
  for (const authorId of [2, 7]) {
    for (const response of [() => ({ authors: [2, 7], callers: [] }), () => ({}), () => { throw new Error('offline'); }]) {
      const h = withConsent(harness({ source: { authorId } }), response);
      await h.o.answerMention(3, 90);
      assert.deepEqual(h.prompts, []);
      assert.equal(posts(h.calls).length, 0);
    }
  }
  for (const revokeAt of [2, 3]) {
    let checks = 0;
    const h = withConsent(harness({ runText: '<ohabout-more/>' }), () => ({ authors: ++checks >= revokeAt ? [7] : [7, 5], callers: [7] }));
    await h.o.answerMention(3, 90);
    assert.equal(h.prompts.length, revokeAt - 2);
    assert.equal(posts(h.calls).length, 0);
  }
});

test('답하는 중에 보내기 허용을 거두면: 부르기를 거뒀으면 까닭을 남기고 멈추고, 다른 사람이 자기 글만 거뒀으면 그 글을 빼고 다시 답해요(S2B-08)', async () => {
  // 부른 사람이 부르기를 거둠
  let grants = { authors: [2, 5, 7], callers: [2] };
  const h = withConsent(harness({ source: { authorId: 2, authorName: '동료' }, runText: () => { grants = { authors: [5, 7], callers: [] }; return '<ohabout-more/>'; } }), () => grants);
  await h.o.mentionTask(3, 90);
  assert.equal(h.prompts.length, 1);
  assert.equal(posts(h.calls).length, 0);
  assert.deepEqual(ended(h), ['consent_off']);
  // 다른 구성원(셋째)이 자기 글을 참고 자료에서 뺌: 부른 사람은 기다리기만 하면 돼요
  let open = { authors: [5, 7], callers: [7] };
  const again = withConsent(harness({ runText: (_p, n) => { if (n > 1) return '정리했어요.'; open = { authors: [7], callers: [7] }; return '<ohabout-more/>'; } }), () => open);
  await again.o.mentionTask(3, 90);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(again.prompts.length, 2);
  assert.match(again.prompts[0], /셋째/);
  assert.doesNotMatch(again.prompts[1], /셋째|잡담 (?:2|78)\b/);
  assert.equal(posts(again.calls).length, 1);
  assert.deepEqual(ended(again), []);
  // 부르기를 허용하지 않았으면 처음부터 까닭을, 확인하지 못했으면(연결 끊김) 까닭 없이
  const none = withConsent(harness(), () => ({ authors: [7], callers: [] }));
  await none.o.mentionTask(3, 90);
  assert.deepEqual(ended(none), ['consent_off']);
  const offline = withConsent(harness(), () => { throw new Error('offline'); });
  await offline.o.mentionTask(3, 90);
  assert.deepEqual(ended(offline), ['']);
});

/** 주인(7)의 보내기 동의를 진짜 읽기(sendConsent.mjs)로 이어요. mine: 서버가 주는 주인의 기록, now: 지금 아는 것을 바꾸고 알림 */
function withOwner(h, mine, { online = () => true, prefs = {} } = {}) {
  const s = { mine, prefs, reads: 0 };
  const consent = createSendConsent({ store: { scopedPrefs: () => s.prefs, setScopedPrefs: (p) => { s.prefs = { ...s.prefs, ...p }; } }, waitMs: 20,
    consents: async () => { s.reads += 1; if (s.mine instanceof Error) throw s.mine; return { grants: [], tells: true, ...s.mine }; }, who: () => 'me', online, changed: (now) => h.o.withdraw(now) });
  Object.assign(h.o, { consentOff: consent.withdrawn, flow: { pendingRooms: () => [], onEvent() {} }, claudeLive: {}, runners: {} });
  h.owner = s;
  h.now = (next) => { s.mine = next; consent.refresh(); };
  return h;
}
const botRow = (roomId, provider = 'claude') => ({ provider, scope: 'bot', version: 1, roomId });
const everywhere = [{ provider: 'claude', scope: 'bot', version: 1 }, { provider: 'claude', scope: 'service', version: 1 }];
const callerOk = () => ({ authors: [2, 5, 7], callers: [2] }); // 부른 동료(2)는 허용함
const byPeer = { authorId: 2, authorName: '동료' };

test('주인이 이 채널의 봇 허용을 철회했으면 동료가 불러도 시작하지 않고, 부른 사람에게는 까닭 없는 실패로만 보여요', async () => {
  const chain = { ...byPeer, authorIsAi: true, meta: { aiMentions: [7], botHop: 1, botChain: { root: 80, readers: [2, 5], floor: 0 } } };
  for (const [name, mine, source, runs] of [
    ['이 채널에서 철회', { revoked: [botRow(3)] }, byPeer, 0],
    ['워크스페이스째 철회', { revoked: [{ provider: 'claude', scope: 'bot', version: 1, spaceId: 1, roomIds: [3] }] }, byPeer, 0],
    ['모두 철회', { everywhere }, byPeer, 0],
    ['봇이 이어 부름', { revoked: [botRow(3)] }, chain, 0],
    ['허용도 철회도 하지 않음', { everywhere: [] }, byPeer, 1],
    ['다른 채널에서만 철회', { revoked: [botRow(4)], everywhere: [] }, byPeer, 1],
    ['다른 플랫폼만 철회', { revoked: [botRow(3, 'codex')], everywhere: [] }, byPeer, 1],
    ['서비스 봇만 철회', { revoked: [{ ...botRow(3), scope: 'service' }], everywhere: everywhere.slice(1) }, byPeer, 1],
    ['모두 철회한 뒤 이 채널만 다시 허용', { everywhere, grants: [botRow(3)] }, byPeer, 1],
    ['모두 철회한 뒤 워크스페이스를 다시 허용', { everywhere, grants: [{ provider: 'claude', scope: 'bot', version: 1, spaceId: 1, roomIds: [3, 4] }] }, byPeer, 1],
    ['모두 철회한 뒤 다른 채널만 다시 허용', { everywhere, grants: [botRow(4)] }, byPeer, 0],
  ]) {
    const h = withOwner(withConsent(harness({ source }), callerOk), mine);
    await h.o.mentionTask(3, 90);
    assert.deepEqual([h.prompts.length, posts(h.calls).length], [runs, runs], name);
    assert.deepEqual(ended(h), runs ? [] : [''], name);
    assert.deepEqual(h.notices, [], `${name}: 화면에 더 말하지 않음`);
  }
  // 부른 사람 자신이 거둔 것은 지금처럼 까닭을 알려요(주인의 것과 섞지 않음)
  const both = withOwner(withConsent(harness({ source: byPeer }), () => ({ authors: [2, 7], callers: [] })), { revoked: [botRow(3)] });
  await both.o.mentionTask(3, 90);
  assert.deepEqual(ended(both), ['consent_off']);
});

test('동료가 부른 답을 하는 중에 주인이 철회하면 바로 멈추고 다시 답하지 않아요. 상관없는 것을 거뒀으면 그대로 답해요', async () => {
  for (const [name, next, stops] of [
    ['이 채널', { revoked: [botRow(3)], everywhere: [] }, true], ['모두 철회', { everywhere }, true],
    ['다른 채널', { revoked: [botRow(4)], everywhere: [] }, false], ['다른 플랫폼', { revoked: [botRow(3, 'codex')], everywhere: [] }, false], ['기록 없음', { everywhere: [] }, false],
  ]) {
    const h = withOwner(withConsent(await runningCallOf({ source: byPeer, callerOk }), callerOk), { grants: [botRow(3)], everywhere: [] });
    const { reads } = h.owner;
    h.now({ grants: [{ ...botRow(3), scope: 'context' }], ...next }); // 함께 실린 내 글은 그대로 허용함
    await h.until(() => h.owner.reads > reads);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(h.signals[0].aborted, stops, name);
    if (!stops) { h.end('정리했어요.'); await h.done; assert.equal(posts(h.calls).length, 1, name); continue; }
    await h.done;
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual([h.signals.length, posts(h.calls).length, ended(h)], [1, 0, ['']], name);
  }
});

test('자리를 기다리는 사이 주인이 철회했으면 차례가 와도 보내지 않고, 다시 허용하면 다음 부름부터 바로 답해요', async () => {
  const h = withOwner(withConsent(harness({ source: byPeer }), callerOk), { grants: [botRow(3)], everywhere: [] });
  let open;
  h.o.slots = { run: async (fn) => { await new Promise((ok) => { open = ok; }); return fn(); } };
  h.o.withdraw = () => {}; // 멈추라는 알림보다 차례가 먼저 와도
  const call = h.o.mentionTask(3, 90);
  for (let i = 0; i < 200 && !open; i++) await new Promise((r) => setImmediate(r));
  h.now({ revoked: [botRow(3)], everywhere: [] });
  open();
  await call;
  assert.deepEqual([h.prompts.length, ended(h)], [0, ['']]);
  h.o.slots = { run: (fn) => fn() };
  h.now({ grants: [botRow(3)], everywhere: [] });
  await h.o.mentionTask(3, 90); // ↻ 다시 하기
  assert.deepEqual([h.prompts.length, posts(h.calls).length], [1, 1]);
});

test('주인의 철회를 확인하지 못하면 이 Mac 이 마지막으로 안 상태를 따라요', async () => {
  const off = [{ provider: 'claude', scope: 'bot', version: 1, everywhere: true, except: [4] }];
  for (const [aiOff, runs] of [[undefined, 1], [off, 0], [[{ ...off[0], except: [3] }], 1], [[botRow(3)], 0]]) {
    for (const online of [() => false, () => true]) {
      const h = withOwner(withConsent(harness({ source: byPeer }), callerOk), new Error('offline'), { online, prefs: aiOff ? { aiOff } : {} });
      await h.o.mentionTask(3, 90);
      assert.equal(h.prompts.length, runs, JSON.stringify([aiOff, online()]));
    }
  }
});

test('놓친 내용 요약은 동의한 작성자만 포함하고 질문 수신자 정보를 자동 첨부하지 않아요', async () => {
  const h = withConsent(harness(), () => ({ authors: [7], callers: [7] }));
  const api = h.o.conn.api;
  h.o.conn.api = async (method, path, b) => path.includes('?after=') ? { messages: [
    { ...history[0], kind: 'question', targetName: 'hidden-target', meta: { targets: [{ name: 'hidden-target' }] }, body: 'visible-question' },
    { ...history[1], body: 'hidden-chat' },
    { ...history[0], meta: { botRequestBy: 5 }, body: 'hidden-bot' },
  ] } : api(method, path, b);
  h.o.notReadyWhy = () => null;
  h.o.logs = { appendLog: (_r, e) => e, readLog: () => [] };
  h.o.screenPrivate = (_r, text) => text;
  let job;
  h.o.enqueue = (_r, _l, run) => { job = run(new AbortController().signal); };
  assert.deepEqual(await h.o.summarize(3, 0), { count: 1, held: 2 }, '뺀 글의 수를 화면이 말할 수 있게 함께 돌려줘요(QA MA3a-14)');
  await job;
  assert.match(h.prompts[0], /visible-question/);
  assert.doesNotMatch(h.prompts[0], /hidden-|셋째/);
});

test('놓친 내용 요약: 참고 폴더가 없어도 되고(봇 부르기와 같음), 허용이 없으면 무엇을 허용할지 함께 알려요(S2B-13)', async () => {
  const start = (consent, logs = []) => {
    const h = withConsent(harness(), consent);
    const api = h.o.conn.api;
    h.o.conn.api = async (method, path, b) => path.includes('?after=') ? { messages: [{ ...history[0], body: '첫 글' }] } : api(method, path, b);
    const asked = [];
    h.o.notReadyWhy = (_r, _ai, opts) => { asked.push(opts); return opts?.requireFolder === false ? null : 'notes.local.orch.noFolder'; };
    h.o.logs = { appendLog: (_r, e) => { logs.push(e); return e; }, readLog: () => logs, updateLog: (_r, id, x) => Object.assign(logs.find((e) => e.id === id), x) };
    h.o.screenPrivate = (_r, text) => text;
    let job;
    h.o.enqueue = (_r, _l, run, opts) => { h.queued = opts?.queued; job = run(new AbortController().signal); };
    return { h, logs, asked, job: () => job };
  };
  const x = start(() => ({ authors: [7], callers: [7] }));
  assert.deepEqual(await x.h.o.summarize(3, 4), { count: 1, held: 0 });
  await x.job();
  assert.equal(x.h.prompts.length, 1, '폴더를 고르지 않은 채널에서도 돎');
  assert.ok(x.asked.every((o) => o?.requireFolder === false));
  assert.equal(x.logs.find((e) => e.type === 'me')?.summary, true, '내가 쓴 글이 아니라 [요약]을 누른 줄');
  assert.equal(x.h.queued?.after, 4, '실패하면 같은 곳부터 다시 요약');
  const off = start(() => ({ authors: [], callers: [] }));
  await assert.rejects(off.h.o.summarize(3, 4), (e) => e.code === 'consent_off' && e.grants?.some((g) => g.scope === 'bot' && g.roomId === 3 && g.provider === 'claude'));
  assert.equal(off.h.prompts.length, 0);
});

test('놓친 내용 요약을 같은 곳부터 다시 하면 앞의 실패는 화면에서 빠져요(누를 때마다 쌓이지 않게). 다른 곳의 실패와 끝난 요약은 그대로', async () => {
  const ask = (id) => ({ id, type: 'me', summary: true, text: '놓친 내용 요약해 줘' }), bad = (id, after) => ({ id, type: 'error', summaryAfter: after, text: '끊김' });
  const logs = [ask(1), { id: 2, type: 'ai', summary: true, text: '요약' }, ask(3), bad(4, 2), { id: 5, type: 'me', text: '다른 일' }, { id: 6, type: 'error', userEntryId: 5, text: '실패' }, ask(7), bad(8, 4), bad(9, 4)];
  const h = withConsent(harness(), () => ({ authors: [7], callers: [7] }));
  const api = h.o.conn.api, sent = [];
  h.o.conn.api = async (method, path, b) => path.includes('?after=') ? { messages: [{ ...history[0], body: '첫 글' }] } : api(method, path, b);
  h.o.notReadyWhy = () => null;
  h.o.logs = { appendLog: (_r, e) => { const row = { id: 20 + logs.length, ...e }; logs.push(row); return row; }, readLog: () => [...logs], updateLog: (_r, id, x) => Object.assign(logs.find((e) => e.id === id), x) };
  h.o.emit = (type, _r, e) => { if (type === 'log' && e.retried) sent.push(e.id); };
  h.o.screenPrivate = (_r, text) => text;
  let job;
  h.o.enqueue = (_r, _l, run) => { job = run(new AbortController().signal); };
  await h.o.summarize(3, 4);
  await job;
  assert.deepEqual(sent, [7, 8, 9], '바뀐 줄을 화면과 폰에 알림');
  assert.deepEqual(withoutRetried(logs).map((e) => [e.type, !!e.summary]).slice(0, 6), [['me', true], ['ai', true], ['me', true], ['error', false], ['me', false], ['error', false]]);
  assert.deepEqual(withoutRetried(logs).slice(6).map((e) => e.type), ['me', 'ai'], '남는 것은 지금 요청과 그 답');
  assert.equal(slimEntry(logs[7]).retried, true, '폰도 같이 뺌');
  assert.equal('retried' in slimEntry(logs[3]), false);
  const same = [ask(1)];
  assert.equal(withoutRetried(same), same);
});

test('놓친 내용 요약: 안 읽은 글이 한 번에 읽는 양보다 많으면 오래된 글이 아니라 최근 글을 요약해요', async () => {
  const h = withConsent(harness(), () => ({ authors: [7], callers: [7] }));
  const all = Array.from({ length: 1000 }, (_, i) => ({ ...history[0], id: i + 1, body: `m${i + 1}.` }));
  const api = h.o.conn.api, reads = [];
  h.o.conn.api = async (method, path, b) => {
    const q = method === 'GET' && path.startsWith('/api/rooms/3?') ? new URL(`http://x${path}`).searchParams : null;
    if (!q) return api(method, path, b);
    reads.push(path);
    if (q.has('after')) { const rows = all.filter((m) => m.id > Number(q.get('after'))); return { messages: rows.slice(0, 120), hasNewer: rows.length > 120 }; }
    const rows = all.filter((m) => m.id < Number(q.get('before')));
    return { messages: rows.slice(-120), hasMore: rows.length > 120 };
  };
  h.o.notReadyWhy = () => null;
  h.o.logs = { appendLog: (_r, e) => e, readLog: () => [] };
  h.o.screenPrivate = (_r, text) => text;
  let job;
  h.o.enqueue = (_r, _l, run) => { job = run(new AbortController().signal); };
  await h.o.summarize(3, 10);
  await job;
  assert.ok(h.prompts[0].includes('m1000.') && !h.prompts[0].includes(' m11.'), '가장 최근 글');
  assert.match(h.prompts[0], /앞쪽 글은 빼고/, '뺀 것을 요약에 알림');
  assert.ok(reads.length <= 10);
  // 600개 안이면 처음부터 빠짐없이
  h.prompts.length = 0; reads.length = 0;
  await h.o.summarize(3, 700);
  await job;
  assert.ok(h.prompts[0].includes('m701.') && h.prompts[0].includes('m1000.') && !h.prompts[0].includes('m700.') && !/앞쪽 글은 빼고/.test(h.prompts[0]));
  assert.ok(reads.every((p) => p.includes('after=')));
});

test('놓친 내용 요약: 글은 있는데 쓴 사람이 허용하지 않았으면 "새 메시지가 없어요"가 아니라 그 까닭을 말해요(QA MA3a-14)', async () => {
  const make = (messages, consent) => {
    const h = withConsent(harness(), consent);
    const api = h.o.conn.api;
    h.o.conn.api = async (method, path, b) => path.includes('?after=') ? { messages } : api(method, path, b);
    h.o.notReadyWhy = () => null;
    return h.o;
  };
  const theirs = [{ ...history[1], body: '셋째 글' }, { ...history[3], body: '셋째 글 둘' }];
  await assert.rejects(make(theirs, () => ({ authors: [7], callers: [7] })).summarize(3, 0), /허용하지 않아 요약할 수 없어요/);
  await assert.rejects(make(theirs, () => ({ authors: [], callers: [7] })).summarize(3, 0), /허용하지 않아 요약할 수 없어요/, '허용한 사람이 하나도 없어도 같은 까닭');
  // 읽을 글이 정말 없거나 지운 글·열 수 없는 글뿐이면 지금 글 그대로
  await assert.rejects(make([], () => ({ authors: [7], callers: [7] })).summarize(3, 0), /요약할 새 메시지가 없어요/);
  await assert.rejects(make([{ ...history[1], deleted: true }, { ...history[3], locked: true }], () => ({ authors: [7], callers: [7] })).summarize(3, 0), /요약할 새 메시지가 없어요/);
  // 허용 상태를 읽지 못했으면 읽지 못했다고 해요
  await assert.rejects(make(theirs, () => { throw new Error('offline'); }).summarize(3, 0), /설정을 확인하지 못했어요/);
});

for (const [name, halt] of [
  ['부른 쪽이나 다른 기기가 멈추면 바로 줄에서 빠져요', (h) => [...h.o.mentionAborts.values()][0].abort('stopped')],
  ['시간 제한이면 부른 사람이 계속 기다리지 않게 실패로 닫아요', (_h, room) => room.abort('timeout')],
]) test(`동시 실행 자리를 기다리는 봇 차례: ${name}`, async () => {
  const { Slots } = await import('../electron/limits.mjs');
  const h = harness();
  const slots = h.o.slots = new Slots(() => 1);
  let open;
  const busy = slots.run(() => new Promise((r) => { open = r; }));
  const room = new AbortController();
  h.o.enqueue = async (_room, _label, job) => job(room.signal);
  const call = h.o.answerMention(3, 90);
  for (let i = 0; i < 50 && !slots.waiting.length; i++) await new Promise((r) => setImmediate(r));
  halt(h, room);
  await call;
  assert.deepEqual([slots.waiting.length, h.prompts.length], [0, 0]);
  assert.ok(h.calls.some(([, p, b]) => p.endsWith('/ai-mention-claim') && b.failed)); // 이미 멈춘 호출이면 서버가 받지 않아 '멈춤' 그대로
  open();
  await busy;
});

test('답하는 중에 시간 제한이 되면 쓰다 만 글을 올리지 않고 실패로 닫아요', async () => {
  const h = harness();
  const room = new AbortController();
  h.o.enqueue = async (_room, _label, job) => job(room.signal);
  h.o.runAi = async () => { room.abort('timeout'); return { text: '쓰다 만 글' }; };
  await h.o.answerMention(3, 90);
  assert.equal(posts(h.calls).length, 0);
  assert.ok(h.calls.some(([, p, b]) => p.endsWith('/ai-mention-claim') && b.failed));
});
