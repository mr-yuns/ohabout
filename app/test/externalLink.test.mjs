// 맨 주소 끝의 문장부호·조사 떼기와 외부 링크 속성(src/lib/externalLink.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpuMs } from './support/cpu.mjs';
import { URL_MAX, externalLinkProps, linkParts, particleCuts, splitUrlTail } from '../src/lib/externalLink.js';

const cut = (s) => splitUrlTail(s).url;

test('문장 끝의 마침표·쉼표·느낌표·물음표·콜론·세미콜론은 주소가 아니다', () => {
  for (const p of ['.', ',', '!', '?', ':', ';', '...', '?!']) assert.equal(cut(`https://example.com/a${p}`), 'https://example.com/a', p);
});

test('주소 안의 점·물음표·쿼리는 그대로 둔다', () => {
  assert.equal(cut('https://example.com/a.b/c?x=1&y=2#z'), 'https://example.com/a.b/c?x=1&y=2#z');
  assert.equal(cut('https://example.com/a.html.'), 'https://example.com/a.html');
});

test('괄호가 주소 안에서 짝이 맞으면 유지하고, 바깥 괄호는 뗀다', () => {
  assert.equal(cut('https://en.wikipedia.org/wiki/Foo_(bar)'), 'https://en.wikipedia.org/wiki/Foo_(bar)');
  assert.equal(cut('https://en.wikipedia.org/wiki/Foo_(bar).'), 'https://en.wikipedia.org/wiki/Foo_(bar)');
  assert.equal(cut('https://example.com/a)'), 'https://example.com/a');
  assert.equal(cut('https://example.com/a).'), 'https://example.com/a');
  assert.equal(cut('https://en.wikipedia.org/wiki/Foo_(bar))'), 'https://en.wikipedia.org/wiki/Foo_(bar)');
});

test('영문 주소 뒤에 붙은 한글 조사는 뗀다', () => {
  assert.equal(cut('https://example.com/a를'), 'https://example.com/a');
  assert.equal(cut('https://example.com/a에서'), 'https://example.com/a');
  assert.equal(cut('https://example.com/a입니다.'), 'https://example.com/a');
  assert.equal(cut('https://example.com/a는,'), 'https://example.com/a');
});

test('포트 번호나 첫 화면 주소 뒤에 붙은 조사도 뗀다', () => {
  for (const s of ['http://localhost:3000에서', 'http://localhost:3000에서는', 'http://localhost:3000입니다.', 'http://localhost:3000으로']) assert.equal(cut(s), 'http://localhost:3000', s);
  for (const s of ['http://localhost:5173/을', 'http://localhost:5173/에서', 'http://localhost:5173/입니다.']) assert.equal(cut(s), 'http://localhost:5173/', s);
  assert.equal(cut('https://example.com을'), 'https://example.com');
  for (const s of ['http://localhost/을', 'http://127.0.0.1:8080/은', 'https://a.com:8443/이', 'https://github.com/로', 'https://github.com/를', 'www.b.com/은']) assert.equal(cut(s), s.slice(0, -1), s);
  for (const p of ['에서', '까지는', '입니다.', '한테']) assert.equal(cut(`https://github.com/${p}`), 'https://github.com/', p);
});

test('진짜 한글 경로와 검색어는 자르지 않는다', () => {
  for (const s of ['http://localhost:5173/문서', 'https://a.com/위키/서울', 'https://ko.wikipedia.org/wiki/이', 'https://a.com/docs/로', 'https://a.com/?q=도', 'https://한글.kr/문서', 'http://localhost:3000/문서/a']) assert.equal(cut(s), s, s);
});

test('기호 바로 뒤의 한글은 조사가 아니라 주소의 일부다', () => {
  for (const s of ['https://a.com/x/를', 'https://a.com/x/에서', 'https://a.com/w/SM-도', 'https://a.com/12-이랑', 'https://a.com/@이', 'https://a.com/a_은', 'https://a.com/x#로', 'https://a.com/?a=1,2,가', 'https://a.com/a+이', 'https://a.com/~이', 'https://a.com/?a=1&이']) assert.equal(cut(s), s, s);
  for (const [s, url] of [['https://a.b/c를', 'https://a.b/c'], ['https://a.b/c1에서', 'https://a.b/c1'], ['https://a.b/Foo_(bar)는', 'https://a.b/Foo_(bar)'], ['https://a.b/%EC%84%9C을', 'https://a.b/%EC%84%9C'], ['https://a.b/c"를', 'https://a.b/c'], ["https://a.b/c'에서", 'https://a.b/c']]) assert.equal(cut(s), url, s);
});

