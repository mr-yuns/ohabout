// 폰의 글마다 울타리(ui/Fence.jsx): 글 하나를 그리지 못해도 앱 전체가 오류 화면이 되지 않고 그 줄만 "이 부분을 보여 줄 수 없어요"로 바뀌어요(Mac 과 같은 부품·문구).
// 폰은 맨 위 울타리(boot.jsx)가 하나뿐이라, 이 울타리가 없으면 그 글이 있는 채널을 열 때마다 앱을 쓸 수 없었어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { load, phone, quietRoom } from './support/screen.mjs';

const [{ default: Message }, { RoomRow }, { MessageHits }, { AiEntry }, { TurnList, BookmarkList }, { RoomThreadList }, { ApprovalCard }, { default: ThreadsScreen }] = await Promise.all(
  ['Message', 'Rooms', 'Search', 'AiParts', 'Notices', 'RoomDetails', 'Approvals', 'Threads'].map((f) => load(`ui/${f}.jsx`)));
const BROKEN = '이 부분을 보여 줄 수 없어요';
const AT = '2026-12-20T00:00:00Z';
const noop = () => {};
/** 그 칸을 읽으면 던지는 자료(그리다 난 오류) */
const bad = (o, key) => Object.defineProperty({ ...o }, key, { enumerable: true, get() { throw new Error('그리지 못하는 글'); } });
const times = (text) => text.split(BROKEN).length - 1;
/** React 가 잡은 오류를 콘솔에도 적어요: 시험 기록이 묻히지 않게 이 시험에서만 막음 */
const hush = (t) => { const was = console.error; console.error = noop; t.after(() => { console.error = was; }); };
const list = (Row) => function List({ items }) { return items.map(Row); };

const me = { id: 3, name: '나' };
const people = new Map([[8, { userId: 8, name: '박밥', tone: 4 }]]);
const msg = (id, body, more = {}) => ({ id, roomId: 7, kind: 'chat', authorId: 8, authorName: '박밥', body, createdAt: AT, reactions: [], ...more });
const messageProps = { room: quietRoom(), roomId: 7, me, names: [], byId: new Map(), people, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop };

test('채널·DM·스레드의 글: 하나가 잘못돼도 앞뒤 글은 그대로예요', async (t) => {
  hush(t);
  const page = await phone(t);
  const React = (await import('react')).default;
  await page.open(list((m) => React.createElement(Message, { key: m.id, m, ...messageProps })), { items: [msg(1, '앞 글'), bad(msg(2, ''), 'body'), msg(3, '뒤 글')] });
  assert.match(page.text(), /앞 글.*이 부분을 보여 줄 수 없어요.*뒤 글/s);
  assert.equal(times(page.text()), 1);
  assert.doesNotMatch(page.text(), /문제가 생겼어요/);
});

test('줄 나눔 글자(U+2028·2029)가 든 링크·그림 글은 실제로 그려져요: 울타리에도 걸리지 않음', async (t) => {
  const page = await phone(t);
  const React = (await import('react')).default;
  const bodies = ['\u2028', '\u2029'].flatMap((gap) => [`링크 [문서](<a${gap}b>) 끝`, `주소 [문서](https://x.example/a "제${gap}목") 끝`, `그림 ![사진](<a${gap}b>) 끝`]);
  await page.open(list((m) => React.createElement(Message, { key: m.id, m, ...messageProps })), { items: bodies.map((body, i) => msg(i + 1, body)) });
  assert.equal(times(page.text()), 0);
  assert.equal(page.text().split('끝').length - 1, bodies.length);
});

