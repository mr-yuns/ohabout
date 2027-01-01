// 에이전트 대화의 그림을 크게 본 채 넘기는 차례(lib/agentPics.js)와 글이 없는 그림의 앞뒤(lib/shots.js aroundPic). 두 앱이 함께 써요
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatPics, dataPicId, dataPics, entryPics, findPic, markdownPics } from '../src/lib/agentPics.js';
import { aroundPic } from '../src/lib/shots.js';

const PNG = (s) => `data:image/png;base64,${s.repeat(8)}`;
const ids = (list) => list.map((x) => x.key);
const make = (p) => {
  if (p.kind === 'sent') return { f: { id: p.f.file } };
  if (p.kind === 'tool') return { f: { id: p.ref } };
  return { f: { id: p.kind === 'data' ? dataPicId(p.src) : p.path } };
};

test('Markdown 글의 그림만 골라요: 꾸밈 안의 것은 넣고, 코드 안의 것과 웹 주소는 빼고, 주소의 <…>·제목은 떼요', () => {
  const text = ['첫 줄 ![하나](/w/a.png) 와 **굵게 ![둘](/w/b.png "제목")**', '`![코드](/w/no.png)`', '```md', '![코드 상자](/w/no2.png)', '```', '- ![웹](https://x.test/a.png)', '> ![셋](<shots/세 번째.png>)'].join('\n');
  assert.deepEqual(markdownPics(text), [{ alt: '하나', target: '/w/a.png' }, { alt: '둘', target: '/w/b.png' }, { alt: '셋', target: 'shots/세 번째.png' }]);
  assert.deepEqual(markdownPics('그림 없는 글'), []);
  assert.deepEqual(markdownPics(null), []);
});

test('한 줄의 그림은 보이는 차례대로: 일(글·도구 결과) → 답 글 → 바뀐 그림 파일. 카드에 보인 답과 다른 파일은 빠져요', () => {
  const ai = {
    id: 'a', type: 'ai', text: '다 됐어요 ![답](/w/answer.png)', changed: [],
    parts: [{ id: '1', kind: 'text', text: '먼저 ![앞](/w/first.png)' }, { id: '2', kind: 'tool', group: 'imageGen', images: ['r1', 'r2'], status: 'done' }, { id: '3', kind: 'diff', file: 'out/chart.png', path: '/w/out/chart.png', status: 'done', added: 0, removed: 0 }, { id: '4', kind: 'diff', file: 'a.js', path: '/w/a.js', status: 'done', added: 1, removed: 0 }],
  };
  assert.deepEqual(entryPics(ai).map((p) => p.ref || p.path), ['/w/first.png', 'r1', 'r2', '/w/answer.png', '/w/out/chart.png']);
  assert.deepEqual(entryPics(ai).filter((p) => p.kind === 'tool').map((p) => [p.n, p.made]), [[1, true], [2, true]]);
  const me = { id: 'm', type: 'me', files: [{ file: 'a.txt' }, { file: 'b.png', image: true }] };
  assert.deepEqual(entryPics(me).map((p) => [p.f.file, p.i]), [['b.png', 1]], '묶음에서의 자리(i)는 파일까지 센 차례');
  assert.deepEqual(entryPics({ ...me, inCard: true }), []);
  assert.equal(entryPics(ai), entryPics(ai), '같은 줄은 한 번만 훑음');
});

test('폰이 받는 기록: 조각의 images 는 개수라 세지 않고, 결과 그림은 답 끝의 참조(images)로', () => {
  const e = { id: 'a', type: 'ai', text: `끝 ![표](${PNG('A')})`, parts: [{ id: '1', kind: 'tool', images: 2, status: 'done' }], images: ['r1', 'r2'], changed: 3 };
  assert.deepEqual(entryPics(e).map((p) => p.kind), ['data', 'tool', 'tool']);
});

test('폰이 받는 기록: 흐름에 이미 그린 그림(나뉜 차례는 차례 전체 turnParts)은 답 끝 모음에서 빼서 두 번 넘겨 보지 않아요', () => {
  const shot = (id, ref) => ({ id, kind: 'tool', group: 'browser', status: 'done', images: [ref] });
  // 끼워 넣은 말로 나뉜 차례의 마지막 줄: 조각은 뒤 묶음만, 그림 r1 은 앞 묶음(aiSteps 줄)에 있음
  const tail = { id: 't', type: 'ai', text: '끝', parts: [shot('2', 'r2')], turnParts: [shot('1', 'r1'), shot('2', 'r2')], images: ['r1', 'r2', 'r3'] };
  assert.deepEqual(entryPics(tail).filter((p) => p.kind === 'tool').map((p) => p.ref), ['r2', 'r3'], '뒤 묶음의 r2 는 조각에서 한 번, 흐름에 없는 r3 만 모음에서');
});

test('넘겨 볼 차례는 대화 전체로 이어지고, 한 줄에 같은 그림이 거듭 있으면 처음 것만, 열 수 없는 것은 빠져요', () => {
  const rows = [{ id: 'm1', type: 'me', files: [{ file: 's.png', image: true }] }, { id: 'a1', type: 'ai', text: '![x](/w/x.png) ![x](/w/x.png)', parts: [{ id: '1', kind: 'tool', images: ['r1'], status: 'done' }] }, { id: 'a2', type: 'ai', text: '![x](/w/x.png)' }];
  const list = chatPics(rows, make);
  assert.deepEqual(ids(list), ['m1|s.png', 'a1|r1', 'a1|/w/x.png', 'a2|/w/x.png']);
  assert.equal(findPic(list, 'a1', '/w/x.png').key, 'a1|/w/x.png');
  assert.equal(findPic(list, 'live', '/w/x.png').key, 'a2|/w/x.png', '모르는 줄이면 마지막으로 나온 자리');
  assert.equal(findPic(list, 'a1', 'none'), null);
  assert.deepEqual(ids(chatPics(rows, (p) => (p.kind === 'path' ? null : make(p)))), ['m1|s.png', 'a1|r1']);
});

test('앞뒤는 번호가 아니라 키로: 앞에 새 그림이 끼어도, 줄 번호가 바뀌어도 보던 그림에서 이어요', () => {
  const p = (row, id) => ({ key: `${row}|${id}`, row, f: { id } });
  const [a, b, c] = [p('1', 'a'), p('live~0', 'b'), p('3', 'c')];
  assert.deepEqual(aroundPic([a, b, c], b), { at: 1, prev: a, next: c });
  const older = p('0', 'z');
  assert.deepEqual(aroundPic([older, a, b, c], b), { at: 2, prev: a, next: c });
  const settled = p('2', 'b');
  assert.deepEqual(aroundPic([a, settled, c], b), { at: 1, prev: a, next: c }, '쓰던 답이 기록 줄이 됨');
  assert.deepEqual(aroundPic([a, c], b, { prev: a, next: c }), { at: -1, prev: a, next: c }, '목록에서 빠져도 앞뒤는 그대로');
  assert.deepEqual(aroundPic([c], b, { prev: a, next: c }), { at: -1, prev: null, next: c });
});

test('한 글의 data 그림: 누른 것에서 시작하고, 글에서 찾지 못하면 그것 하나만', () => {
  const text = `![가](${PNG('A')})\n\n![나](${PNG('B')}) ![파일](/w/a.png)`;
  const { start, list } = dataPics(text, PNG('B'), '나');
  assert.deepEqual(list.map((x) => x.f.name), ['가', '나']);
  assert.equal(start, list[1]);
  assert.equal(dataPics('', PNG('C'), '다').list.length, 1);
});
