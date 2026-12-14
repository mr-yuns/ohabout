// Mac 채널·다이렉트 메시지 화면 정리(WP2, U-028~U-040)를 그려 보고 원본을 읽어 확인해요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (rel) => fs.readFileSync(path.join(here, '../src', rel), 'utf8');
const dir = fs.mkdtempSync(path.join(here, '.tmp-channel-screen-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [path.join(here, '../src', rel)], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
  return import(pathToFileURL(out).href);
}

const { default: Message } = await load('components/Message.jsx', 'message');
const me = { id: 3, name: '나' };
const members = [{ userId: 3, name: '나' }, { userId: 8, name: '박밥' }];
const ctx = { user: me, members, names: ['나', '박밥'], canPost: true, roomId: 7, onPickStart: () => {}, onThread: () => {}, onReply: () => {} };
const msg = (over = {}) => ({ id: 51, roomId: 7, kind: 'chat', authorId: 8, authorName: '박밥', body: '안녕하세요', createdAt: '2026-12-14T09:00:00Z', reactions: [], ...over });
const render = (m, extra = {}) => renderToStaticMarkup(React.createElement(Message, { m, stamp: true, ctx: { ...ctx, ...extra } }));

test('U-033: 수정한 뒤 삭제한 메시지에는 "수정됨"이 보이지 않아요', () => {
  const edited = render(msg({ editedAt: '2026-12-14T09:01:00Z' }));
  assert.match(edited, /msg-edited/, '고친 글에는 보임');
  const gone = render(msg({ editedAt: '2026-12-14T09:01:00Z', deleted: true, body: '' }));
  assert.doesNotMatch(gone, /msg-edited/);
  assert.match(src('components/Message.jsx'), /m\.editedAt && !m\.deleted && !svcMeta/);
});

test('U-032: 내 글의 호버 줄은 말풍선 칸 안(말풍선 바로 위), 남의 글은 줄 오른쪽', () => {
  const mine = render(msg({ authorId: 3, authorName: '나' }));
  const main = mine.indexOf('class="msg-main"');
  const bar = mine.indexOf('class="msg-actions"');
  const face = mine.indexOf('class="msg-face"');
  assert.ok(main > 0 && bar > main && bar < face, '내 글: .msg-main 안, 내 아바타 칸보다 앞');
  const theirs = render(msg());
  assert.ok(theirs.indexOf('class="msg-actions"') > theirs.lastIndexOf('class="msg-main"'), '남의 글: 말풍선 칸 뒤(줄 오른쪽 위)');
  const css = src('chatFidelity.css');
  assert.match(css, /\.msg\.mine > \.msg-main > \.msg-actions \{[^}]*left: min\(0px, calc\(100% - 148px\)\)/);
  // 오른쪽 클릭 메뉴가 떠 있는 동안은 호버 줄을 숨겨요
  assert.match(src('components/Message.jsx'), /\$\{actMenu\?\.at \? ' ctx-open' : ''\}/);
  assert.match(css, /\.msg\.ctx-open \.msg-actions[^{]*\{ opacity: 0; pointer-events: none; \}/);
});

test('U-032: ⋯ 와 오른쪽 클릭은 같은 목록(acts.list), 5분 지난 수정은 흐림 + 까닭', () => {
  const s = src('components/Message.jsx');
  assert.doesNotMatch(s, /acts\.(more|all)\b/);
  assert.match(s, /\.\.\.acts\.list\]/);
  assert.match(s, /editExpired: canDelete && !game && !canEdit && editableKind\(m\)/);
  // 메뉴는 목록의 구분선·흐린 항목·까닭을 그대로 그려요
  const menu = s.slice(s.indexOf('function ActionMenu('), s.indexOf('// 판정 기한 표시'));
  assert.match(menu, /a\.sep/);
  assert.match(menu, /disabled=\{!!a\.disabled\}/);
  assert.match(menu, /className="mi-why"/);
});
