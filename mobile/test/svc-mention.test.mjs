// 폰의 채널에서 서비스 봇 @부르기(정함 143, S2B-35): Mac 입력칸(app/src/components/Composer.jsx)과 같은 후보·같은 규칙.
// 전에는 "@저장소 지기 …" 가 보통 글로만 올라가 봇이 알지 못했어요. 진짜 채널 화면(RoomScreen)에서 고르고 보내며 봐요.
import plain from 'node:test';
import assert from 'node:assert/strict';
import { onFakeTime } from '../../app/test/support/fakeTime.mjs';
import { openRoom } from './support/roomWorld.mjs';
import { load } from './support/screen.mjs';

const { mentionChoices, messageRequest, pickMentionEdit, svcIn } = await load('ui/roomDraft.js');
const { installConsent } = await load('ui/aiConsent.js');
const Session = Object.values(await load('bridge/session.js')).find((x) => x?.prototype?.authorizeBotCalls);
const test = (name, run) => plain(name, (t) => onFakeTime(() => run(t)));

const KEEPER = { id: 3, name: '저장소 지기', ownerId: 5, ownerName: '김하나', platform: 'claude', state: 'on', canAsk: true };
const MINE = { id: 4, name: '저장 도우미', ownerId: 1, ownerName: '나', platform: 'codex', state: 'paused', canAsk: true };
const CLOSED = { id: 6, name: '저장소 비서', ownerId: 6, ownerName: '박세찬', state: 'on', canAsk: false };
const WRITER = { ...MINE, id: 8, name: '정리 도우미', state: 'on' };
const BOTS = [KEEPER, MINE, CLOSED, WRITER];
const members = [{ userId: 1, name: '나' }, { userId: 5, name: '김하나' }, { userId: 6, name: '저장왕' }];
const grant = (provider = 'claude') => ({ provider, scope: 'service', roomId: 7, version: 1 });

/** 서비스 봇을 둔 채널. bots: 둔 봇, grants: 이미 허용한 것, slow: 봇 목록이 오는 데 걸리는 ms(0보다 작으면 받지 못함) */
async function withSvc(t, { bots = BOTS, grants = [grant()], slow = 0, ...more } = {}) {
  const p = await openRoom(t, { total: 5, net: true, ...more });
  const api = p.room.api, asked = [], prompts = [];
  p.room.user.features = { serviceBots: true };
  p.room.api = async (m, path, b) => {
    if (/ai-consents/.test(path)) {
      if (p.server.cut) throw Object.assign(new Error('끊김'), { code: 'offline', status: 0 });
      return { grants, tells: true };
    }
    if (/svc-bots$/.test(path)) {
      asked.push(path);
      if (slow < 0) throw Object.assign(new Error('끊김'), { code: 'offline', status: 0 });
      if (slow) await new Promise((ok) => { setTimeout(ok, slow); });
      return { bots };
    }
    return api(m, path, b);
  };
  p.room.vault.me = { userId: 1 };
  p.room.authorizeBotCalls = (o) => Session.prototype.authorizeBotCalls.call(p.room, o);
  installConsent(p.room, 1, (x) => { if (x) prompts.push(x); }, () => prompts.push('실패 알림'));
  await p.link();
  const { s } = p;
  const type = async (text) => { await s.type('.composer-input', text); await s.settle(); };
  const send = async () => { await s.run(() => { s.propsOf(s.all('.composer-send')[0]).onClick({ preventDefault() {}, stopPropagation() {} }); }); await p.rest(); };
  const picks = () => s.all('.mention-picks').flatMap((ul) => ul.childNodes.map((li) => li.textContent));
  const pick = (name) => s.run(() => { const b = s.all('.mention-picks').flatMap((ul) => ul.childNodes.map((li) => li.childNodes[0])).find((x) => x.textContent.includes(name)); assert.ok(b, `후보 없음: ${name}`); s.propsOf(b).onClick({ preventDefault() {} }); });
  return Object.assign(p, { asked, prompts, type, press: send, picks, pick, last: () => p.server.posts.at(-1), text: () => p.draft().snapshot().text, error: () => p.draft().snapshot().error });
}

