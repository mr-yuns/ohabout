import test from 'node:test';
import assert from 'node:assert/strict';
import { agentSlashAt, replaceSlash, skillsIn, slashItemsAt } from '../src/lib/agentSlash.js';

const ITEMS = [
  { group: 'command', kind: 'app', name: 'clear', act: 'new' },
  { group: 'command', kind: 'app', name: 'model', act: 'model' },
  { group: 'command', kind: 'command', name: 'context' },
  { group: 'skill', kind: 'command', name: 'mybook:개인-위키' },
  { group: 'skill', kind: 'skill', name: 'review', path: '/s/review' },
  { group: 'mcp', kind: 'server', name: 'figma' },
];
const names = (list) => list.map((i) => i.name);

test('글 맨 앞과 중간에서 치는 "/이름"을 알아봐요', () => {
  assert.deepEqual(agentSlashAt('/mo', 3), { query: 'mo', start: 0, end: 3, lead: true });
  assert.deepEqual(agentSlashAt('확인해 주세요. /', 10), { query: '', start: 9, end: 10, lead: false });
  assert.equal(agentSlashAt('첫 줄\n/개', 6)?.query, '개');
});

test('경로와 낱말에 붙은 "/"는 명령이 아니에요', () => {
  for (const s of ['/usr/', '/usr/bin', 'and/or', 'https://a', '1/2', '', '글 ']) assert.equal(agentSlashAt(s, s.length), null, s);
});

test('"$"로는 목록이 뜨지 않아요(모든 AI 가 "/" 하나)', () => {
  assert.equal(agentSlashAt('이거 $re', 6), null);
  assert.equal(agentSlashAt('$re', 3), null);
});

test('글 중간에서는 거기서 되는 것만 보여요', () => {
  assert.equal(slashItemsAt(ITEMS, agentSlashAt('/', 1)).length, ITEMS.length);
  assert.deepEqual(names(slashItemsAt(ITEMS, agentSlashAt('글 /', 3))), ['mybook:개인-위키', 'review', 'figma', 'model']);
  assert.deepEqual(slashItemsAt(ITEMS, null), []);
});

test('고른 것은 치던 자리만 바꾸고 앞뒤 글은 그대로예요', () => {
  const text = '이 화면 /rev 해 줘';
  const at = agentSlashAt(text, 9);
  assert.deepEqual(replaceSlash(text, at, '/review '), { text: '이 화면 /review 해 줘', caret: 13 });
  assert.deepEqual(replaceSlash(text, at), { text: '이 화면 해 줘', caret: 5 });
});

test('글에 적힌 스킬만 찾아요', () => {
  assert.deepEqual(names(skillsIn('먼저 /review, 그리고 /figma 와 /nope', ITEMS)), ['review']);
  assert.deepEqual(skillsIn('먼저 $review', ITEMS), []);
});

test('긴 글에서도 바로 끝나요', () => {
  const t = performance.now();
  for (const s of ['/'.repeat(1e5), 'ㄱ'.repeat(1e5), ' /'.repeat(5e4)]) { agentSlashAt(s, s.length); skillsIn(s, ITEMS); }
  assert.ok(performance.now() - t < 500);
});
