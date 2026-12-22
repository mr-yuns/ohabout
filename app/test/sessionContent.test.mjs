// 세션 내용 찾기(#5b): 기록 줄 → 찾을 글, 맞는 구절, 뒤에서 차례로 읽기(최근 것부터·상한·다시 읽기), 찾기, 지우기, 홈 연결
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryTexts, snippetOf, SNIPPET_LEAD, SessionContentIndex } from '../electron/sessionContent.mjs';
import { claudeHistory, compactIds } from '../electron/soloSessions.mjs';
import { SoloRunner } from '../electron/soloRunner.mjs';
import { readKoSource } from './koSource.mjs';

test('기록 줄 → 찾을 글: 내 말과 답 글만, 상한까지', () => {
  const entries = [{ id: 'h-1', type: 'me', text: '빌드 고쳐 줘' }, { id: 'h-2', type: 'ai', text: '고쳤어요' }, { id: 'h-3', type: 'error', text: '멈췄어요' }, { id: 'h-4', type: 'ai', text: '' }];
  assert.deepEqual(entryTexts(entries), [{ id: 'h-1', text: '빌드 고쳐 줘' }, { id: 'h-2', text: '고쳤어요' }]);
  assert.deepEqual(entryTexts(entries, 3), [{ id: 'h-1', text: '빌드 ' }]);
});

test('맞는 구절: 한 줄, 줄바꿈은 빈칸, 앞뒤를 잘랐으면 줄임표', () => {
  const text = `${'가'.repeat(100)}\n찾을말\n${'나'.repeat(100)}`;
  const s = snippetOf(text, 101, 3, 20);
  assert.ok(s.includes('찾을말'));
  assert.ok(!s.includes('\n'));
  assert.ok(s.startsWith('…') && s.endsWith('…'));
  assert.ok(s.length <= 20 + 2);
});

test('맞는 구절: 맞은 낱말은 앞쪽 몇 글자 안에(좁은 목록·⌘K 에서 잘리지 않게), 낱말 경계가 가까우면 거기서', () => {
  const long = '오늘 작업은 여러 가지가 있었는데 그중에서 제품 카탈로그 화면을 다시 만들고 목록을 정리하는 일이 가장 컸어요. 나머지는 다음에 해요.';
  const at = long.indexOf('카탈');
  const s = snippetOf(long, at, 2);
  assert.ok(s.startsWith('…'));
  const shown = s.indexOf('카탈');
  assert.ok(shown >= 1 && shown <= SNIPPET_LEAD + 1, `맞은 낱말이 ${shown} 번째`);
  assert.equal(s, '…그중에서 제품 카탈로그 화면을 다시 만들고 목록을 정리하는 일이 가장 컸어요. 나머지는 다음에 해요.');
  // 낱말 가운데서 맞아도 그 낱말이 시작하는 곳부터(앞 몇 글자 안이면)
  const mid = '앞에 있는 긴 설명은 지나가고 신제품카탈로그 정리';
  assert.equal(snippetOf(mid, mid.indexOf('카탈'), 2), '…지나가고 신제품카탈로그 정리');
  // 빈칸 없는 긴 글이면 맞은 자리 앞 SNIPPET_LEAD 자부터
  const plain = 'x'.repeat(50) + '카탈' + 'y'.repeat(5);
  assert.equal(snippetOf(plain, 50, 2), '…' + 'x'.repeat(SNIPPET_LEAD) + '카탈' + 'y'.repeat(5));
});

test('맞는 구절: 짧은 글·글 처음·글 끝', () => {
  assert.equal(snippetOf('카탈로그', 0, 2), '카탈로그'); // 짧은 글: 줄임표 없음
  assert.equal(snippetOf('카탈로그 화면을 고쳐 줘', 0, 2), '카탈로그 화면을 고쳐 줘'); // 글 처음
  const head = '카탈로그 ' + '내용 '.repeat(40);
  const h = snippetOf(head, 0, 2);
  assert.ok(h.startsWith('카탈로그') && h.endsWith('…')); // 처음이면 앞 줄임표 없음, 뒤를 잘랐으면 뒤 줄임표
  const tail = '설명 '.repeat(40) + '마지막은 카탈';
  const tl = snippetOf(tail, tail.length - 2, 2);
  assert.ok(tl.startsWith('…') && tl.endsWith('마지막은 카탈'));
  assert.ok(tl.indexOf('카탈') <= SNIPPET_LEAD + 1);
  const short = '짧은 앞말 카탈';
  assert.equal(snippetOf(short, short.indexOf('카탈'), 2), '짧은 앞말 카탈'); // 앞이 SNIPPET_LEAD 자 안이면 자르지 않음
});