plain('후보: 사람 다음에 부를 수 있는 서비스 봇만, 고르면 이름이 들어감', () => {
  const names = (list) => list.map((m) => m.name);
  assert.deepEqual(names(mentionChoices(members, 1, '저장', BOTS)), ['저장왕', '저장소 지기', '저장 도우미'], '부를 수 없는 봇은 없음');
  assert.deepEqual(names(mentionChoices(members, 1, '저장')), ['저장왕']);
  const many = Array.from({ length: 9 }, (_, i) => ({ ...KEEPER, id: 20 + i, name: `봇 ${i}` }));
  assert.equal(mentionChoices([], 1, '', many).length, 4, '폰 목록은 짧게. 이름을 더 치면 좁혀져요');
  const choice = mentionChoices(members, 1, '저장소', BOTS)[0];
  assert.equal(pickMentionEdit('이거 @저장소', 7, '저장소', choice).text, '이거 @저장소 지기 ');
});

plain('보낼 본문: 채널·다이렉트 메시지의 일반 글만 봇을 부르고, 스레드 답글·질문은 부르지 않음(Mac 과 같음)', () => {
  const send = (text, more = {}, fields = {}) => messageRequest({ text, rawText: text, ...fields }, { members, meId: 1, placed: BOTS, ...more });
  const body = send('@저장소 지기 이번 주 이슈 정리해 줘');
  assert.deepEqual([body.meta, body.mentions], [{ svcMentions: [3] }, []], '빈 목록: 봇 이름에서 사람을 찾지 않게');
  assert.deepEqual(send('@저장소 지기 @정리 도우미 봐 줘').meta.svcMentions.sort(), [3, 8]);
  assert.deepEqual(send('@저장소 지기 @저장왕 봐 줘').mentions, [6]);
  assert.deepEqual(send('@저장소 지기 봐 줘', { dm: true }).meta.svcMentions, [3]);
  assert.equal(send('@저장소 지기 봐 줘', { threadId: 9 }).meta, undefined);
  assert.equal(send('@저장소 지기 봐 줘', {}, { askTo: { userId: 5 } }).meta.svcMentions, undefined);
  assert.equal(send('@저장소 지기처럼 해 줘').meta, undefined, '이름 뒤에 글이 이어지면 부르기가 아님');
  assert.equal(svcIn({ text: '@저장소 비서 봐 줘' }, members, BOTS).error, '‘저장소 비서’는 박세찬 님만 부를 수 있어요.');
});

test('@ 로 고르고 보내면 봇을 부름. 목록에는 누구의 봇인지와 멈춤이 보임', async (t) => {
  const p = await withSvc(t);
  await p.type('@저장');
  assert.deepEqual(p.picks().map((x) => x.replace(/^.*?(?=저장)/, '')), ['저장소 지기서비스 봇 · 김하나 님', '저장 도우미서비스 봇 · 나 님 · 멈춤']);
  await p.pick('저장소 지기');
  assert.equal(p.text(), '@저장소 지기 ');
  await p.type('@저장소 지기 이슈 정리해 줘');
  await p.press();
  assert.deepEqual([p.last().meta, p.last().mentions, p.prompts, p.text()], [{ svcMentions: [3] }, [], [], ''], '이미 허용했으면 묻지 않음');
});

