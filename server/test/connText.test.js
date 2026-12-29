// 커넥터 글 도우미(connectors/connText.mjs): 저장된 연결 상태 글(코드+자리 값)·왕복 줄의 언어·HTML 끼우기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowLocale, noteText, noteValue, savedLocale, tOf, withHtml, errorText } from '../src/connectors/connText.mjs';

test('noteText: 코드+자리 값은 그 언어의 글, 예전 한국어 글·기기가 보낸 글·모르는 코드는 저장된 그대로', () => {
  const stored = noteValue('server.note.hook_failed', { status: 502 });
  assert.equal(noteText(stored, 'ko'), '웹훅을 만들지 못했어요(502).');
  assert.equal(noteText(stored, 'en'), "Couldn't create the webhook (502).");
  assert.equal(noteText(stored, undefined), '웹훅을 만들지 못했어요(502).', '언어가 없으면 한국어');
  assert.equal(noteText('Jira 가 토큰을 거절했어요. 토큰을 바꿔 주세요.', 'en'), 'Jira 가 토큰을 거절했어요. 토큰을 바꿔 주세요.');
  for (const odd of ['{"key":"errors.server_error"}', '{"key":"server.note.nope"', '{"key":42}', '', null, undefined]) assert.equal(noteText(odd, 'en'), odd || '');
});

test('flowLocale·savedLocale: 줄에 적힌 등록된 언어만, 없거나 이상하면 한국어', () => {
  assert.equal(flowLocale({ data: JSON.stringify({ go: 'x', lang: 'en' }) }), 'en');
  assert.equal(flowLocale({ data: JSON.stringify({ lang: 'en-US' }) }), 'en');
  for (const row of [null, undefined, {}, { data: '' }, { data: 'not json' }, { data: '{"lang":"xx"}' }, { data: '{"lang":5}' }, { data: '{"lang":"en\\"; x"}' }]) assert.equal(flowLocale(row), 'ko');
  assert.equal(savedLocale('x'.repeat(100)), 'ko');
  // fallback: 줄이 지워졌거나 언어가 없을 때 그 페이지를 연 브라우저의 언어
  for (const row of [null, {}, { data: 'not json' }, { data: '{"lang":"xx"}' }]) assert.equal(flowLocale(row, 'en'), 'en');
  assert.equal(flowLocale({ data: '{"lang":"ko"}' }, 'en'), 'ko');
});

test('withHtml: 글은 이스케이프하고 {이름} 자리에는 만든 HTML 을 그대로', () => {
  assert.equal(withHtml('a <b> & {link}.', { link: '<a href="/x">go</a>' }), 'a &lt;b&gt; &amp; <a href="/x">go</a>.');
  assert.equal(withHtml('{nope}', {}), '{nope}');
});

test('tOf·errorText', () => {
  assert.equal(tOf('en')('server.conn.start.go'), 'Continue');
  assert.equal(tOf()('server.conn.start.go'), '계속');
  assert.equal(errorText({ textFor: (l) => `T:${l}` }, 'en'), 'T:en');
  assert.equal(errorText(new Error('원문'), 'en'), '원문');
  assert.equal(errorText(null, 'en', 'fallback'), 'fallback');
});