test('홈·찾기·받은 질문·북마크·스레드·에이전트 대화·승인 카드도 그 줄만 바뀌어요', async (t) => {
  hush(t);
  const page = await phone(t);
  const React = (await import('react')).default;
  const c = (more = {}) => ({ room: quietRoom({ bookmarks: { refs: () => [], list: async () => [], set: noop } }), rooms: [], user: me, back: noop, openRoom: noop, toast: noop, loadTurn: async () => true, ...more });
  const roomOf = (id, title) => ({ id, title, joined: true, last: { body: '마지막 글', createdAt: AT }, updatedAt: AT });
  const seen = async (what, Component, props, [before, after]) => {
    await page.open(Component, props);
    await page.settle();
    const text = page.text();
    assert.equal(times(text), 1, `${what}: ${text.slice(0, 300)}`);
    for (const x of [before, after]) assert.ok(text.includes(x), `${what}: ${x}`);
  };
  await seen('홈', list((r) => React.createElement(RoomRow, { key: r.id, r, onOpen: noop })), { items: [roomOf(1, '배포'), bad(roomOf(2, ''), 'title'), roomOf(3, '설계')] }, ['배포', '설계']);
  const hit = (id, preview) => ({ roomId: 7, id, authorId: 8, authorName: '박밥', roomTitle: '배포', createdAt: AT, preview });
  await seen('찾기 결과', MessageHits, { hits: [hit(1, '첫 결과'), bad(hit(2, ''), 'preview'), hit(3, '셋째 결과')], query: '없는 말', c: c() }, ['첫 결과', '셋째 결과']);
  const ask = (messageId, title) => ({ type: 'decision', roomId: 7, messageId, title, authorId: 8, authorName: '박밥', fromId: 8, roomTitle: '배포', createdAt: AT });
  await seen('받은 질문', TurnList, { kind: 'decision', c: c({ turn: { list: { decisions: [ask(1, '첫 판정'), bad(ask(2, ''), 'title'), ask(3, '셋째 판정')], questions: [] } } }) }, ['첫 판정', '셋째 판정']);
  const mark = (messageId, body) => ({ roomId: 7, messageId, body, authorName: '박밥', roomTitle: '배포', createdAt: AT });
  const marks = [mark(1, '첫 북마크'), bad(mark(2, ''), 'body'), mark(3, '셋째 북마크')];
  const kept = quietRoom({ bookmarks: { refs: () => marks.map(({ roomId, messageId }) => ({ roomId, messageId })), list: async () => marks, set: noop } });
  await seen('북마크', BookmarkList, { c: c({ room: kept }) }, ['첫 북마크', '셋째 북마크']);
  const root = (id, body) => msg(id, body, { thread: { count: 2, lastAt: AT, lastId: id + 10 } });
  await seen('채널 정보의 스레드', RoomThreadList, { roomId: 7, messages: [root(1, '첫 스레드'), bad(root(2, ''), 'body'), root(3, '셋째 스레드')], onOpen: noop }, ['첫 스레드', '셋째 스레드']);
  const eyes = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { observe() {} disconnect() {} };
  t.after(() => { globalThis.IntersectionObserver = eyes; });
  const thread = (threadId, body) => ({ roomId: 7, threadId, lastId: threadId + 10, lastAt: AT, unread: 0, roomTitle: '배포', dm: false, root: { id: threadId, kind: 'chat', authorId: 8, authorName: '박밥', body, thread: { count: 2 } } });
  const threads = [thread(3, '첫 스레드'), { ...thread(2, ''), root: bad(thread(2, '').root, 'body') }, thread(1, '셋째 스레드')];
  await seen('스레드 모아 보기', ThreadsScreen, { c: c({ room: quietRoom({ api: async () => ({ threads, next: null }) }) }) }, ['첫 스레드', '셋째 스레드']);
  const entry = (id, text) => ({ id, type: 'ai', text, at: AT, parts: [] });
  await seen('에이전트 대화', list((e) => React.createElement(AiEntry, { key: e.id, e, ai: 'claude', me, last: false })), { items: [entry('a', '첫 답'), bad(entry('b', ''), 'text'), entry('c', '셋째 답')] }, ['첫 답', '셋째 답']);
});