test('처음 부르면 한 번 물어요: 허용하지 않은 봇만 빠지고 글은 올라가고, 창을 닫으면 글이 입력칸에 남음', async (t) => {
  const p = await withSvc(t, { grants: [] });
  const calls = [];
  let answer = null;
  p.room.requestAiConsent = async (grants, more) => { calls.push([grants, more.post]); return answer(grants); };
  answer = () => false;
  await p.type('@저장소 지기 이슈 정리해 줘');
  await p.press();
  assert.deepEqual(calls, [[[grant()], 'send']]);
  assert.deepEqual([p.server.posts.length, p.text(), p.error()], [0, '@저장소 지기 이슈 정리해 줘', '']);
  answer = (grants) => ({ without: grants });
  await p.press();
  assert.deepEqual([p.server.posts.length, p.last().body, p.last().meta?.svcMentions], [1, '@저장소 지기 이슈 정리해 줘', undefined]);
  answer = () => true;
  await p.type('@저장소 지기 다시');
  await p.press();
  assert.deepEqual(p.last().meta, { svcMentions: [3] });
});

test('부를 수 없는 봇이면 보내지 않고 입력칸 위에 까닭을 보임', async (t) => {
  const p = await withSvc(t);
  await p.type('@저장소 비서 봐 줘');
  await p.press();
  assert.deepEqual([p.server.posts.length, p.error(), p.text()], [0, '‘저장소 비서’는 박세찬 님만 부를 수 있어요.', '@저장소 비서 봐 줘']);
  assert.ok(p.s.text().includes('박세찬 님만 부를 수 있어요'));
});

const resting = '쉬고 있어서 부를 수 없는 봇이 있어요.';
test('멈춘 봇이면(정함 176) 허용을 묻기 전에 까닭을 보이고 글은 입력칸에 남음', async (t) => {
  const p = await withSvc(t, { grants: [] });
  p.room.requestAiConsent = () => assert.fail('묻지 않아요');
  await p.type('@저장 도우미 봐 줘');
  await p.press();
  assert.deepEqual([p.server.posts.length, p.error(), p.text()], [0, resting, '@저장 도우미 봐 줘']);
});

test('보내기 직전에 @부르기를 멈췄어도 묻지 않고 까닭을 보임', async (t) => {
  const bots = [{ ...KEEPER }];
  const p = await withSvc(t, { bots, grants: [] });
  p.room.requestAiConsent = () => assert.fail('묻지 않아요');
  await p.type('@저장소 지기 봐 줘');
  bots[0] = { ...KEEPER, triggers: [{ kind: 'mention', state: 'paused' }] };
  await p.press();
  assert.deepEqual([p.server.posts.length, p.error(), p.text()], [0, resting, '@저장소 지기 봐 줘']);
});

test('끊긴 동안 기다리던 글: 그사이 봇이 멈췄으면 보내지 않고 까닭과 함께 ↻ 로 남고, 다시 켠 뒤 ↻ 로 감', async (t) => {
  const bots = [{ ...KEEPER }];
  const p = await withSvc(t, { bots });
  p.server.drop = 1;
  await p.type('@저장소 지기 봐 줘');
  await p.press();
  await p.cut();
  p.server.drop = 0;
  bots[0] = { ...KEEPER, state: 'paused' };
  await p.link(); await p.rest(50);
  const [row] = p.draft().snapshot().outbox;
  assert.deepEqual([p.server.posts.length, row.state, row.code, row.error, p.prompts], [0, 'failed', 'ai_mention_unavailable', resting, []]);
  bots[0] = { ...KEEPER };
  await p.s.run(() => { p.draft().retry(row.cid, p.draft().hand); });
  await p.rest(50);
  assert.deepEqual([p.server.posts.length, p.last().meta], [1, { svcMentions: [3] }]);
});

test('막 연 채널이라 봇을 아직 모르면 받을 때까지 기다려 부름', async (t) => {
  const p = await withSvc(t, { slow: 900 });
  await p.type('@저장소 지기 이슈 정리해 줘');
  await p.press();
  assert.equal(p.server.posts.length, 0, '기다리는 중');
  assert.equal(p.s.propsOf(p.s.all('.composer-send')[0]).disabled, true, '단추는 도는 중이고 다시 누를 수 없음');
  await p.rest(1200);
  for (let n = 0; n < 60 && !p.server.posts.length; n += 1) await p.rest(50); // 글을 잠그는 일은 흉내 시계를 따르지 않아요
  assert.deepEqual([p.server.posts.length, p.last()?.meta], [1, { svcMentions: [3] }]);
});

