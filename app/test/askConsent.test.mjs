import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerAsk } from '../electron/askRun.mjs';
import { createAskSession } from '../electron/askTools.mjs';
import { askWorld, fakeDeps } from './support/askWorld.mjs';

const people = async () => [{ id: 5, name: 'Visible' }, { id: 6, name: 'HiddenPerson', title: 'HiddenTitle' }];
const tool = async (session, name) => JSON.parse((await session.call(name, { query: 'release' })).content[0].text);

test('첫 발췌·추가 검색·사람 찾기는 채널과 제공자별로 매번 동의를 확인하고 참고 번호도 다시 매겨요', async (t) => {
  const index = await askWorld(t, { extra: [
    { id: 51, body: 'release VisiblePost', authorId: 5 },
    { id: 52, body: 'release HiddenPost', authorId: 6, authorName: 'HiddenAuthor' },
    { id: 53, body: 'release HiddenRoomPost', authorId: 5, roomId: 2 },
    { id: 54, body: 'release HiddenLegacy', authorId: undefined, authorName: 'HiddenLegacyAuthor' },
  ] });
  let revoked = false;
  const calls = [];
  const aiConsents = async (id, provider) => {
    calls.push([id, provider]);
    return { authors: id === 1 && provider === 'codex' && !revoked ? [5] : [], callers: [6] };
  };
  const deps = fakeDeps({ index, aiConsents, people });
  const prior = { cards: [{ id: 'a', kind: 'D', action: 'notify.keywords.add', args: { words: ['HiddenWord'] } }] };
  const session = createAskSession({ deps, provider: 'codex', context: { roomId: 1 }, prior });
  t.after(() => session.close());
  const out = await answerAsk({ index, session, question: 'release', turns: [{ q: 'EarlierQuestion', a: 'HiddenAnswer' }], run: async ({ prompt }) => {
    assert.match(prompt, /EarlierQuestion/);
    assert.match(prompt, /VisiblePost/);
    assert.doesNotMatch(prompt, /Hidden/);
    assert.deepEqual(calls.sort(), [[1, 'codex'], [2, 'codex']]);
    const search = await tool(session, 'search_messages');
    assert.match(JSON.stringify(search), /VisiblePost/);
    assert.doesNotMatch(JSON.stringify(search), /Hidden/);
    assert.deepEqual((await tool(session, 'find_people')).people.map((p) => p.name), ['Visible']);
    revoked = true;
    assert.deepEqual((await tool(session, 'search_messages')).messages, []);
    assert.deepEqual((await tool(session, 'find_people')).people, []);
    return 'answer [1]';
  } });
  assert.equal(out.refs[0].id, 51);
  assert.doesNotMatch(JSON.stringify(out.refs), /Hidden/);
  revoked = false;
  const other = createAskSession({ deps, provider: 'claude', context: { roomId: 1 } });
  t.after(() => other.close());
  assert.deepEqual((await tool(other, 'search_messages')).messages, []);
  assert.deepEqual((await tool(other, 'find_people')).people, []);
});

test('동의 조회 실패·형식 오류·미지원 제공자·세션 없음은 발췌와 이름을 넘기지 않아요', async (t) => {
  const index = await askWorld(t, { extra: [{ id: 51, body: 'release HiddenPost' }] });
  for (const [provider, aiConsents] of [
    ['codex', async () => { throw new Error('offline'); }],
    ['codex', async () => ({ authors: [5, '6'] })],
    ['codex', undefined], ['unknown', async () => ({ authors: [5] })], [null, async () => ({ authors: [5] })],
    [],
  ]) {
    const session = provider === undefined ? null : createAskSession({ provider, context: { roomId: 1 }, deps: fakeDeps({ index, aiConsents, people }) });
    t.after(() => session?.close());
    const out = await answerAsk({ index, session, question: 'release', run: async ({ prompt }) => {
      assert.doesNotMatch(prompt, /HiddenPost/);
      return 'answer [1]';
    } });
    assert.deepEqual([out.sent, out.refs], [0, []]);
    if (session) {
      assert.deepEqual((await tool(session, 'search_messages')).messages, []);
      assert.deepEqual((await tool(session, 'find_people')).people, []);
    }
  }
});