test('승인 카드를 그리지 못하면 승인 단추도 없어요(못 본 것을 승인하지 않게)', async (t) => {
  hush(t);
  const page = await phone(t);
  const a = { id: 1, ai: 'claude', kind: 'tool', tool: 'Bash', detail: 'npm test', canRespond: true, scope: { kind: 'solo', key: 'a' }, context: { kind: 'chat' } };
  const React = (await import('react')).default;
  const One = list((x) => React.createElement(ApprovalCard, { key: x.id, a: x, onRespond: noop, onOpen: noop }));
  await page.open(One, { items: [bad({ ...a, id: 2 }, 'detail'), a] });
  assert.equal(times(page.text()), 1);
  const answers = page.text().match(/이번만 승인|끝까지 보기|승인 안 함/g) || [];
  assert.ok(answers.length && new Set(answers).size === answers.length, `성한 카드의 단추만 하나씩: ${page.text()}`);
});

test('남이 쓴 글을 그리는 부품은 모두 울타리 안이에요(새 자리를 더하면 여기에)', () => {
  const dir = new URL('../src/ui/', import.meta.url);
  const src = (f) => readFileSync(new URL(f, dir), 'utf8');
  // Markdown 을 직접 그리는 파일 → 울타리가 있는 자리
  const PLACES = {
    'Message.jsx': [['Message.jsx', 'where="message"']], 'SvcMessage.jsx': [['Message.jsx', 'where="message"']], // 봇 글 카드는 Message 안에서만 그려요
    'RoomScreen.jsx': [['RoomScreen.jsx', 'where="notice"'], ['RoomScreen.jsx', 'where="guide"']],
    'AiParts.jsx': [['AiParts.jsx', 'where="ai-entry"'], ['AiParts.jsx', 'where="ai-live"'], ['AiParts.jsx', 'where="ai-pick"']], 'AiSteps.jsx': [['AiParts.jsx', 'where="ai-entry"'], ['AiParts.jsx', 'where="ai-live"'], ['AgentDetail.jsx', 'where="agent-log"']],
    'Ask.jsx': [['Ask.jsx', 'where="ask"']], 'SvcBots.jsx': [['SvcBots.jsx', 'where="svc-run"']], 'AgentDetail.jsx': [['AgentDetail.jsx', 'where="agent-log"']], 'Approvals.jsx': [['Approvals.jsx', 'where="approval"']],
    'QuestionText.jsx': [['Message.jsx', 'where="message"'], ['WorkspaceDecisionAction.jsx', 'where="decision-question"']], // 동료가 쓴 질문
    'WorkCards.jsx': [['AiParts.jsx', 'where="ai-entry"']], // 작업 공간 기록의 작업 카드는 기록 줄(AiEntry) 안에서만 그려요
    'FileViewer.jsx': [['FileViewer.jsx', 'where="file-doc"']], // Mac 폴더의 Markdown 파일을 문서로 볼 때(Mac 파일 칸의 [문서])
    'FlowChecks.jsx': [['FlowChecks.jsx', 'where="flow-check"']], // 진행 단계의 확인할 것: 카드마다(메모·공유 글)
  };
  const draws = readdirSync(dir).filter((f) => f.endsWith('.jsx') && /<Markdown\b/.test(src(f)));
  assert.deepEqual(draws.sort(), Object.keys(PLACES).sort());
  for (const places of Object.values(PLACES)) for (const [f, mark] of places) assert.ok(src(f).includes(`<Fence ${mark}`), `${f} ${mark}`);
  assert.equal(src('Approvals.jsx').split('<Fence where="approval"').length, 3, '카드와 시트');
  assert.match(src('Activity.jsx'), /<Fence where="thread-row"/);
  const callers = readdirSync(dir).filter((f) => f.endsWith('.jsx') && /<SvcRunCard\b/.test(src(f)));
  assert.deepEqual(callers, ['Message.jsx']);
});
