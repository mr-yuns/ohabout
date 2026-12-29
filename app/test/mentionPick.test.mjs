// 사람·AI·@ALL 멘션 자동완성의 계산(lib/mentionPick.js)과 글 고치기 요청 본문: 새 글 입력칸(Composer)과 글 고치기 입력칸(EditBox)이 같이 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aiCallable, editMentionPicks, editMentions, editRequest, mentionAt, mentionCandidates, mentionNamesOf, resolveMentions } from '../src/lib/mentionPick.js';
import { aiMentionPicks } from '../electron/aiMentionText.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const M = (userId, name, extra = {}) => ({ userId, name, role: '', title: '', ai: 'none', ...extra });
const me = M(1, '나', { ai: 'claude', aiMentionStatus: 'online' });
const members = [
  me,
  M(2, '가람', { role: '백엔드', ai: 'codex', aiMentionStatus: 'online' }),
  M(3, '나래', { ai: 'claude', aiMentionStatus: 'offline' }),
  M(4, '다온', { disabled: true }),
  M(5, '가람', { email: 'garam2@example.com', ai: 'claude', aiMentionStatus: 'busy' }),
];
const others = members.filter((m) => m.userId !== 1);

test('후보: @ALL·사람(나·나간 사람 빼고)·호출할 수 있는 AI 순서, AI 는 켤 때만', () => {
  const all = mentionCandidates({ query: '', members, others, all: true, ai: true });
  assert.equal(all[0].all, true);
  assert.deepEqual(all.filter((m) => !m.all && !m.aiMention).map((m) => m.userId), [2, 3, 5]);
  assert.deepEqual(all.filter((m) => m.aiMention).map((m) => [m.userId, m.mentionName]), [[1, '나님의 봇'], [2, '가람님의 봇'], [5, '가람님의 봇']]);
  assert.equal(mentionCandidates({ query: '가', members, others, all: false, ai: false }).some((m) => m.all || m.aiMention), false);
  assert.deepEqual(mentionCandidates({ query: '백엔', members, others }).map((m) => m.userId), [2]); // 역할로도 찾음
  assert.equal(mentionCandidates({ query: '전', members, others, all: true })[0].all, true); // @전체
  assert.deepEqual(mentionCandidates({ query: '가람님의', members, others, ai: true }).map((m) => m.userId), [2, 5]);
});

test('@ 찾기와 사람 멘션 정하기는 새 글 입력칸과 같음', () => {
  assert.deepEqual(mentionAt('안녕 @가', 5, members), { start: 3, query: '가' });
  assert.deepEqual(mentionAt('@가람님의 A', 7, members), { start: 0, query: '가람님의 A' });
  assert.equal(mentionAt('@가람 고마워', 7, members), null);
  assert.equal(mentionAt('a@b', 3, members), null);
  // 고른 동명이인은 그 사람만, AI 표기는 사람 멘션이 아님
  assert.deepEqual(resolveMentions('@가람 확인', [{ userId: 5, name: '가람' }], others), [5]);
  assert.deepEqual(resolveMentions('@가람님의 AI 확인', [], others), []);
  assert.deepEqual(resolveMentions('@나래 @가람', [], others).sort(), [2, 3, 5]);
  assert.ok(mentionNamesOf(members).includes('가람님의 봇'));
  assert.ok(!mentionNamesOf(members).includes('다온'));
});

