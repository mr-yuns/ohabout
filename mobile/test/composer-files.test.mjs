// 대화 입력칸의 붙여 둔 파일: Mac·Claude 입력칸과 같은 정사각형 타일(그림은 통째로, 파일은 아이콘·이름·확장자와 크기),
// 누르면 받은 첨부와 같은 보기 화면, 오른쪽 위 × 로 빼기, 올리는 중에는 진행 표시.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('붙여 둔 파일은 칩이 아니라 정사각형 타일로 그리고, 이름·크기를 화면 읽기 이름으로 둡니다', async () => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Composer } = await server.ssrLoadModule('/src/ui/Composer.jsx');
    const png = new Blob([new Uint8Array(470000)], { type: 'image/png' });
    const pdf = new Blob([new Uint8Array(2048)], { type: 'application/pdf' });
    const state = {
      text: '', replyTo: null, askTo: null, busy: false, error: '',
      files: [
        { key: 'a', name: '장구.PNG', blob: png, preview: png, pending: true },
        { key: 'b', id: '7', name: '아주 긴 이름의 회의 자료 최종본.pdf', mime: 'application/pdf', size: 2048, image: false, blob: pdf, preview: null },
        { key: 'c', id: '8', name: 'notes', mime: 'text/plain', size: 10, image: false, preview: null },
      ],
    };
    const draft = { subscribe: () => () => {}, snapshot: () => state, edit() {} };
    const html = renderToStaticMarkup(React.createElement(Composer, { room: {}, roomId: 1, draft, members: [], me: { id: 1 }, onSend() {}, onOpenFile() {}, toast() {} }));
    assert.ok(!html.includes('up-chip'));
    assert.equal((html.match(/class="up-tile /g) || []).length, 3);
    assert.match(html, /<li class="up-tile is-image pending"><button type="button" class="up-open" data-pic="a" aria-label="장구\.PNG · 459KB · 올리는 중 미리보기">/);
    assert.match(html, /<span class="up-busy" aria-hidden="true">/);
    assert.match(html, /<li class="up-tile is-file"><button type="button" class="up-open" aria-label="아주 긴 이름의 회의 자료 최종본\.pdf · 2KB 미리보기">.*<span class="up-name" role="text" aria-label="아주 긴 이름의 회의 자료 최종본\.pdf">아주 긴 이름의 회의 자료 최종본<span style="white-space:nowrap">\.pdf<\/span><\/span><span class="up-meta">PDF · 2KB<\/span><\/button>/);
    // 원본이 없는 것(이 화면 밖에서 붙은 것)은 누를 수 없는 그림 칸
    assert.match(html, /<li class="up-tile is-file"><span class="up-open" role="img" aria-label="notes · 10B">/);
    for (const name of ['장구.PNG', '아주 긴 이름의 회의 자료 최종본.pdf', 'notes']) assert.ok(html.includes(`class="up-x" aria-label="${name} 빼기"`), name);
  } finally {
    await server.close();
  }
});

test('타일 모양: 정사각형·토큰 테두리, 그림은 칸에 꽉 차게, × 는 어두운 반투명 원, 이름은 두 줄까지. 내 AI 그림 칩(.ai-pick)은 그대로', () => {
  const css = read('mobile.css');
  assert.match(css, /\.up-tile \{ --tile: 5\.375rem;[^}]*width: var\(--tile\); height: var\(--tile\); border-radius: var\(--r-md\); border: 1px solid var\(--line\); background: var\(--surface\);/);
  assert.match(css, /\.up-tile \.up-x \{ position: absolute; top: \.25rem; right: \.25rem;[^}]*background: rgba\(20, 20, 19, \.62\); color: #fff; \}/);
  assert.match(css, /\.up-tile \.up-name \{[^}]*-webkit-line-clamp: 2;/);
  assert.match(css, /\.composer-files \{[^}]*flex-wrap: wrap;/);
  assert.match(css, /\.ai-pick \.up-name \{ max-width: 12rem; \}/);
  assert.match(css, /\n\.up-x \{ width: 1\.75rem; height: 1\.75rem;/);
  assert.match(read('ui/conversations.css'), /\.up-preview \{[^}]*object-fit: cover;/);
  // 44pt 누름 자리 묶음(position: relative)이 타일 × 의 absolute 를 덮지 않게 묶음 뒤에서 다시 absolute, ::after 는 묶음의 가운데 44×44 그대로(점검 PX-E01)
  const group = css.indexOf('.composer-files .up-x, .up-x, .ap-more');
  assert.ok(group > 0);
  assert.ok(css.indexOf('\n.up-tile .up-x { position: absolute; }', group) > group, '묶음 뒤에 타일 × 자리');
  assert.doesNotMatch(css, /\.up-tile \.up-x::after \{ inset: auto; \}/);
  // 이름 두 줄이 잘리지 않게(PX-E03): 이름은 줄지 않고, 간격은 86px 안에
  assert.match(css, /\.up-tile\.is-file \.up-open \{ flex-direction: column; align-items: flex-start; gap: 0; padding: 8px 8px 6px; \}/);
  assert.match(css, /\.up-tile \.up-name \{ flex: none;/);
  // 보내는 중 표시 뒤 타일 바탕색 작은 원(PX-E04)
  // 보내는 중: 타일 전체를 바탕색으로 고르게 덮고(글자 일부만 지우지 않게) 진행 표시는 그 위에(점검 PX-E04)
  assert.match(css, /\.up-busy::before \{ content: ''; position: absolute; inset: 0; border-radius: inherit; background: var\(--surface\); opacity: \.6; \}/);
  assert.match(css, /\.up-busy > \* \{ position: relative; \}/);
  // 새 작업 시트 아래 진행 줄과 실패 줄은 같은 왼쪽(PX-E05)
  assert.match(css, /\n\.sheet-note \{[^}]*text-align: left;/);
  // 누르면 방 화면의 보기 화면(FileViewer)으로 엽니다
  assert.match(read('ui/RoomScreen.jsx'), /onOpenFile=\{setFile\}/);
  assert.match(read('ui/Composer.jsx'), /change\(f\.key, \{ \.\.\.up, pending: false \}\);/, '올린 뒤에도 타일의 미리보기는 그대로');
});