const tick = () => new Promise((r) => setTimeout(r, 5));

// 아래 세 시험은 예전에 연결한 모델(ai 'llm') 대화로 시험했어요. 그 모델을 없애 색인이 받는 Codex 대화로 바꿨습니다.
test('개인 대화가 갱신될 때 기존 색인의 공간을 다시 써서 최신 답변을 찾는다', async () => {
  const session = { ai: 'codex', id: 'a', key: 'solo:codex:a', at: 1 };
  let text = '지난 답변';
  const index = new SessionContentIndex({ delayMs: 0, limits: { total: text.length },
    read: async () => [{ id: 'answer', type: 'ai', text }] });
  index.sync([session]);
  await index.running;
  text = '다음 답변';
  index.sync([{ ...session, at: 2 }]);
  await index.running;
  assert.equal(index.find('다음')[0]?.entryId, 'answer');
  assert.deepEqual(index.find('지난'), []);
});

test('검색 중인 세션 목록을 다시 읽거나 삭제해도 이전 답변이 중복 색인되거나 되살아나지 않는다', async () => {
  const rows = ['a', 'b'].map(id => ({ ai: 'codex', key: id, id, at: 1 }));
  let finish;
  const first = new Promise(resolve => { finish = resolve; });
  const reads = [];
  const index = new SessionContentIndex({ delayMs: 0, read: async (_, id) => {
    reads.push(id);
    if (id === 'a') await first;
    return [{ id, type: 'ai', text: '찾을 답변' }];
  } });
  index.sync(rows);
  index.sync(rows.map(row => ({ ...row })));
  index.remove('codex', 'a');
  index.sync([]);
  finish();
  await index.running;
  assert.deepEqual(reads, ['a']);
  assert.deepEqual(index.find('답변'), []);
});

test('검색 중 같은 세션에서 새 답변이 도착하면 최신 기록만 한 번 다시 읽는다', async () => {
  const row = { ai: 'codex', key: 'k', id: 'a', at: 1 };
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  let reads = 0;
  const index = new SessionContentIndex({ delayMs: 0, read: async () => {
    const first = ++reads === 1;
    if (first) await waiting;
    return [{ id: 'answer', type: 'ai', text: first ? '이전 답변' : '최신 답변' }];
  } });
  index.sync([row]);
  index.sync([row]);
  index.sync([{ ...row, at: 2 }]);
  index.sync([{ ...row, at: 2 }]);
  release();
  await index.running;
  assert.equal(reads, 2);
  assert.deepEqual(index.find('이전'), []);
  assert.equal(index.find('최신')[0]?.key, 'k');
});

test('색인: 최근 세션부터 읽고 찾기, 새로 쓴 세션은 다시 읽고, 사라진 세션은 빼고, 지우기', async () => {
  const reads = [];
  const store = { 'claude:a': [{ id: 'h-a1', type: 'me', text: '결제 오류를 고쳐 줘' }], 'codex:b': [{ id: 'h-b1', type: 'ai', text: 'Timeout 을 늘렸어요' }] };
  let changed = 0;
  const idx = new SessionContentIndex({ read: async (ai, id) => { reads.push(`${ai}:${id}`); return store[`${ai}:${id}`] || []; }, delayMs: 0, onChange: () => { changed += 1; } });
  const rows = [{ key: 'solo:claude:a', ai: 'claude', id: 'a', at: 1 }, { key: 'solo:codex:b', ai: 'codex', id: 'b', at: 2 }];
  const p = idx.sync(rows);
  assert.deepEqual(p, { busy: true, done: 0, total: 2 });
  await idx.running;
  assert.deepEqual(reads, ['codex:b', 'claude:a']); // 최근 것부터
  assert.ok(changed >= 2);
  assert.deepEqual(idx.find('timeout'), [{ key: 'solo:codex:b', ai: 'codex', id: 'b', entryId: 'h-b1', snippet: 'Timeout 을 늘렸어요' }]);
  assert.equal(idx.find('결제')[0].entryId, 'h-a1');
  assert.deepEqual(idx.find('a'), []); // 한 글자는 찾지 않음
  // 같은 목록이면 다시 읽지 않고, 새로 쓴 세션(at 바뀜)만 다시 읽음
  idx.sync(rows);
  assert.equal(idx.running, null);
  store['claude:a'] = [{ id: 'h-a2', type: 'ai', text: '결제를 다시 확인했어요' }];
  idx.sync([{ ...rows[0], at: 5 }, rows[1]]);
  await idx.running;
  assert.equal(idx.find('결제')[0].entryId, 'h-a2');
  // 목록에서 사라지면 빼고, 지우면 그 항목만, clear 는 모두
  idx.sync([rows[1]]);
  assert.deepEqual(idx.find('결제'), []);
  idx.remove('codex', 'b');
  assert.deepEqual(idx.find('timeout'), []);
  idx.sync(rows);
  idx.clear();
  await tick();
  assert.deepEqual(idx.find('timeout'), []);
  assert.deepEqual(idx.progress(), { busy: false, done: 0, total: 0 });
});

