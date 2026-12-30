// 대화 안 찾기(#5a, ⌘F): 일치 자리, 접힌 칸(생각·도구·고친 파일·묶음)이 찾는 말을 품는지, 이동, 개수 글, 화면 연결
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { textMatches, partMatches, entryMatches, findRanges, stepIndex, findCount } from '../src/lib/chatFind.js';

test('일치 자리: 대소문자 무시, 겹치지 않게, 빈 말은 없음', () => {
  assert.deepEqual(textMatches('Error error ERROR', 'error'), [0, 6, 12]);
  assert.deepEqual(textMatches('aaaa', 'aa'), [0, 2]);
  assert.deepEqual(textMatches('글자', ''), []);
  assert.deepEqual(textMatches(undefined, 'x'), []);
});

test('접힌 칸이 찾는 말을 품는지: 생각·도구(입력·출력)·고친 파일·할 일·묶음', () => {
  assert.equal(partMatches({ kind: 'thinking', text: '캐시를 비워야 해' }, '캐시'), true);
  assert.equal(partMatches({ kind: 'tool', label: '명령 실행', target: 'npm test', input: 'npm test', output: 'FAIL src/a.test.js' }, 'fail'), true);
  assert.equal(partMatches({ kind: 'diff', file: 'a.js', diff: '+const timeout = 5' }, 'timeout'), true);
  assert.equal(partMatches({ kind: 'todo', items: [{ text: '시험 고치기' }] }, '시험'), true);
  assert.equal(partMatches({ kind: 'group', items: [{ kind: 'tool', output: 'nope' }, { kind: 'tool', output: 'needle' }] }, 'needle'), true);
  assert.equal(partMatches({ kind: 'tool', output: 'nothing' }, 'needle'), false);
  assert.equal(partMatches({ kind: 'thinking', text: 'x' }, '  '), false);
});

test('기록 줄 수와 이동·개수 글', () => {
  const entries = [{ type: 'me', text: '빌드가 깨져' }, { type: 'ai', text: '고쳤어요', parts: [{ kind: 'tool', output: '빌드 성공' }] }, { type: 'shell', command: 'ls', output: 'build' }];
  assert.equal(entryMatches(entries, '빌드'), 2);
  assert.equal(entryMatches(entries, 'build'), 1);
  assert.equal(stepIndex(-1, 3, 1), 0);
  assert.equal(stepIndex(-1, 3, -1), 2);
  assert.equal(stepIndex(2, 3, 1), 0);
  assert.equal(stepIndex(0, 3, -1), 2);
  assert.equal(stepIndex(0, 0, 1), -1);
  assert.equal(findCount(1, 12), '2/12');
  assert.equal(findCount(-1, 0), '0개');
});

test('화면 연결: ⌘F 는 그 대화 안(기록·입력칸)에서만 받고, 찾는 동안 접힌 칸을 펼침', () => {
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /e\.metaKey && !e\.ctrlKey && !e\.altKey && !e\.shiftKey && e\.code === 'KeyF'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); openFind\(\);/);
  assert.match(chat, /<FindQuery\.Provider value=/);
  assert.match(chat, /highlightOwner|ai-find-now/);
  assert.match(chat, /focused/);
  const parts = readFileSync(new URL('../src/components/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(parts, /const open = own \|\| match;/);
  // 생각·도구·묶음·고친 파일·활동 5곳(글 사이의 일 한 줄은 TurnProgress.jsx StepFold 가 useFoundAny 로)
  assert.equal((parts.match(/match=\{useFound\(/g) || []).length, 5);
  assert.match(readFileSync(new URL('../src/components/TurnProgress.jsx', import.meta.url), 'utf8'), /const open = useFoundAny\(parts\) \|\| own;/);
});

test('찾기는 그린 글을 봐요: 끼워 넣은 말로 나눈 마지막 줄은 앞 묶음에 보인 첫 답을 뺀 글(shownText)로 셈', () => {
  const tail = { id: 'a1', type: 'ai', text: '첫 답이에요\n\n끝 답이에요', shownText: '끝 답이에요', parts: [] };
  assert.equal(entryMatches([tail], '첫 답'), 0, '보이지 않는 첫 답은 세지 않음');
  assert.equal(entryMatches([tail], '끝 답'), 1);
  assert.equal(entryMatches([{ ...tail, shownText: undefined }], '첫 답'), 1, '나누지 않은 줄은 예전처럼 text');
});

test('화면에서 찾기: 이름 때문에 나뉜 내 말풍선은 이어서 찾고, 다른 글끼리는 잇지 않음', () => {
  const said = {};
  const node = (nodeValue, box = null) => ({ nodeValue, parentElement: { closest: () => box } });
  const nodes = [node('먼저 ', said), node('/', said), node('review', said), node(' 하고', said), node('/'), node('review 끝')];
  const doc = {
    createTreeWalker: () => { let i = 0; return { nextNode: () => nodes[i++] || null }; },
    createRange: () => ({ setStart(n, at) { this.from = [nodes.indexOf(n), at]; }, setEnd(n, at) { this.to = [nodes.indexOf(n), at]; } }),
  };
  const found = (q) => findRanges({}, q, { doc }).map((r) => [...r.from, ...r.to]);
  assert.deepEqual(found('/review'), [[1, 0, 2, 6]]);
  assert.deepEqual(found('먼저 /review 하'), [[0, 0, 3, 2]]);
  assert.deepEqual(found('review'), [[2, 0, 2, 6], [5, 0, 5, 6]]);
  assert.equal(findRanges({}, 'review', { doc, limit: 1 }).length, 1);
});
