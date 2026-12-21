// 세션 내용 찾기(#5b): 기록 줄 → 찾을 글, 맞는 구절, 뒤에서 차례로 읽기(최근 것부터·상한·다시 읽기), 찾기, 지우기, 홈 연결
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryTexts, snippetOf, SessionContentIndex } from '../electron/sessionContent.mjs';
import { claudeHistory } from '../electron/soloSessions.mjs';
import { readKoSource } from './koSource.mjs';

test('기록 줄 → 찾을 글: 내 말과 답 글만, 상한까지', () => {
  const entries = [{ id: 'h-1', type: 'me', text: '빌드 고쳐 줘' }, { id: 'h-2', type: 'ai', text: '고쳤어요' }, { id: 'h-3', type: 'error', text: '멈췄어요' }, { id: 'h-4', type: 'ai', text: '' }];
  assert.deepEqual(entryTexts(entries), [{ id: 'h-1', text: '빌드 고쳐 줘' }, { id: 'h-2', text: '고쳤어요' }]);
  assert.deepEqual(entryTexts(entries, 3), [{ id: 'h-1', text: '빌드 ' }]);
});

test('맞는 구절: 둘레 한 줄, 줄바꿈은 빈칸, 줄임표 없음', () => {
  const text = `${'가'.repeat(100)}\n찾을말\n${'나'.repeat(100)}`;
  const s = snippetOf(text, 101, 3, 20);
  assert.ok(s.includes('찾을말'));
  assert.ok(!s.includes('\n') && !s.includes('…'));
  assert.ok(s.length <= 20);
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
  assert.match(pal, /<span className="palette-snippet">\{highlight\(hit\.snippet \|\| '', query\)\}<\/span>/);
  assert.match(pal, /onAgent\?\.\(it\.row, it\.hit \? \{ key: it\.row\.key, entryId: it\.hit\.entryId, query, n: Date\.now\(\) \} : null\)/);
  const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.match(home, /useEffect\(\(\) => \{ if \(homeJumpRef\) homeJumpRef\.current = setJump; \}\);/);
  assert.doesNotMatch(home, /solo-row-hit|soloContentSearch/);
  const chat = readKoSource(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /data-eid=\{e\.id\}/);
  assert.match(chat, /target: jump\.entryId/);
});