test('색인: 세션 수·전체 글자 상한, 읽지 못한 세션은 건너뜀', async () => {
  const idx = new SessionContentIndex({ read: async (ai, id) => { if (id === 'bad') throw new Error('없음'); return [{ id: `h-${id}`, type: 'me', text: `${id} 단어 단어` }]; }, delayMs: 0, limits: { sessions: 2, total: 1000 } });
  idx.sync([{ key: 'k1', ai: 'claude', id: 'one', at: 3 }, { key: 'k2', ai: 'claude', id: 'bad', at: 2 }, { key: 'k3', ai: 'claude', id: 'three', at: 1 }]);
  await idx.running;
  assert.equal(idx.find('단어').length, 1); // 최근 2개만, bad 는 건너뜀
});

// SDK getSessionMessages 가 돌려주는 모양(0.3.336): 스킬 본문 같은 메타 메시지는 SDK 가 이미 돌려주지 않아요.
// 남는 메타 메시지는 사람이 보낸 channel·voice-call·slack-ping 등(origin 으로 남김)이고 is_meta: true 가 붙어요. 요약본은 isCompactSummary·is_meta.
const claudeFixture = () => [
  { type: 'user', uuid: 'u1', message: { content: '카탈로그 화면 고쳐 줘' } },
  { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: '고쳤어요' }] } },
  { type: 'user', uuid: 'u2', isCompactSummary: true, is_meta: true, message: { content: 'This session is being continued from a previous conversation that ran out of context. 결제 모듈 요약' } },
  { type: 'user', uuid: 'u3', is_meta: true, origin: { kind: 'voice-call' }, message: { content: '음성으로 말한 결제 얘기' } },
  { type: 'user', uuid: 'u4', is_meta: true, origin: { kind: 'channel' }, message: { content: '채널에서 보낸 배포 얘기' } },
  { type: 'user', uuid: 'u5', message: { content: '이어서 결제 화면도' } },
  { type: 'assistant', uuid: 'a5', message: { content: [{ type: 'text', text: '결제 화면을 바꿨어요' }] } },
];

test('Claude 요약본 번호: 글이 아니라 isCompactSummary 표시로 알아보고, is_meta 만 붙은 줄(사람이 보낸 channel·음성 메시지)은 두어요', () => {
  assert.deepEqual([...compactIds(claudeFixture())], ['h-u2']);
  assert.deepEqual([...compactIds([{ type: 'assistant', uuid: 'x', isCompactSummary: true }, { type: 'user', uuid: 'y', message: { content: 'This session is being continued from a previous conversation' } }])], []);
});

test('색인: Claude 대화 요약본만 빼고(지난 대화 보기는 그대로), 진짜 내 말·답과 channel·음성 메시지는 찾아요', async () => {
  const messages = claudeFixture();
  // 지난 대화 보기 변환은 바꾸지 않아요(요약본도 내 말 줄로 남음)
  assert.ok(claudeHistory(messages).some((e) => e.id === 'h-u2' && e.type === 'me'));
  const solo = new SoloRunner({ aiOk: {}, emit: () => {} }, { api: { claudeMessages: async () => messages } });
  const entries = await solo.content.read('claude', 's1', '/w');
  const texts = entryTexts(entries);
  assert.deepEqual(texts.map((x) => x.id), ['h-u1', 'h-a1', 'h-u3', 'h-u4', 'h-u5', 'h-a5'], '요약본(h-u2)만 색인하지 않음');
  const idx = new SessionContentIndex({ delayMs: 0, read: async () => entries });
  idx.sync([{ key: 'solo:claude:s1', ai: 'claude', id: 's1', at: 1 }]);
  await idx.running;
  assert.deepEqual(idx.find('모듈 요약'), []);
  assert.equal(idx.find('결제')[0].entryId, 'h-u3');
  assert.equal(idx.find('배포 얘기')[0].entryId, 'h-u4');
});

test('색인: Codex 는 thread/read 의 내 말(userMessage)을 그대로 써요(주입 메시지는 그 안에 없음)', async () => {
  const turns = [{ id: 't1', status: 'completed', items: [
    { type: 'userMessage', id: 'i1', content: [{ type: 'text', text: '카탈로그 정리해 줘' }] },
    { type: 'contextCompaction', id: 'c1' },
    { type: 'agentMessage', id: 'i2', text: '정리했어요' },
  ] }];
  const solo = new SoloRunner({ aiOk: {}, emit: () => {} }, { api: { codexAllTurns: async () => turns } });
  const texts = entryTexts(await solo.content.read('codex', 'th', '/w'));
  assert.deepEqual(texts.map((x) => x.text), ['카탈로그 정리해 줘', '정리했어요']);
});

