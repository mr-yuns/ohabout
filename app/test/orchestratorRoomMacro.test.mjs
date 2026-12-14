// 채널 봇의 에이전트 매크로(meta.roomMacro { item, rev }): 보낸 사람의 봇이 매크로 문구를 지시로 받아 답하고(orchestrator answerMention),
// 매크로가 없거나·바뀌었거나·열 수 없으면 짐작하지 않고 까닭 한 줄(notes.bot.macro*)로 답해요. 옆의 orchestratorMention.test.mjs 와 같은 틀이에요.
import assert from 'node:assert/strict';
import test from 'node:test';
import './support/flowHarness.mjs';
const { Orchestrator } = await import('../electron/orchestrator.mjs');
const { macroExtra, roomMacroQuestion } = await import('../electron/prompts.mjs');

const BOT = (items, on = true) => ({ bot: { on, name: '', rev: 2, canEdit: false }, items });
const MACRO = { id: 6, sealedBy: 7, kind: 'macro', mode: 'agent', on: true, rev: 4, name: 'summary', desc: '요약', text: '최근 메시지를 세 줄로 요약해 주세요.' };

function harness({ original = {}, bot = BOT([MACRO]), botFails = false } = {}) {
  const calls = [];
  const prompts = [];
  const o = Object.create(Orchestrator.prototype);
  o.me = { id: 7, name: '나' };
  o.deviceId = 'device-a';
  o.roomAi = new Map([[3, 'codex']]);
  o.mentionReady = new Set(['codex']);
  o.mentionJobs = new Set();
  o.slots = { run: (fn) => fn() };
  o.limiter = { take: () => ({ ok: true }) };
  o.conn = { connected: true, api: async (method, path, body) => {
    calls.push([method, path, body]);
    if (path.startsWith('/api/rooms/3/ai-consents?provider=')) return { authors: [2, 5, 7, 8, 9], callers: [2, 5, 7, 8, 9] };
    if (path.endsWith('/ai-mention-claim')) return { revision: 4 };
    if (path.endsWith('/messages/11')) return { message: { id: 11, roomId: 3, authorId: 7, authorName: '나', kind: 'chat', bodyRev: 4, body: '/summary 오늘 것만', meta: { aiMentions: [7], roomMacro: { item: 6, rev: 4 } }, ...original } };
    if (method === 'GET' && path === '/api/rooms/3/bot') { if (botFails) throw new Error('열 수 없음'); return bot; }
    if (method === 'GET' && path === '/api/rooms/3') return { room: { id: 3, title: '배포 준비' }, me: { ai: 'codex' }, members: [{ userId: 7, name: '나', ai: 'codex' }], messages: [] };
    return { messages: [{ id: 12 }] };
  } };
  o.roomGuard = () => () => true;
  o.notReadyReason = () => ''; o.notReadyWhy = () => null;
  o.reviewFirst = () => false;
  o.runAi = async (_room, text) => { prompts.push(text); return { text: '세 줄 요약이에요.' }; };
  o.askApproval = async () => 'once';
  o.isolation = { verified: async () => true };
  o.enqueue = async (_room, _label, job) => job(new AbortController().signal);
  return { o, calls, prompts };
}
const posts = (calls) => calls.filter(([method, path]) => method === 'POST' && path.endsWith('/messages'));

test('매크로 지시문: "/이름" 을 뗀 나머지는 추가 요청, 없으면 지시만', () => {
  assert.equal(macroExtra('/summary 오늘 것만'), '오늘 것만');
  assert.equal(macroExtra('/summary'), '');
  assert.equal(macroExtra('  /요약\n둘째 줄'), '둘째 줄');
  const q = roomMacroQuestion({ name: 'summary', text: '세 줄 요약', extra: '오늘 것만' });
  assert.match(q, /\/summary/);
  assert.ok(q.includes('세 줄 요약') && q.includes('오늘 것만'));
  assert.ok(!roomMacroQuestion({ name: 'a', text: 'b' }).includes('덧붙인'));
});

test('에이전트 매크로: 채널 봇 항목을 읽어 매크로 문구를 지시로, 덧붙인 말을 추가 요청으로 넘기고 한 번 답해요', async () => {
  const h = harness();
  await h.o.answerMention(3, 11);
  assert.ok(h.calls.some(([method, path]) => method === 'GET' && path === '/api/rooms/3/bot'));
  assert.equal(h.prompts.length, 1);
  assert.ok(h.prompts[0].includes('최근 메시지를 세 줄로 요약해 주세요.'));
  assert.ok(h.prompts[0].includes('오늘 것만'));
  const out = posts(h.calls);
  assert.equal(out.length, 1);
  assert.equal(out[0][2].body, '세 줄 요약이에요.');
  assert.equal(out[0][2].clientId, 'ai-mention-11-7');
});

test('매크로가 지워짐·꺼짐·문구 매크로·봇 꺼짐이면 macroGone, 판이 바뀌면 macroChanged, 열 수 없으면 macroLocked 로 답하고 실행하지 않아요', async () => {
  const cases = [
    [BOT([]), 'notes.bot.macroGone'],
    [BOT([{ ...MACRO, on: false }]), 'notes.bot.macroGone'],
    [BOT([{ ...MACRO, mode: 'text' }]), 'notes.bot.macroGone'],
    [BOT([MACRO], false), 'notes.bot.macroGone'],
    [BOT([{ ...MACRO, rev: 5 }]), 'notes.bot.macroChanged'],
    [BOT([{ ...MACRO, locked: 'failed', text: undefined, name: undefined }]), 'notes.bot.macroLocked'],
  ];
  for (const [bot, key] of cases) {
    const h = harness({ bot });
    await h.o.answerMention(3, 11);
    assert.equal(h.prompts.length, 0, key);
    const out = posts(h.calls);
    assert.equal(out.length, 1, key);
    assert.equal(out[0][2].asAi, true);
    assert.equal(out[0][2].l10n.key, key);
    assert.deepEqual(out[0][2].meta, { aiMentionReplyTo: 11, replyTo: 11 });
    assert.equal(out[0][2].aiMentionRevision, 4);
  }
  const fail = harness({ botFails: true });
  await fail.o.answerMention(3, 11);
  assert.equal(fail.prompts.length, 0);
  assert.equal(posts(fail.calls)[0][2].l10n.key, 'notes.bot.macroLocked');
});

test('남이 보낸 글·스레드 글·봇 글의 roomMacro 는 매크로로 보지 않고 보통 호출처럼 본문으로 답해요(채널 봇 항목을 읽지 않음)', async () => {
  for (const original of [{ authorId: 8, authorName: '동료' }, { threadId: 9 }]) {
    const h = harness({ original: { ...original, body: '@나님의 봇 이것 좀 봐 줘' } });
    await h.o.answerMention(3, 11);
    assert.ok(!h.calls.some(([, path]) => path === '/api/rooms/3/bot'));
  }
});

test('다른 작성자의 매크로는 작성자 공유 동의 없이 AI에 보내지 않아요', async () => {
  const h = harness({ bot: BOT([{ ...MACRO, sealedBy: 42 }]) });
  await h.o.answerMention(3, 11);
  assert.equal(h.prompts.length, 0);
  assert.equal(posts(h.calls)[0][2].l10n.key, 'notes.bot.macroLocked');
});
