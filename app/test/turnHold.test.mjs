// 답이 끝날 때 위로 올려 읽는 사람의 자리를 지킴(lib/turnHold.js, Mac·폰 공용)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spotDelta } from '../src/lib/turnHold.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('답이 끝나 높이가 달라질 때: 남은 글은 같은 높이에, 남은 글이 없으면 접은 줄이 맨 위에', () => {
  const seen = [{ text: '접히는 앞의 말', top: -40 }, { text: '마지막 답의 첫 줄', top: 300 }];
  assert.equal(spotDelta(seen, [{ text: '마지막 답의 첫 줄과 나머지', top: 52 }], -200), -248);
  assert.equal(spotDelta(seen, [{ text: '접히는 앞의 말', top: 900 }, { text: '접히는 앞의 말', top: -30 }], 0), 10, '같은 글이 여럿이면 가까운 것');
  assert.equal(spotDelta([{ text: '접히는 앞의 말', top: -40 }], [{ text: '다른 글이에요', top: 0 }], -200), -208);
  assert.equal(spotDelta(seen, [], null), null);
});

test('두 앱이 같은 자리 맞춤을 씀', () => {
  for (const [name, src] of [['Mac', read('../src/components/AiChat.jsx')], ['폰', read('../../mobile/src/ui/AiParts.jsx')]]) assert.match(src, /<ReadingSpot list=/, name);
});
