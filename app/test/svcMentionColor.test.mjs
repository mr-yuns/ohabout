// 말풍선의 서비스 봇 이름: 입력칸에서 칠한 이름을 보낸 뒤에도 같은 색·같은 길이로 보여요(lib/mentions.js 의 원칙). 스레드에서는 부르지 않아 칠하지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';
import { loadMac, mac } from './support/macScreen.mjs';

const UI = await bundle({ Message: ['components/Message.jsx', 'default'], useShownNames: 'lib/useMentionHighlights.js', mentionNamesOf: 'lib/mentionPick.js', shownNames: 'lib/mentionPick.js', draftMentionRanges: 'lib/mentions.js', mentionSource: 'lib/mentions.js' });
const MEMBERS = [{ userId: 3, name: '나' }, { userId: 8, name: '하늘' }, { userId: 9, name: 'Eve' }];
const BOTS = [{ id: 1, name: '릴리스 봇' }, { id: 2, name: '하늘 도우미' }, { id: 4, name: 'Everyone Digest' }];
const BODY = '@릴리스 봇 @하늘 도우미 @Eve @Everyone Digest 봐 줘';
const message = (o = {}) => ({ id: 51, roomId: 7, kind: 'chat', authorId: 3, authorName: '나', body: BODY, createdAt: '2026-12-28T09:00:00Z', meta: {}, reactions: [], ...o });

function Bubble({ React, m, bots, seen = [] }) {
  const people = React.useMemo(() => MEMBERS.map((x) => x.name), []);
  const [names, threadNames] = UI.useShownNames(people, bots);
  seen.push(names);
  return React.createElement(UI.Message, { m, ctx: { user: { id: 3, name: '나' }, members: MEMBERS, names, threadNames, roomId: 7, canPost: true, svc: { bots, runs: new Map() } } });
}
const painted = (ui) => ui.all((n) => /^mention( |$)/.test(n.attrs.class || '')).map((n) => [n.textContent, n.tagName]);
const typed = (svcBots, thread) => { const names = [...UI.mentionNamesOf(MEMBERS, BOTS), ...(thread ? [] : svcBots).map((b) => b.name)]; return UI.draftMentionRanges(BODY, UI.mentionSource(names, true)).map(([a, b]) => BODY.slice(a, b)); };

// 첫 시험보다 먼저 준비해요: 시험 사이에서 기다리면 앞의 시험이 끝난 것을 파일의 끝으로 볼 때가 있어요
const mods = await loadMac({ ThreadPanel: 'src/components/ThreadPanel.jsx', useRoomSvcBots: 'src/lib/useServiceBots.js#useRoomSvcBots' });

test('보낸 글의 서비스 봇 이름도 칠해요. 앞부분이 겹치는 이름은 긴 쪽으로, 봇 목록이 늦게 와도 그때 칠해져요', async (t) => {
  const ui = await screen(t);
  const seen = [];
  await ui.show(Bubble, { React: ui.React, m: message(), bots: [], seen });
  assert.deepEqual(painted(ui), [['@하늘', 'BUTTON'], ['@Eve', 'BUTTON']], '아직 봇을 모름');
  await ui.show(Bubble, { React: ui.React, m: message(), bots: BOTS, seen });
  assert.deepEqual(painted(ui), [['@릴리스 봇', 'SPAN'], ['@하늘 도우미', 'SPAN'], ['@Eve', 'BUTTON'], ['@Everyone Digest', 'SPAN']], '열 프로필이 없는 봇 이름은 단추가 아니에요');
  assert.deepEqual(painted(ui).map(([x]) => x), typed(BOTS), '입력칸과 같음');
  const names = seen.at(-1);
  await ui.show(Bubble, { React: ui.React, m: message(), bots: BOTS.map((b) => ({ ...b, state: 'paused' })), seen });
  assert.equal(seen.at(-1), names, '이름이 그대로면 같은 배열이라 말풍선을 다시 칠하지 않아요');
});

test('스레드에서 쓴 글과 그 채널 사본은 봇을 부르지 않아, 입력칸처럼 봇 이름을 칠하지 않아요', async (t) => {
  const ui = await screen(t);
  for (const o of [{ threadId: 40 }, { meta: { fromThread: 40 } }]) {
    await ui.show(Bubble, { React: ui.React, m: message(o), bots: BOTS });
    assert.deepEqual(painted(ui).map(([x]) => x), ['@하늘', '@Eve', '@Everyone Digest'], JSON.stringify(o));
    assert.deepEqual(painted(ui).map(([x]) => x), typed(BOTS, true), '입력칸과 같음');
  }
  await ui.show(Bubble, { React: ui.React, m: message({ thread: { count: 2 } }), bots: BOTS });
  assert.equal(painted(ui)[0][0], '@릴리스 봇', '스레드의 첫 글은 채널 글이에요');
});

test('스레드 칸의 첫 글도 채널에서와 같은 이름을 칠해요. 봇 목록은 옆의 대화가 읽고, 늦게 오면 그때 칠해져요', async (t) => {
  const had = globalThis.localStorage, noop = () => {};
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  t.after(() => { if (had === undefined) delete globalThis.localStorage; else globalThis.localStorage = had; });
  let give = null;
  const asked = [];
  const s = await mac(t, mods, { room: { api: async (method, path) => { if (!/\/svc-bots$/.test(path)) return {}; asked.push(path); return new Promise((ok) => { give = () => ok({ bots: BOTS, runs: [] }); }); } } });
  const user = { id: 3, name: '나' };
  const members = MEMBERS.map((m) => ({ ...m, ai: 'none' }));
  const thread = { rootId: 51, viewId: 1, nonce: 1, root: message({ thread: { count: 1 } }), replies: [message({ id: 52, threadId: 51 })], hasMore: false, hasNewer: false };
  const props = { thread, snap: { room: { id: 7, title: '개발', kind: 'discussion', spaceId: 1, createdBy: 1 }, members, me: members[0], messages: [], tasks: [] }, user, connected: true, onReadPosition: noop, onToast: noop, onClose: noop, onThread: noop, pending: [] };
  const { default: React } = await import('react');
  const Beside = () => { mods.useRoomSvcBots(7, true); return React.createElement(mods.ThreadPanel, props); }; // 옆의 대화(Room.jsx)가 하는 읽기
  await s.open(Beside, {});
  const names = (id) => s.all('.mention').filter((n) => n.closest(`[data-mid="${id}"]`)).map((n) => n.textContent);
  assert.deepEqual(names(51), ['@하늘', '@Eve'], '아직 봇을 모름');
  await s.run(() => give());
  await s.settle();
  assert.deepEqual(names(51), ['@릴리스 봇', '@하늘 도우미', '@Eve', '@Everyone Digest']);
  assert.deepEqual(names(52), ['@하늘', '@Eve', '@Everyone Digest'], '답글은 봇을 부르지 않아요');
  assert.equal(asked.length, 1, '스레드 칸이 따로 읽지 않아요');
});
