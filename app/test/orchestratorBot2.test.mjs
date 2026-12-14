// 봇 호출 2a단계의 조정부(orchestrator.answerMention → botTurn) 시험(docs/features.md "봇"):
//   주인 모드는 방 기억을 넣고 기억한 줄을 답의 글 번호와 함께 저장, 안전 모드는 기억을 쓰지 않고 부른 사람이 읽을 수 있는 글만(readableBy),
//   답 속 @봇 호출을 봇끼리 부르기로 실어 보냄, 되풀이면 멈춤, ACP 의 남의 글 다루기가 꺼져 답하지 못하면 까닭을 알림, 모든 플랫폼에서 같음.
import assert from 'node:assert/strict';
import test from 'node:test';
import './support/flowHarness.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
const { Orchestrator } = await import('../electron/orchestrator.mjs');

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

test('봇끼리 부르기: 답에 다른 구성원의 봇을 부르면 meta.aiMentions 로 실어 보내요(자기 봇·남이 부르기 끈 봇은 빼고, 대화 설정을 끄면 싣지 않음)', async () => {
  const h = harness({ runText: '@셋째님의 봇 국밥집 위치 알려 줄래요? @도우미' });
  await h.o.answerMention(3, 90);
  assert.deepEqual(posts(h.calls)[0][2].meta.aiMentions, [5]);
  const off = harness({ snap: room({ botChain: false }), runText: '@셋째님의 봇 의견 주세요' });
  await off.o.answerMention(3, 90);
  assert.equal(posts(off.calls)[0][2].meta.aiMentions, undefined);
  assert.ok(!off.prompts[0].includes('부를 수 있는 봇'), '끈 대화에서는 부르는 방법을 알리지 않음');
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
  assert.match(iso.notices[0][1], /동료님이 부른 봇이 안전 실행을 하지 못했어요/);
  assert.match(iso.notices[0][1], /설정 › 봇 › 안전 실행 상태/);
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

test('놓친 내용 요약은 동의한 작성자만 포함하고 질문 수신자 정보를 자동 첨부하지 않아요', async () => {
  const h = withConsent(harness(), () => ({ authors: [7], callers: [7] }));
  const api = h.o.conn.api;
  h.o.conn.api = async (method, path, b) => path.includes('?after=') ? { messages: [
    { ...history[0], kind: 'question', targetName: 'hidden-target', meta: { targets: [{ name: 'hidden-target' }] }, body: 'visible-question' },
    { ...history[1], body: 'hidden-chat' },
    { ...history[0], meta: { botRequestBy: 5 }, body: 'hidden-bot' },
  ] } : api(method, path, b);
  h.o.notReadyWhy = () => null;
  h.o.logs = { appendLog: (_r, e) => e };
  h.o.screenPrivate = (_r, text) => text;
  let job;
  h.o.enqueue = (_r, _l, run) => { job = run(new AbortController().signal); };
  assert.deepEqual(await h.o.summarize(3, 0), { count: 1 });
  await job;
  assert.match(h.prompts[0], /visible-question/);
  assert.doesNotMatch(h.prompts[0], /hidden-|셋째/);
});