test('글 고치기: 이미 부른 사람·AI 를 고른 것으로 두고, 고친 글에서 새 글과 같은 규칙으로 정함', () => {
  const message = { id: 9, kind: 'chat', authorId: 1, bodyRev: 2, body: '@가람님의 AI 와 @가람 확인', meta: { mentions: [5], aiMentions: [5] } };
  const first = editMentionPicks(message, members);
  assert.deepEqual(first.picked, [{ userId: 5, name: '가람' }]);
  assert.deepEqual(first.pickedAi, [{ userId: 5, name: '가람', start: 0, end: 8 }]);
  assert.deepEqual(aiMentionPicks(message.body, members, [2]), [{ userId: 2, name: '가람', start: 0, end: 8 }]);
  // 고르지 않은 동명이인 AI 는 새 글처럼 고르라고 안내합니다.
  assert.match(editMentions({ text: message.body, message, members, userId: 1 }).error, /이름의 봇이 여럿이에요/);
  const ok = editMentions({ text: message.body + ' 해 줘', message, members, userId: 1, ...first });
  assert.deepEqual(ok, { mentions: [5], mentionAll: false, aiMentions: [5] });
  // AI 표기를 지우면 빈 목록(서버가 호출을 지움), 끊겼으면 AI 를 부르지 않음, 호출 불가 AI 는 막음
  assert.deepEqual(editMentions({ text: '@가람 다시 봐 줘', message, members, userId: 1, ...first }), { mentions: [5], mentionAll: false, aiMentions: [] });
  assert.match(editMentions({ text: message.body, message, members, userId: 1, online: false, ...first }).error, /다시 연결/);
  assert.match(editMentions({ text: '@나래님의 AI 봐 줘', message, members, userId: 1 }).error, /쉬고 있어요/);
  // 새 표기(@○○님의 봇)도 같은 규칙
  assert.match(editMentions({ text: '@나래님의 봇 봐 줘', message, members, userId: 1 }).error, /쉬고 있어요/);
  assert.match(editMentions({ text: '@나님의 AI', message, members, userId: 1 }).error, /내용/);
  // @ALL: 1:1 대화에서는 켜지 않음
  assert.equal(editMentions({ text: '@ALL 봐 주세요', message, members, userId: 1 }).mentionAll, true);
  assert.equal(editMentions({ text: '@ALL 봐 주세요', message, members, userId: 1, dm: true }).mentionAll, false);
  // 질문·AI 가 쓴 글은 AI 를 부르지 않고(aiMentions 를 싣지 않음) 사람·전체 멘션만 정함
  const question = { ...message, kind: 'question' };
  assert.equal(aiCallable(question), false);
  assert.equal(aiCallable({ ...message, authorIsAi: true }), false);
  assert.deepEqual(editMentions({ text: '@가람님의 AI @나래 확인', message: question, members, userId: 1 }), { mentions: [3], mentionAll: false });
});

test('글 고치기 요청 본문: 판 번호·전체 멘션·부른 사람·AI 를 함께, 옛 호출은 지금처럼', () => {
  const m = { id: 9, bodyRev: 3 };
  assert.deepEqual(editRequest(m, '고친 글', { mentions: [2], mentionAll: false, aiMentions: [5] }),
    { body: '고친 글', expectedBodyRev: 3, mentionAll: false, mentions: [2], aiMentions: [5] });
  assert.deepEqual(editRequest(m, '@ALL 질문 고침', { mentions: [], mentionAll: true }), { body: '@ALL 질문 고침', expectedBodyRev: 3, mentionAll: true, mentions: [] });
  assert.equal(editRequest(m, '@ALL', { mentions: [], mentionAll: true }, true).mentionAll, false); // 1:1 대화
  assert.deepEqual(editRequest(m, '@ALL 옛 호출'), { body: '@ALL 옛 호출', expectedBodyRev: 3, mentionAll: true });
  // App 의 edit 액션이 이 본문을 쓰고, EditBox 가 정한 멘션을 넘깁니다.
  const app = read('src/App.jsx');
  assert.match(app, /edit: \(m, body, picks = null\) => act\(async \(\) => applyUpdated\(roomId, m\.id, \(await api\('PATCH', `\/api\/rooms\/\$\{roomId\}\/messages\/\$\{m\.id\}`,\s+editRequest\(m, body, picks, snapRef\.current\?\.room\?\.kind === 'dm'\)\)\)\?\.message\)\)/);
  const message = read('src/components/Message.jsx');
  assert.match(message, /onSave=\{\(body, picks\) => ctx\.onEdit\(editing, body, picks\)\}/);
  assert.match(message, /if \(picker\.onKeyDown\(e\)\) return;/);
  assert.match(message, /if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return; \/\/ 한글 조합 중/);
  for (const file of ['src/components/Room.jsx', 'src/components/ThreadPanel.jsx']) assert.match(read(file), /online: \(\) => !!latest\.current\.connected/);
});

test('글 고치기 요청은 내용 계층에서 AI 호출을 잠긴 덩어리와 서버 경로에 함께 싣고, 안 보내면 지움', () => {
  const content = read('core/content.mjs');
  const edit = content.slice(content.indexOf('async #sealEdit('), content.indexOf('async #sealDecision('));
  assert.match(edit, /if \(aiMentions\?\.length\) next\.aiMentions = aiMentions;/);
  assert.match(edit, /\.\.\.\(aiMentions \? \{ aiMentions \} : \{\}\)/);
  assert.match(edit, /kind !== 'chat' \|\| message\.authorIsAi/);
  // 방 서버 시험이 쓰는 사본도 같은 코드여야 합니다(server/test/support/content.mjs).
  assert.equal(readFileSync(new URL('../../server/test/support/content.mjs', import.meta.url), 'utf8'), content);
});