test('맞는 구절: 이모지(두 칸짜리 글자)를 반으로 자르지 않아요', () => {
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  const a = 'a' + '😀'.repeat(20) + 'b카탈로그';
  const s1 = snippetOf(a, a.indexOf('카탈'), 2);
  assert.ok(!lone.test(s1), s1);
  assert.ok(s1.includes('카탈'));
  const b = '카탈' + 'x'.repeat(87) + '😀😀😀';
  const s2 = snippetOf(b, 0, 2);
  assert.ok(!lone.test(s2), s2);
  for (let k = 0; k < 6; k += 1) { const c = '😀'.repeat(k) + '가'.repeat(7) + '카탈' + '😀'.repeat(60); const s3 = snippetOf(c, c.indexOf('카탈'), 2); assert.ok(!lone.test(s3), `${k}: ${s3}`); }
});

test('찾기: 소문자로 바꾸면 길이가 바뀌는 글자(İ)가 앞에 있어도 구절에 맞은 낱말이 보여요', async () => {
  const text = 'İ'.repeat(20) + ' 다음에 카탈로그 정리';
  assert.notEqual(text.toLowerCase().length, text.length);
  const idx = new SessionContentIndex({ delayMs: 0, read: async () => [{ id: 'e1', type: 'me', text }] });
  idx.sync([{ key: 'k', ai: 'claude', id: 'x', at: 1 }]);
  await idx.running;
  const hit = idx.find('카탈')[0];
  assert.equal(hit.snippet, '…다음에 카탈로그 정리');
});

test('찾기: NFD 로 적힌 글도 찾은 구절의 자리가 어긋나지 않아요', async () => {
  const text = '파일 ' + '가나다라마바사'.normalize('NFD').repeat(6) + ' 다음에 카탈로그';
  const idx = new SessionContentIndex({ delayMs: 0, read: async () => [{ id: 'e1', type: 'me', text }] });
  idx.sync([{ key: 'k', ai: 'claude', id: 'x', at: 1 }]);
  await idx.running;
  const hit = idx.find('카탈')[0];
  assert.ok(hit.snippet.indexOf('카탈') <= SNIPPET_LEAD + 1, hit.snippet);
});

test('Claude 지난 대화 변환과 같은 번호(h-<uuid>)로 색인해 그 자리로 옮길 수 있음', () => {
  const entries = claudeHistory([{ type: 'user', uuid: 'u1', message: { content: '로그인 버그' } }]);
  assert.deepEqual(entryTexts(entries), [{ id: 'h-u1', text: '로그인 버그' }]);
});

test('연결: 홈 실행부가 색인을 지우는 때(로그아웃·삭제), IPC, 목록의 구절과 자리 옮기기', () => {
  const solo = readKoSource(new URL('../electron/soloRunner.mjs', import.meta.url), 'utf8');
  assert.match(solo, /this\.source\?\.reset\(\);\n\s*this\.content\?\.clear\(\);/);
  assert.match(solo, /this\.content\?\.remove\(c\.ai, c\.sessionId\);/);
  const main = readKoSource(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /handle\('solo:contentSearch'/);
  // 대화 내용 찾기는 ⌘K 의 '에이전트 작업' 묶음(2026-12-21 소유자: 목록 위 찾기 칸 없음): 찾은 구절을 보이고, 누르면 그 자리로
  const pal = readKoSource(new URL('../src/dialogs/SearchPalette.jsx', import.meta.url), 'utf8');
  assert.match(pal, /const run = \(\) => window\.room\.soloContentSearch\(cq\)\.then\(/);
  assert.match(pal, /<span className="palette-snippet">\{highlight\(hit\.snippet \|\| '', String\(query \|\| ''\)\.replace\(\/\\s\+\/g, ' '\)\)\}<\/span>/); // 구절처럼 빈칸을 한 칸으로 줄여 강조
  assert.match(pal, /onAgent\?\.\(it\.row, it\.hit \? \{ key: it\.row\.key, entryId: it\.hit\.entryId, query, n: Date\.now\(\) \} : null\)/);
  const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.match(home, /useEffect\(\(\) => homeJump\?\.attach\(setJump\), \[homeJump\]\);/);
  assert.doesNotMatch(home, /solo-row-hit|soloContentSearch/);
  const chat = readKoSource(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /data-eid=\{e\.id\}/);
  assert.match(chat, /target: jump\.entryId/);
});
