// 봇이 쓴 글은 폰의 어느 화면에서나 대화와 같은 이름(서비스 봇 이름 → 별칭 → "○○님의 봇")이고, 한 줄 미리보기에는 **·백틱이 글자로 남지 않아요.
// 홈·찾기·스레드·묻기의 이름은 svc-bot-names.test.mjs, Mac 과 함께 쓰는 함수는 app/test/botNamePlaces.test.mjs 가 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, loadApp, phone, quietRoom } from './support/screen.mjs';

const noop = () => {};
const quiet = { on: () => noop, off: noop };
const at = '2026-12-20T00:00:00Z';
const MEMBERS = [{ userId: 1, name: '나' }, { userId: 5, name: '박세찬', botAlias: '세찬봇' }];
const bot = (id, more = {}) => ({ id, roomId: 7, kind: 'chat', authorId: 5, authorName: '박세찬', authorIsAi: true, body: `**빌드 ${id}** 고침`, createdAt: at, reactions: [], meta: {}, ...more });
const me = { id: 1, name: '나' };

test('대화: 고른 봇 글을 사람에게 묻거나 복사할 때, 공지의 글쓴이 모두 별칭으로', async (t) => {
  const { default: RoomScreen } = await load('ui/RoomScreen.jsx');
  await load('ui/Game.jsx');
  const s = await phone(t), row = { id: 7, title: '개발', kind: 'room', spaceId: 1, memberCount: 2 }, copied = [];
  const pins = [{ messageId: 4, body: '**빌드 4** 고침', authorId: 5, authorName: '박세찬', authorIsAi: true, pinnedByName: '나', pinnedAt: at }];
  const room = quietRoom({ epoch: 1, user: me, on: () => noop, off: noop, api: async (method, path) => (/^\/api\/rooms\/7\?/.test(path) ? { room: row, me: { userId: 1, lastReadId: 4 }, members: MEMBERS, messages: [bot(3), bot(4, { authorIsAi: false })], pins, tasks: [], hasMore: false, hasNewer: false } : {}),
    content: { deletedFiles: new Set(), ...quiet }, vault: { roomState: () => 'ready', ...quiet }, remote: { mac: null, macs: [], solo: {}, room: {}, ...quiet } });
  globalThis.window.room = new Proxy({}, { get: (_, k) => (k === 'copyText' ? async (x) => { copied.push(x); return true; } : () => noop) });
  await s.open(RoomScreen, { room, roomId: 7, threadId: null, me, turn: { list: null, questions: new Set(), decisions: new Set() }, active: true, titleHint: '개발', app: { user: me, rooms: [row] }, toast: noop, onBack: noop, onThread: noop, onTurnChanged: noop });
  const calm = async () => { for (let i = 0; i < 6; i += 1) await s.settle(); };
  await calm();
  const pick = async () => { await s.on(s.all('[id="m-3"]')[0], 'onContextMenu'); await calm(); await s.press('선택'); await calm(); };
  await pick();
  assert.deepEqual(s.all('.pick-row').map((x) => x.getAttribute('aria-label')), ['세찬봇: 빌드 3 고침', '박세찬: 빌드 4 고침']);
  await s.press('복사'); await calm();
  assert.match(copied[0], /^세찬봇 · /);
  await pick(); await s.press('사람에게 질문'); await calm();
  const box = s.all('textarea')[0], asked = s.propsOf(box).value ?? s.propsOf(box).defaultValue ?? box.value; // 고른 글은 인용으로 입력칸에 들어가요
  assert.match(asked, /세찬봇/);
  assert.doesNotMatch(asked, /박세찬/);
  await s.on(s.all('.notice-chip')[0], 'onClick'); await calm();
  assert.equal(s.all('.notice-who')[0].textContent, '세찬봇 · 나 님이 올림');
});

test('채널 정보: 공지·모아보기(파일·카드)의 글쓴이는 별칭으로', async (t) => {
  const { default: RoomDetails } = await load('ui/RoomDetails.jsx');
  const { shelfOf } = await load('ui/RoomShelf.jsx');
  const { t: ko } = await loadApp('core/i18n/index.mjs');
  const shelf = shelfOf([bot(3, { meta: { files: [{ id: 'f1', name: 'report.txt', mime: 'text/plain' }] } })], ko, new Map(MEMBERS.map((x) => [x.userId, x])));
  assert.equal(shelf.file[0].msg.authorName, '세찬봇');
  const s = await phone(t);
  const snapshot = { room: { id: 7, title: '개발', kind: 'discussion' }, me: { userId: 1 }, members: MEMBERS };
  const pins = { list: [{ messageId: 4, body: '빌드 고침', authorId: 5, authorName: '박세찬', authorIsAi: true, pinnedByName: '나', pinnedAt: at }], onShow: null };
  await s.open(RoomDetails, { room: { ...quietRoom({ api: async () => ({ ...snapshot, prefs: {}, messages: [], hasMore: false }) }), user: me }, roomId: 7, userId: 1, snapshot, messages: [], loaded: 1, hasMore: false, open: true, pins, onClose() {}, onThread() {}, onJump() {} });
  await s.settle(); await s.press(/^공지/); await s.settle();
  assert.match(s.text(), /세찬봇 · 나 님이 올림/);
  assert.doesNotMatch(s.text(), /박세찬님의 봇/);
});