test('글 고치기: "@Everyone" 은 모두를, 이름이 everyone 인 구성원을 부르면 그 사람만', () => {
  const message = { id: 9, kind: 'chat', authorId: 1, bodyRev: 2, body: '', meta: {} };
  const edit = (text, list, kind = 'chat') => { const { mentions, mentionAll } = editMentions({ text, message: { ...message, kind }, members: list, userId: 1 }); return { mentions, mentionAll }; };
  const named = [...members, M(6, 'everyone')];
  for (const kind of ['chat', 'question']) {
    assert.deepEqual(edit('@Everyone please check', members, kind), { mentions: [], mentionAll: true });
    assert.deepEqual(edit('@everyone please check', named, kind), { mentions: [6], mentionAll: false });
    assert.deepEqual(edit('@ALL please check', named, kind), { mentions: [], mentionAll: true });
  }
  // 새 글도 같은 함수로 정해요
  assert.match(read('src/components/Composer.jsx'), /mentionAll: !dm && others\.some\(\(m\) => !m\.disabled\) && callsEveryone\(text, members, placedSvc\)/);
});

test('후보 차례: 친 글자로 시작하는 이름이 있으면 모두 줄은 그 아래, "@" 만 쳤으면 맨 위', () => {
  const list = [me, M(2, 'Steve'), M(3, 'Eve', { ai: 'claude', aiMentionStatus: 'online' }), M(4, 'Allen'), M(5, '전하나'), M(6, '가나', { ai: 'codex', aiMentionStatus: 'online', botAlias: 'Evening' })];
  const rows = (query, svc = []) => mentionCandidates({ query, members: list, others: list.slice(1), all: true, ai: true, svc }).map((m) => (m.all ? '모두' : m.aiMention ? `봇:${m.mentionName}` : m.name));
  assert.equal(rows('')[0], '모두');
  for (const q of ['e', 'ev', 'eve', 'EVE']) assert.deepEqual(rows(q).slice(0, 4), ['Eve', '봇:Eve님의 봇', '봇:Evening', '모두'], q);
  assert.equal(rows('eve').at(-1), 'Steve', '이름 가운데만 맞으면 모두 줄 아래');
  assert.deepEqual(rows('al').slice(0, 2), ['Allen', '모두']);
  assert.deepEqual(rows('전').slice(0, 2), ['전하나', '모두']);
  assert.deepEqual([rows('every')[0], rows('everyone')[0], rows('모두')[0]], ['모두', '모두', '모두']);
  assert.deepEqual([rows('all').slice(0, 2), rows('ALL')[0]], [['모두', 'Allen'], '모두'], '끝까지 쳤으면 모두가 먼저');
  assert.deepEqual(['everyone', '전체'].map((q) => rows(q, [{ svcBot: true, id: 9, name: `${q} 알림` }])), [['모두', 'everyone 알림'], ['모두', '전체 알림']]);
  assert.deepEqual(rows('every', [{ svcBot: true, id: 9, name: 'Every Day' }]), ['Every Day', '모두'], '서비스 봇도');
});

test('글 고치기: 사용 중지된 사람·봇 별칭·서비스 봇 이름은 모두 부르기가 아니고, 코드 안도 아니에요', () => {
  const message = { id: 9, kind: 'question', authorId: 1, bodyRev: 2, body: '', meta: {} };
  const list = [...members, M(6, 'Everyone Kim', { disabled: true }), M(7, '마루', { botAlias: 'Everyone Helper', ai: 'claude', aiMentionStatus: 'online' })];
  const all = (text) => editMentions({ text, message, members: list, userId: 1, svcBots: [{ id: 3, name: 'Everyone Digest' }] }).mentionAll;
  for (const text of ['@Everyone Kim 확인', '@Everyone Helper 확인', '@Everyone Digest 확인', '`@everyone` 은 이렇게 써요']) assert.equal(all(text), false, text);
  assert.equal(all('@Everyone 확인'), true);
  assert.equal(editRequest(message, '`@all`').mentionAll, false);
});