test('봇 목록을 끝내 받지 못하면 보통 글로 감', async (t) => {
  const p = await withSvc(t, { slow: -1 });
  await p.type('@저장소 지기 이슈 정리해 줘');
  await p.press();
  assert.deepEqual([p.server.posts.length, p.last().meta], [1, undefined]);
});

test('끊긴 직후에 부르면 입력칸에서 기다렸다가, 이어지면 저절로 한 번 부름', async (t) => {
  const p = await withSvc(t);
  await p.cut(false);
  await p.type('@저장소 지기 이슈 정리해 줘');
  await p.press();
  assert.deepEqual([p.server.posts.length, p.text(), p.error()], [0, '@저장소 지기 이슈 정리해 줘', '']);
  await p.link(); await p.rest(50);
  assert.deepEqual([p.server.posts.length, p.last().meta, p.text(), p.prompts], [1, { svcMentions: [3] }, '', []]);
});

for (const [name, grants, sent] of [['이어지면 묻는 창 없이 다시 보냄', [grant()], 1], ['그사이 허용을 거뒀으면 보내지 않음', [], 0]]) test(`보내다 끊긴 부르기: ${name}`, async (t) => {
  const p = await withSvc(t, { grants: [grant()] });
  p.server.drop = 1;
  await p.type('@저장소 지기 이슈 정리해 줘');
  await p.press();
  await p.cut();
  p.server.drop = 0;
  const api = p.room.api;
  p.room.api = async (m, path, b) => (/ai-consents/.test(path) && !p.server.cut ? { grants, tells: true } : api(m, path, b));
  await p.link(); await p.rest(50);
  assert.deepEqual([p.server.posts.length, p.prompts], [sent, []]);
  if (sent) assert.deepEqual(p.last().meta, { svcMentions: [3] });
});

test('스레드에서는 후보에 없고 부르지 않음', async (t) => {
  const p = await withSvc(t, { threadId: 3, base: 10 });
  await p.type('@저장');
  assert.deepEqual(p.picks(), []);
  await p.type('@저장소 지기 봐 줘');
  await p.press();
  assert.deepEqual([p.server.posts.length, p.last().meta], [1, undefined]);
});

test('서비스 봇이 꺼진 계정은 봇 목록을 묻지도 않음', async (t) => {
  const p = await withSvc(t);
  p.room.user.features = {};
  p.asked.length = 0;
  await p.link();
  await p.type('@저장소 지기 봐 줘');
  await p.press();
  assert.deepEqual([p.asked, p.server.posts.length, p.last().meta], [[], 1, undefined]);
});

const CALLED = (id) => (id === 13 ? { body: '@저장소 지기 @김하나 봐 줘', authorId: 5, authorName: '김하나' } : null);
const marks = (p, id) => p.s.all('.mention').filter((n) => { let x = n; while (x && x.getAttribute?.('id') !== `m-${id}`) x = x.parentNode; return !!x; }).map((n) => n.textContent);
test('올라온 글에서도 이 채널에 둔 봇 이름을 칠해요. 목록이 늦게 와도 그때 칠해요(Mac 과 같음)', async (t) => {
  const p = await withSvc(t, { base: 10, slow: 5000, extra: CALLED });
  assert.deepEqual(marks(p, 13), ['@김하나']);
  await p.rest(6000);
  assert.deepEqual(marks(p, 13), ['@저장소 지기', '@김하나']);
});
test('스레드 답글에서는 봇을 부르지 않아 이름도 칠하지 않아요', async (t) => {
  const p = await withSvc(t, { threadId: 3, base: 10, extra: CALLED });
  await p.rest(1000);
  assert.deepEqual(marks(p, 13), ['@김하나']);
});
