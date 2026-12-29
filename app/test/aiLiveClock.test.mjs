// 일하는 중 시계의 글(사전 키)과 보기 방식 메뉴 항목의 역할
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('보기 방식 메뉴 항목은 여럿 중 하나를 고르는 메뉴 항목(menuitemradio)', () => {
  const ui = readFileSync(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(ui, /radio \? 'menuitemradio' : 'menuitemcheckbox'/);
  assert.match(chat, /<MenuItem key=\{m\} radio checked=\{view === m\}/);
});

test('일하는 중 시계의 글은 사전 키로(지금 하는 일 · time, 모르면 작업 중), 종류가 있는 일(activity.why)은 그 글', () => {
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /const said = label \|\| \(quiet \? nowDoing\(parts, doingLabel\(doing\)\) : doingLabel\(doing\)\);/);
  assert.match(chat, /said \? t\('ai\.live\.doing', \{ label: said, time \}\) : t\('ai\.live\.working', \{ time \}\)/);
  assert.match(chat, /<LiveClock key=\{live\.streamId\} since=\{since\} label=\{liveNow\.first \|\| activity\.why \? liveNow\.text : ''\}/);
});

test('보기 방식 구획은 ⋯ 메뉴 맨 위(긴 메뉴에서 잘리지 않게), 항목 글은 아이콘 항목과 같은 자리(최종 검토 S3)', () => {
  const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
  assert.match(read('components/Home.jsx'), /label=\{t\('solo\.ui\.menuOf', \{ name: target\.name \}\)\}>\n\s*\{view && <ViewMenuItems close=\{onClose\} onToast=\{onToast\} \/>\}\n[\s\S]*?\{items\.map/);
  assert.match(read('components/WorkspacePanel.jsx'), /label=\{t\('workspace\.panel\.menu'\)\}>\n(\s*\{\/\*.*\*\/\}\n)?\s*\{hasAi && <ViewMenuItems /);
  assert.match(read('components/AiChat.jsx'), /side="right" beside sub [^\n]*label=\{t\('ai\.view\.title'\)\}[\s\S]*?<\/Menu>\n\s*\)\}\n\s*<div className="menu-sep" role="separator" \/>/, '한 줄이고 누르면 옆으로 펼쳐요(DM-109), 구분선은 구획 아래');
  // 글 자리는 메뉴 공통 규칙: 아이콘 항목이 섞인 메뉴의 아이콘 없는 항목은 아이콘 칸(16) + 사이(8)만큼 들여요(r6)
  assert.match(read('styles.css'), /\.menu:has\(\.menu-item > \.mi-icon\) \.menu-item:not\(:has\(> \.mi-icon\)\) \{ padding-left: calc\(var\(--sp-2\) \+ 16px \+ 8px\); \}/);
});
