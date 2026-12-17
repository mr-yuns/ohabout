// 가로로 넘치는 칩 줄의 끝 흐림(U-105·U-108, 2026-12 [제안] 반영): 넘친 쪽에만, 밀면 다시 보고, 글 방향(dir=rtl)을 따름.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const ui = (f) => read(`../src/ui/${f}`);

test('옆으로 미는 칩 줄은 모두 useFadeEdges 로 흐림 class 를 붙임(채널·DM·찾기·방 찾기·모아보기·받은 의견)', () => {
  const rows = {
    'ChatGroups.jsx': /<SlideGroup ref=\{chipsRef\} className=\{`chat-chips\$\{fade\}`\}/,
    'Search.jsx': /<div ref=\{chipRow\} className=\{`room-find-filters ms-filters\$\{chipEdges\}`\}/,
    'RoomMessageSearch.jsx': /<div ref=\{chipRow\} className=\{`room-find-filters\$\{chipEdges\}`\}/,
    'RoomDetails.jsx': /<SlideGroup ref=\{chipRow\} className=\{`chat-chips\$\{chipEdges\}`\}/,
    'OrgAdmin.jsx': /<SlideGroup ref=\{chipRow\} className=\{`chat-chips fa-chips\$\{chipEdges\}`\}/,
  };
  for (const [f, re] of Object.entries(rows)) assert.match(ui(f), re, f);
  // 흐림 class 없이 그리는 칩 줄이 남지 않음
  for (const f of Object.keys(rows)) assert.doesNotMatch(ui(f), /className="chat-chips[ "]/, f);
});

test('판단은 Mac 과 같은 edgeFade(글 방향 기준), 밀기·크기·칩 글자가 바뀌면 다시 봄', () => {
  const src = ui('ChatGroups.jsx');
  assert.match(src, /import \{ edgeFade \} from '@app\/lib\/edgeFade\.js';/);
  assert.match(src, /el\.addEventListener\('scroll', check, \{ passive: true \}\)/);
  assert.match(src, /new ResizeObserver\(check\)/);
  assert.match(src, /mo\?\.observe\(el, \{ childList: true, subtree: true, characterData: true \}\)/);
});

test('오른쪽에서 왼쪽으로 쓰는 언어는 흐림도 거울처럼(시작이 오른쪽)', () => {
  for (const [f, sel] of [['chatsFidelity.css', 'chat-chips'], ['search.css', 'room-find-filters']]) {
    const css = ui(f);
    assert.match(css, new RegExp(`\\.${sel}\\.fade-end \\{ -webkit-mask-image: linear-gradient\\(to right, #000 calc\\(100% - 28px\\), transparent\\);`), f);
    assert.match(css, new RegExp(`:root\\[dir="rtl"\\] \\.${sel}\\.fade-end \\{ -webkit-mask-image: linear-gradient\\(to left, #000 calc\\(100% - 28px\\), transparent\\);`), f);
    assert.match(css, new RegExp(`:root\\[dir="rtl"\\] \\.${sel}\\.fade-start \\{ -webkit-mask-image: linear-gradient\\(to left, transparent, #000 28px\\);`), f);
    assert.match(css, new RegExp(`:root\\[dir="rtl"\\] \\.${sel}\\.fade-start\\.fade-end \\{`), f);
  }
});
