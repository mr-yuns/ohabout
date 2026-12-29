// 답이 흐르는 동안 위로 올려 읽는 사람의 글을 접지 않음(lib/turnHold.js·turnProgress.js heldTurn, Mac·폰 공용)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nextHold, spotDelta } from '../src/lib/turnHold.js';
import { holdTurn, quietTurn } from '../src/lib/turnProgress.js';
import { setLocale } from '../core/i18n/index.mjs';

setLocale('ko');
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const say = (id, text = `${id} 번째 말이에요`) => ({ id, kind: 'text', text });
const tool = (id, group = 'command', x = {}) => ({ id, kind: 'tool', tool: group, label: group, group, target: id, status: 'done', ...x });
const ids = (list) => list.map((p) => p.id);
const shape = (q) => [{ past: ids(q.past), shown: ids(q.shown) }, ...(q.more || []).map((g) => ({ past: ids(g.past), shown: ids(g.shown) }))];
const base = [say('a'), tool('r', 'read'), say('b')];

test('맨 아래를 보고 있으면 예전처럼 지난 말이 접힘', () => {
  assert.deepEqual(shape(quietTurn([...base, tool('c'), say('d')])), [{ past: ['a', 'r', 'b', 'c'], shown: ['d'] }]);
});

test('읽는 동안: 보이던 글이 남고, 위의 접은 줄은 그대로이며, 새 일은 그 글 아래 제 줄로', () => {
  const hold = holdTurn([base]);
  const before = quietTurn(base);
  const q = quietTurn([...base, tool('c1'), tool('c2'), say('d'), tool('c3', 'command', { status: 'running' })], { hold });
  assert.deepEqual(shape(q), [{ past: ['a', 'r'], shown: ['b'] }, { past: ['c1', 'c2'], shown: ['d'] }, { past: ['c3'], shown: [] }]);
  assert.equal(q.label, before.label, '위의 줄은 글도 그대로');
  assert.equal(q.more[0].label, '명령 2개 실행');
  assert.deepEqual(shape(quietTurn([...base, tool('c1'), tool('c2'), say('d')])), [{ past: ['a', 'r', 'b', 'c1', 'c2'], shown: ['d'] }], '놓아주면 한 줄로');
});

test('읽기 시작할 때 이미 한 줄에 들어 있던 일은 그 줄에 남고, 말이 한꺼번에 둘 와도 둘 다 보임', () => {
  const list = [say('b'), tool('c')];
  const hold = holdTurn([list]);
  assert.deepEqual(shape(quietTurn(list, { hold })), [{ past: ['c'], shown: ['b'] }]);
  assert.deepEqual(shape(quietTurn([...list, tool('e'), say('f'), say('g')], { hold })), [{ past: ['c'], shown: ['b'] }, { past: ['e'], shown: ['f', 'g'] }]);
});

test('이미 접혀 있던 앞의 말은 읽는 동안에도 펼쳐지지 않고, 보이던 승인 줄은 답한 뒤에도 남음', () => {
  const ask = { id: 'q', kind: 'approval', state: 'pending' };
  const list = [ask, say('a'), tool('r', 'read'), say('b')];
  const hold = holdTurn([list]);
  assert.deepEqual(shape(quietTurn(list, { hold })), [{ past: ['a', 'r'], shown: ['q', 'b'] }]);
  assert.deepEqual(shape(quietTurn([{ ...ask, state: 'once' }, ...list.slice(1), tool('c')], { hold })), [{ past: ['a', 'r'], shown: ['q', 'b'] }, { past: ['c'], shown: [] }]);
});

test('아직 말이 없을 때 읽기 시작해도 뒤에 온 첫 말부터 지킴, 보조 에이전트 안의 일은 그 에이전트 줄에', () => {
  const list = [tool('g', 'agent', { status: 'running' })];
  const hold = holdTurn([list]);
  quietTurn([...list, say('b')], { hold });
  const q = quietTurn([...list, say('b'), tool('in', 'read', { parent: 'g', sub: true }), tool('c'), say('d')], { hold });
  assert.deepEqual(shape(q), [{ past: ['g', 'in'], shown: ['b'] }, { past: ['c'], shown: ['d'] }]);
});

test('막 시작한 생각은 읽는 동안에도 줄을 만들지 않음', () => {
  const hold = holdTurn([base]);
  assert.deepEqual(shape(quietTurn([...base, { id: 'k', kind: 'thinking', text: '', done: false }], { hold })), [{ past: ['a', 'r'], shown: ['b'] }, { past: [], shown: [] }]);
});

test('접지 않는 때: 읽기 시작하면 바로 전에 보이던 모습부터, 맨 아래로 오거나 차례가 끝나면 놓음', () => {
  const at = { turn: '', segs: [], hold: null };
  const step = (reading, turn, parts) => nextHold(at, { reading, turn, segs: [parts] });
  assert.equal(step(false, 's1', base), null);
  const next = [...base, tool('c'), say('d')];
  const hold = step(true, 's1', next); // 올린 것과 새 조각이 한 번에 그려짐
  assert.deepEqual([...hold.shown], ['b'], '올리기 전에 보이던 말');
  assert.equal(step(true, 's1', next), hold, '읽는 동안 같은 것');
  assert.equal(step(false, 's1', next), null, '맨 아래로 돌아옴');
  assert.notEqual(step(true, 's1', next), hold, '다시 올리면 그때부터 새로');
  assert.equal(step(true, '', []), null, '차례가 끝남');
});

test('다른 작업에 갔다 와도 읽던 글이 접혀 있지 않음', () => {
  const at = { turn: '', segs: [], hold: null };
  const hold = nextHold(at, { reading: true, turn: 'x1', segs: [base] });
  nextHold(at, { reading: true, turn: 'y1', segs: [[say('z')]] });
  assert.equal(nextHold(at, { reading: false, turn: 'x1', segs: [base] }), null, '돌아온 첫 그리기는 아직 자리를 모름');
  assert.equal(nextHold(at, { reading: true, turn: 'x1', segs: [base] }), hold);
  const again = { turn: '', segs: [], hold: null };
  assert.equal(nextHold(again, { reading: true, turn: 'x1', segs: [base] }), hold, '화면을 새로 열어도');
});

test('답이 끝나 접힐 때: 남은 글은 같은 높이에, 남은 글이 없으면 접은 줄이 맨 위에', () => {
  const seen = [{ text: '접히는 앞의 말', top: -40 }, { text: '마지막 답의 첫 줄', top: 300 }];
  assert.equal(spotDelta(seen, [{ text: '마지막 답의 첫 줄과 나머지', top: 52 }], -200), -248);
  assert.equal(spotDelta(seen, [{ text: '접히는 앞의 말', top: 900 }, { text: '접히는 앞의 말', top: -30 }], 0), 10, '같은 글이 여럿이면 가까운 것');
  assert.equal(spotDelta([{ text: '접히는 앞의 말', top: -40 }], [{ text: '다른 글이에요', top: 0 }], -200), -208);
  assert.equal(spotDelta(seen, [], null), null);
});

test('두 앱이 같은 계산을 쓰고, 도는 답의 모든 묶음에 넘김', () => {
  for (const [name, src, n] of [['Mac', read('../src/components/AiChat.jsx'), 2], ['폰', read('../../mobile/src/ui/AiParts.jsx'), 2]]) {
    assert.match(src, /useReading\((?:stick|nearBottom)/, name);
    assert.match(src, /useTurnHold\(\{ reading: reading && quiet,/, name);
    assert.equal(src.match(/ hold=\{hold\}/g).length, n, name);
    assert.match(src, /<ReadingSpot list=/, name);
  }
});
