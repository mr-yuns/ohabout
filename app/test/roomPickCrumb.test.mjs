// 채널 글 고르기 모드의 모양과 전체 워크스페이스에서 보는 채널 머리의 경로(워크스페이스 › 채널)가 되돌아가지 않게 지키는 시험(2026-12-21 소유자 지적).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('고르기 모드: 고른 줄은 옅은 바탕으로 이어 붙고, 글에 붙는 말풍선 테두리가 없고, 고름 표시는 첫 글줄에 맞춰요', () => {
  const css = read('src/styles.css');
  // 줄마다 띠가 끊기지 않게: 묶음 첫 글 위 틈을 줄 안 여백으로, 맞닿는 모서리는 각지게
  assert.match(css, /\.msg\.picking:not\(\.grouped\) \{ margin-top: 0; padding-top: 12px; \}/);
  assert.match(css, /\.msg\.pick-on, \.msg\.pick-on:hover \{ background: var\(--accent-bg\); \}/);
  assert.match(css, /\.msg\.pick-on \+ \.msg\.pick-on \{ border-top-left-radius: 0; border-top-right-radius: 0; \}/);
  assert.match(css, /\.msg\.pick-on:has\(\+ \.msg\.pick-on\) \{ border-bottom-left-radius: 0; border-bottom-right-radius: 0; \}/);
  // 글자에 바짝 붙던 네모 테두리(inset box-shadow)를 두지 않아요
  assert.doesNotMatch(css, /pick-on \.msg-clip \{ box-shadow/);
  // 고름 표시 높이: 묶음 첫 글(이름 줄) · 이어 쓴 글(본문 첫 줄) · 이어 쓴 내 글(말풍선 안 첫 줄)
  assert.match(css, /\.pick-box \{ position: absolute; left: 10px; top: var\(--pick-top, 11px\);/);
  assert.match(css, /\.msg\.picking \{ --pick-top: calc\(12px \+/);
  assert.match(css, /\.msg\.picking\.grouped \{ --pick-top: calc\(2px \+/);
  assert.match(css, /\.msg\.picking\.mine\.grouped \{ --pick-top: calc\(10px \+/);
});

test('고르기 모드(폰): Mac 과 같은 옅은 바탕·말풍선 색, 동그라미는 첫 글줄에', () => {
  const css = fs.readFileSync(new URL('../../mobile/src/ui/room.css', import.meta.url), 'utf8');
  assert.match(css, /\.pick-wrap\.on \{ background: var\(--accent-bg\); \}/);
  assert.match(css, /\.room-screen \.pick-wrap\.on \.mine-bubble \{ background: color-mix\(in srgb, var\(--accent\) 6%, var\(--accent-soft\)\); \}/);
  assert.match(css, /\.pick-wrap:has\(> \.msg\.cont:not\(\.mine\)\) \.pick-mark \{ top: 13px; \}/);
});

test('채널 머리: 전체 워크스페이스에서는 제목 앞 경로(워크스페이스 › 채널), 좁으면 숨기고 이름을 누르면 그 워크스페이스로', () => {
  const room = read('src/components/Room.jsx');
  // 덩그러니 떠 있던 오른쪽 꼬리표(space-tag)는 머리에서 없앴어요(검색창의 꼬리표는 그대로)
  assert.doesNotMatch(room, /className="space-tag"/);
  assert.match(room, /<span className="room-nrow" ref=\{nrow\}>[\s\S]*?className="room-crumb"[\s\S]*?className="room-crumb-sep" aria-hidden="true">›<\/span>\}\n\s*<h1 /);
  assert.match(room, /\{spaceName && fit\.spaceTag && \(onSpaceOpen && !preview/);
  assert.match(read('src/App.jsx'), /onSpaceOpen=\{space\?\.isDefault && snap\.room\.spaceId \? \(\) => switchSpace\(snap\.room\.spaceId, \{ keepRoom: true \}\) : null\}/);
  // 이름이 길면 경로 쪽이 먼저(훨씬 빨리) 줄고, 최대 120px
  const shell = read('src/shell.css');
  assert.match(shell, /\.room-nrow > \.room-crumb \{ flex: 0 1000 auto; min-width: 2\.5em; max-width: 120px;[^}]*color: var\(--sub\);/);
  assert.match(read('src/dialogs/SearchPalette.jsx'), /className="space-tag"/);
});