test('겹조사도 뗀다', () => {
  for (const p of ['에서만', '에서의', '까지는', '까지만', '부터는', '로도', '으로도', '라는', '이라는', '이랑', '랑', '하고', '인지', '라서', '이라서', '에게는', '보다는', '한테', '한테는', '에선', '와는', '과는', '이지만', '인데요', '인가요', '이네요', '마다', '밖에', '라도', '이라도', '이라면', '로부터', '으로부터']) {
    assert.equal(cut(`https://a.com/x${p}`), 'https://a.com/x', p);
    assert.equal(cut(`https://a.com/x${p}.`), 'https://a.com/x', p);
    assert.ok(particleCuts(`src/a.js${p}`).includes('src/a.js'), p);
  }
  for (const s of ['https://a.com/wiki/인지', 'https://a.com/사용하고', 'https://a.com/?q=100엔', 'https://a.com/A이란', 'https://a.com/?q=하고', 'https://a.com/문서/제도']) assert.equal(cut(s), s, s);
});

test('파일 이름에서 뗄 수 있는 조사는 적게 뗀 것부터 모두 돌려준다(경로·카메라처럼 조사 글자로 끝나는 이름)', () => {
  assert.deepEqual(particleCuts('docs/경로도'), ['docs/경로', 'docs/경']);
  assert.deepEqual(particleCuts('docs/카메라는'), ['docs/카메라', 'docs/카메']);
  assert.deepEqual(particleCuts('src/a.js으로는'), ['src/a.js으로', 'src/a.js으', 'src/a.js']);
  assert.deepEqual(particleCuts('docs/이랑'), ['docs/이'], '빗금 바로 뒤는 이름');
  assert.deepEqual(particleCuts('src/a.js'), []);
});

test('긴 진짜 주소도 링크이고, 가장 나쁜 글에서도 멈칫하지 않는다', () => {
  const long = (n) => `https://mermaid.live/edit#pako:${'eNptkE'.repeat(20000)}`.slice(0, n);
  for (const n of [4001, 6000, URL_MAX, 20000, 50000]) assert.equal(cut(long(n)), long(n), String(n));
  assert.equal(cut(`${long(15000)}를.`), long(15000));
  assert.deepEqual(linkParts(`가 ${long(20000)} 나`).map((p) => p.href), [undefined, long(20000), undefined]);
  for (const end of [')', ').', ')를', ').를', ']', '.', 'a를.', ':1']) {
    for (const n of [URL_MAX, 30000]) {
      const ms = cpuMs(() => cut(`https://a.com/x${end.repeat(n)}`.slice(0, n)));
      assert.ok(ms < 100, `${end} ${n}: ${Math.round(ms)}ms`);
    }
  }
});

test('주소 안의 한글 경로는 조사 목록과 달라서 그대로 둔다', () => {
  assert.equal(cut('https://ko.wikipedia.org/wiki/대한민국'), 'https://ko.wikipedia.org/wiki/대한민국');
  assert.equal(cut('https://ko.wikipedia.org/wiki/한글이'), 'https://ko.wikipedia.org/wiki/한글이');
});

test('url + tail 은 원래 글자와 같다', () => {
  for (const s of ['https://a.com/x).', 'https://a.com/y를', 'https://a.com/z', 'https://a.com/(q)!', 'http://localhost:3000에서', 'http://localhost:5173/을.']) {
    const r = splitUrlTail(s);
    assert.equal(r.url + r.tail, s);
  }
  assert.equal(splitUrlTail('https://a.com/x).').tail, ').');
});

test('외부 링크: http/https 는 href 를 주되 누르면 화면 이동 없이 openExternal 로만 연다', () => {
  const opened = [];
  const props = externalLinkProps('https://a.com/x', (u) => opened.push(u));
  assert.equal(props.href, 'https://a.com/x');
  let prevented = 0;
  props.onClick({ preventDefault: () => prevented++ });
  props.onAuxClick({ preventDefault: () => prevented++ });
  assert.equal(prevented, 2);
  assert.deepEqual(opened, ['https://a.com/x']);
});

test('외부 링크: 다른 종류의 주소는 href 없이 role·tabIndex 와 Enter 로만 연다', () => {
  const opened = [];
  const props = externalLinkProps('javascript:alert(1)', (u) => opened.push(u));
  assert.equal(props.href, undefined);
  assert.equal(props.role, 'link');
  assert.equal(props.tabIndex, 0);
  props.onKeyDown({ key: 'Enter', preventDefault() {} });
  assert.equal(opened.length, 1);
});
