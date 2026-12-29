// 보내지 못한 글의 알약(D-19, Mac): 말풍선 왼쪽 한 자리에 도는 표시 · ↻ | ✕ · 시계 | ✕, 까닭은 사람이 할 일이 있을 때만 아래 한 줄
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const src = (p) => fileURLToPath(new URL(`../src/${p}`, import.meta.url));
const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-send-state-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};\nexport { default as SendState, SendNote } from ${JSON.stringify(src('components/SendState.jsx'))};`);
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
const m = await import(pathToFileURL(out).href);
const draw = (C, props, locale = 'ko') => renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(C, props)));
const names = (html) => [...html.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map((x) => x[1]);
const noop = () => {};

test('보내는 중·보내지 못함·연결 기다림이 같은 자리(.send-state) 하나에', () => {
  const sending = draw(m.SendState, { state: 'sending', onRetry: noop, onDiscard: noop });
  assert.match(sending, /^<span class="send-state"[^>]*><i class="spin sm" aria-hidden="true"><\/i>/);
  assert.deepEqual(names(sending), []);
  const failed = draw(m.SendState, { state: 'failed', onRetry: noop, onDiscard: noop });
  assert.match(failed, /^<span class="send-state" role="alert"><span class="send-pill">/);
  assert.deepEqual(names(failed), ['보내지 못했어요. 다시 보내기', '보내지 못한 글 삭제']);
  const queued = draw(m.SendState, { state: 'queued', onRetry: noop, onDiscard: noop });
  assert.match(queued, /^<span class="send-state" role="status">[\s\S]*aria-label="연결되면 보내요"/);
  assert.deepEqual(names(queued), ['보내지 못한 글 삭제']);
  assert.deepEqual(names(draw(m.SendState, { state: 'failed', onRetry: null, onDiscard: noop })), ['보내지 못한 글 삭제'], '파일만 보낸 글인데 파일이 남지 않았으면 ✕ 만');
  assert.deepEqual(names(draw(m.SendState, { state: 'failed', onRetry: noop, onDiscard: noop }, 'en')), ['Not sent. Send again', 'Delete unsent message'], '원문 없이 보낼지는 ↻ 를 누른 뒤 한 번 물어요(App.jsx sendPlain)');
});

test('까닭 줄은 사람이 할 일이 있을 때만', () => {
  assert.equal(draw(m.SendNote, { code: 'server_busy', error: '서버가 바빠요.' }), '');
  assert.equal(draw(m.SendNote, { code: 'archived', error: '보관한 채널이에요.' }), '<p class="send-note">보관한 채널이에요.</p>');
});
