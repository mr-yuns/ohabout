// 맨 주소 끝의 문장부호·조사 떼기와 외부 링크 속성(src/lib/externalLink.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { externalLinkProps, splitUrlTail } from '../src/lib/externalLink.js';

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

test('주소 안의 한글 경로는 조사 목록과 달라서 그대로 둔다', () => {
  assert.equal(cut('https://ko.wikipedia.org/wiki/대한민국'), 'https://ko.wikipedia.org/wiki/대한민국');
  assert.equal(cut('https://ko.wikipedia.org/wiki/한글이'), 'https://ko.wikipedia.org/wiki/한글이');
});

test('url + tail 은 원래 글자와 같다', () => {
  for (const s of ['https://a.com/x).', 'https://a.com/y를', 'https://a.com/z', 'https://a.com/(q)!']) {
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
