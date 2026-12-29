// 입력칸의 스킬·MCP 를 그림과 이름으로 보이는 자리(lib/slashMark.js): 보이는 값만 바뀌고 글은 "/이름" 그대로
import test from 'node:test';
import assert from 'node:assert/strict';
import { MARK, MARK_FONT, markBefore, markedAt, plainMarks, showMarks } from '../src/lib/slashMark.js';
import { composerTokens } from '../src/lib/composerToken.js';
import { slashNamesIn } from '../src/lib/agentSlash.js';
import { markFont } from '../scripts/mark-font.mjs';

const ITEMS = [
  { group: 'skill', kind: 'skill', name: 'review' }, { group: 'skill', kind: 'command', name: 'claude-skill' }, { group: 'skill', kind: 'skill', name: 'docs:문서' },
  { group: 'mcp', kind: 'server', name: 'figma' }, { group: 'mcp', kind: 'server', name: 'claude.ai Google Drive' },
  { group: 'command', kind: 'command', name: 'compact' },
];
const shown = (text) => showMarks(text, composerTokens(text, ITEMS));

test('이름 앞의 "/"만 같은 글자 수로 바뀌고, 읽으면 원래 글', () => {
  for (const text of ['/review 이거', '/claude-skill 이거', '먼저 /review 하고 /figma 도구를 써서', '/claude.ai Google Drive 도구를 써서 찾아 줘', '줄\n/review\n끝']) {
    const value = shown(text);
    assert.ok(value.includes(MARK), text);
    assert.equal(value.length, text.length);
    assert.equal(plainMarks(value), text);
  }
  for (const text of ['/compact 짧게', '/usr/review 를 봐', '/없는것', 'and/review', '']) assert.equal(shown(text), text);
});

test('영문 이름 뒤의 조사·문장 부호에도 그대로 이름이고, 다른 이름의 앞부분은 아님', () => {
  const names = (text) => slashNamesIn(text, ITEMS).map((x) => text.slice(x.start, x.end));
  for (const tail of ['ㄹ', '로', '로 봐 줘', ', 그다음', '.', ')']) assert.deepEqual(names(`보고 /review${tail}`), ['/review'], tail);
  for (const text of ['/reviewer', '/review-2', '/review2', '/figma2', '/review/a']) assert.deepEqual(names(text), [], text);
  assert.deepEqual(names('/docs:문서 /docs:문서들'), ['/docs:문서']);
});

test('한글로 끝나는 이름은 다 친 뒤(뒤에 무엇이 있을 때)에만 그림으로: 조합이 끊기지 않게', () => {
  assert.equal(shown('/docs:문서'), '/docs:문서');
  assert.equal(shown('/docs:문서 '), `${MARK}docs:문서 `);
});

test('이름 바로 뒤에서 지우면 한 덩어리로, 다른 자리와 명령에서는 글자 하나씩', () => {
  const text = '먼저 /review 하고', tokens = composerTokens(text, ITEMS);
  const value = shown(text);
  assert.deepEqual([markBefore(value, tokens, 10).start, markBefore(value, tokens, 10).end], [3, 10]);
  for (const at of [9, 11, 3, 0]) assert.equal(markBefore(value, tokens, at), null);
  assert.equal(markBefore(text, tokens, 10), null, '아직 그림이 아니면(막 친 이름) 글자 하나씩');
  assert.equal(markBefore('/compact', composerTokens('/compact', ITEMS), 8), null);
});

test('지금 치고 있는 이름은 다 친 뒤에 바꾸고, 이미 바뀐 이름은 커서가 끝에 있어도 그대로', () => {
  const text = '먼저 /review 하고', tokens = composerTokens(text, ITEMS), want = shown(text);
  assert.equal(markedAt(want, tokens, text, 10), text);
  assert.equal(markedAt(want, tokens, text, 11), want);
  assert.equal(markedAt(want, tokens, want, 10), want);
  const two = '/figma /review', both = composerTokens(two, ITEMS);
  assert.equal(markedAt(shown(two), both, two, 14), `${MARK}figma /review`);
});

test('그림 자리 글꼴은 만드는 스크립트의 결과와 같음', () => { assert.equal(MARK_FONT, markFont().toString('base64')); });

test('아주 긴 글에서도 길이에 비례', () => {
  for (const text of ['/ '.repeat(50000), `/${'a'.repeat(100000)}`, '/review '.repeat(12500), ' '.repeat(100000)]) {
    const t = performance.now();
    composerTokens(text, ITEMS);
    assert.ok(performance.now() - t < 500, text.slice(0, 9));
  }
});