test('크게 본 사진: 봇이 올린 사진의 글쓴이는 별칭으로', async (t) => {
  const { default: ShotViewer } = await load('ui/ShotViewer.jsx');
  const { shotsOf } = await loadApp('src/lib/shots.js');
  const s = await phone(t);
  const list = shotsOf([bot(3, { meta: { files: [{ id: 'f3', name: '3.png', image: true, size: 2048 }] } })]);
  const room = quietRoom({ content: {}, downloadFile: () => new Promise(() => {}) });
  await s.open(ShotViewer, { room, roomId: 7, start: list[0], list, ends: {}, people: new Map(MEMBERS.map((x) => [x.userId, x])), onClose() {} }); await s.settle();
  assert.match(s.text(), /세찬봇/);
  assert.doesNotMatch(s.text(), /박세찬/);
});

test('판정 시트와 답하기 시트의 질문: 대화와 같은 서식과 줄바꿈으로 보이고 나를 부른 이름도 칠함(정함 200)', async (t) => {
  const { QuickDecideForm } = await load('ui/Message.jsx');
  const { DecisionQuestion } = await load('ui/WorkspaceDecisionAction.jsx');
  const s = await phone(t);
  const m = { id: 9, roomId: 7, kind: 'question', authorId: 5, authorName: '박세찬', targetUserId: 1, targetName: '나주인', body: '**취소**를 받을까요?\n환불은 `3일` 안이에요\n\n- @나주인 확인', bodyRev: 0, createdAt: at, reactions: [], meta: { needsDecision: true, decisionKind: 'review' } };
  const seen = () => ({ text: s.all('.question-text')[0].textContent, tags: ['b', 'code', 'li', 'br'].map((x) => s.all('.question-text')[0].querySelectorAll(x).length), mention: s.all('.mention').map((x) => [x.textContent, x.className.split(' ').includes('me')]) });
  const want = { text: '취소를 받을까요?환불은 3일 안이에요@나주인 확인', tags: [1, 1, 1, 1], mention: [['@나주인', true]] };
  await s.open(QuickDecideForm, { m, roomId: 7, names: ['나주인', '박세찬'], me: '나주인', onQuickDecide: async () => {} });
  await s.press('동의'); await s.settle();
  assert.deepEqual(seen(), want);
  await s.open(DecisionQuestion, { question: m, me: '나주인', onRetry() {} });
  assert.deepEqual(seen(), want);
});

test('한 줄 미리보기: 찾기 결과·AI에게 묻기의 참고한 곳·나에게 온 질문에 ** 와 백틱이 남지 않음', async (t) => {
  const text = '**금요일** 배포는 `v2` 로';
  const { MessageHits } = await load('ui/Search.jsx');
  const { TurnList } = await load('ui/Notices.jsx');
  const s = await phone(t);
  await s.open(MessageHits, { hits: [{ id: 1, roomId: 7, roomTitle: '개발', authorId: 1, authorName: '나', createdAt: at, preview: text }], query: '배포', c: { rooms: [], room: { api: async () => ({ members: [] }) } } }); await s.settle();
  assert.equal(s.all('.room-preview')[0].textContent, '금요일 배포는 v2 로');
  const item = { type: 'question', roomId: 7, messageId: 3, title: text, roomTitle: '개발', authorId: 5, authorName: '박세찬', createdAt: at };
  await s.open(TurnList, { c: { rooms: [], turn: { list: { questions: [item], decisions: [] } }, back() {}, openRoom() {}, loadTurn: async () => true }, kind: 'question' }); await s.settle();
  assert.equal(s.all('.turn-open')[0].querySelector('strong').textContent, '금요일 배포는 v2 로');
  const { default: Ask } = await load('ui/Ask.jsx');
  const make = s.doc.createElement;
  s.doc.createElement = (tag) => Object.assign(make(tag), { toggleAttribute() {} });
  let hear = () => {};
  const status = { enabled: true, noticed: true, agent: { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' }, ready: 'ok', reason: '', assist: false };
  const remote = { mac: { sid: 'mac-a', device: 'MacBook' }, picked: 'mac-a', macs: [], on() {}, off() {}, ask: { on: (fn) => { hear = fn; }, off() {}, stop: async () => true, status: async () => status, start: async () => ({ id: 'run-1' }) } };
  await s.open(Ask, { c: { room: quietRoom({ remote, epoch: 1, user: me }), rooms: [], space: null, askContext: () => null, back() {}, go() {}, openRoom() {}, toast() {} }, question: '언제?', spaceId: null, status }); await s.settle();
  await s.run(() => hear({ id: 'run-1', state: 'answer', text: '금요일', refs: [{ id: 1, roomId: 7, threadId: null, roomTitle: '개발', authorName: '나', createdAt: at, preview: text }] }));
  assert.match(s.all('.ak-src')[0].querySelector('small').textContent, /금요일 배포는 v2 로$/);
});

test('접은 질문은 높이도 막음: 네 줄 접기(line-clamp)는 코드 상자와 표의 줄을 세지 않아 다 펼쳐졌음', () => {
  const [, rule] = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8').match(/^\.question-text:not\(\.all\) \{([^}]*)\}/m);
  for (const x of [/-webkit-line-clamp: 4;/, /max-height: calc\(4 \* var\(--lh-body\) \* var\(--fs-\w+\) \+ var\(--sp-\d\)\);/, /overflow: hidden;/]) assert.match(rule, x);
});
