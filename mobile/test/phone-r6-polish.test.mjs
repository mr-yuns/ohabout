// 2026-12 r6 다듬기(폰): 내 봇 시트의 기본 따르기 줄, 알림 카드, 거르기 칩·지우기 단추, 기기 화면 제목, 매크로 설명,
// 검토 링크, 새 다이렉트 메시지의 알림 줄 자리, 홈 머리줄 아이콘을 다시 어긋나지 않게 지키는 검사예요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko, en } from './support/dict.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');

let vite;
let botSetup;
test.before(async () => {
  vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  botSetup = await vite.ssrLoadModule('/src/ui/BotSetup.jsx');
});
test.after(() => vite?.close());

const noop = () => {};
const remote = { mac: null, macs: [], macGen: 0, on: noop, off: noop, info: async () => ({ ais: [] }), botOptions: async () => ({}) };
const AIS = [{ id: 'claude', name: 'Claude Code', connected: true, available: true, ok: true, choices: [] }, { id: 'codex', name: 'Codex', connected: true, available: true, ok: true, choices: [] }];
const sheet = (mine, botPlatform) => renderToStaticMarkup(React.createElement(botSetup.BotSetupBody, {
  room: { remote, api: async () => ({}) }, roomId: 7, info: { id: 7, title: '배포 준비', kind: 'chat', dm: null, botChain: true }, mine, botPlatform,
  options: { opts: { model: '', effort: '' }, save: async () => true, reload: noop }, onMemory: noop, onChanged: noop, onClose: noop, toast: noop, ais: AIS,
}));
const rowOf = (html, label) => {
  const at = html.indexOf(`>${label}</span>`);
  assert.ok(at > 0, label);
  const start = html.lastIndexOf('<button', at);
  return html.slice(start, html.indexOf('</button>', at));
};

test('내 봇 시트: 기본 따르기 중이면 "지금"은 기본 따르기 줄에만, 고른 기본 따르기 줄은 흐리게(막힌 줄로) 그리지 않음', () => {
  const now = ko('ai.setup.now');
  // 기본 플랫폼을 정하지 않은 채 따르는 중(봇은 Claude): 예전에는 고른 줄이 disabled 라 회색, '지금'이 두 줄에 있었어요
  const html = sheet({ userId: 1, role: '', ai: 'claude', aiPinned: false }, 'none');
  const follow = rowOf(html, ko('bots.core.followDefault'));
  assert.match(follow, /aria-checked="true"/);
  assert.doesNotMatch(follow, /disabled/, '고른 줄은 막힌 줄 모양이 아님');
  assert.match(follow, new RegExp(`<span class="bs-hint">${now} · `));
  const claude = rowOf(html, 'Claude Code');
  assert.match(claude, /aria-checked="false"/);
  assert.doesNotMatch(claude, new RegExp(`class="bs-hint">${now}`), '플랫폼 줄에는 상태 글만');
  assert.equal(html.split(`class="bs-hint">${now}`).length - 1, 1, '"지금"은 한 번');
  // 고정한 곳은 전처럼 그 플랫폼 줄이 고른 줄 · 지금, 따를 기본값이 없으면 기본 따르기 줄은 막혀요
  const pinned = sheet({ userId: 1, role: '', ai: 'claude', aiPinned: true }, 'none');
  assert.match(rowOf(pinned, 'Claude Code'), new RegExp(`aria-checked="true"[\\s\\S]*class="bs-hint">${now}</span>`));
  assert.match(rowOf(pinned, ko('bots.core.followDefault')), /disabled/);
});

test('채널 안 메시지 찾기의 거르기 칩은 채널·DM 목록 거르기 칩과 같은 채운 알약(켜면 진한 알약)', () => {
  const search = read('../src/ui/search.css');
  const chip = /\n\.chat-chip \{([^}]*)\}/.exec(css)?.[1] || '';
  for (const part of ['height: var(--h-chip);', 'border: 0;', 'border-radius: var(--r-pill);', 'background: var(--fill);', 'color: var(--sub);']) assert.ok(chip.includes(part), `.chat-chip ${part}`);
  const f = /\n\.room-find-filters > :is\(button, select\) \{ min-height: 0;([^}]*)\}/.exec(search)?.[1] || '';
  for (const part of ['height: var(--h-chip);', 'border: 0;', 'border-radius: var(--r-pill);', 'background-color: var(--fill);', 'color: var(--sub);']) assert.ok(f.includes(part), `거르기 칩 ${part}`);
  assert.doesNotMatch(search, /\.room-find-filters[^{]*\{[^}]*border: 1px solid var\(--line-strong\)/, '테두리만 있는 칩 아님');
  assert.match(css, /\.chat-chip\.on, \.chat-chip\[aria-pressed="true"\] \{ background: var\(--ink\); color: var\(--bg\); font-weight: 600;/);
  assert.match(search, /\.room-find-filters button\[aria-pressed=true\], \.room-find-filters select:has\(option:checked:not\(\[value=""\]\)\) \{ background-color: var\(--ink\); color: var\(--bg\); font-weight: 600; \}/);
  // 고른 보낸 사람 칩(진한 알약) 위 꺾쇠는 밝은 화면·어두운 화면 모두 보이는 색
  assert.match(search, /select:has\(option:checked:not\(\[value=""\]\)\) \{ background-image: var\(--chevron-on\); \}/);
  assert.equal(css.match(/\n {2}--chevron-on: url\(/g)?.length, 2, '밝게·어둡게 둘 다');
});

test('찾기 칸의 지우기(×)는 iOS 처럼 작고 옅은 원(보이는 18), 누르는 칸은 그대로 44', () => {
  assert.match(css, /\n\.search-clear \{ width: 18px; height: 18px; border-radius: 50%; border: 0; background: color-mix\(in srgb, var\(--muted\) 45%, transparent\); color: var\(--bg\);/);
  assert.match(css, /\n\.search-clear svg \{ width: 10px; height: 10px; stroke-width: 2\.6; \}/);
  assert.match(css, /@media \(prefers-contrast: more\) \{ \.search-clear \{ background: var\(--muted\); \} \}/, '대비를 높이면 진한 원');
  assert.match(css, /\.search-clear::before \{\n\s*content: ''; position: absolute;[^}]*width: max\(100%, var\(--tap\)\); height: max\(100%, var\(--tap\)\);/);
});

test('로그인한 기기 화면: 화면 제목과 같은 말의 묶음 제목을 또 두지 않음', () => {
  const me = read('../src/ui/Me.jsx');
  const dev = me.slice(me.indexOf('export function DevicesPage('), me.indexOf('export function RulesPage('));
  assert.match(dev, /<Page title=\{t\('mobile\.me\.devices'\)\}/);
  assert.equal(ko('mobile.me.devices'), ko('account.devices.title'), '두 말이 같아서 묶음 제목을 뺐어요');
  assert.match(dev, /<Section footer=\{t\('mobile\.me\.devEndedFooter'\)\}>/);
  assert.doesNotMatch(dev, /<Section title=\{t\('account\.devices\.title'\)\}/);
});

test('입장 인사·매크로 설명은 자연스러운 두 문장(" / 매크로" 처럼 빗금이 낱말 사이에 떠 있지 않음)', () => {
  const intro = ko('room.bot.intro');
  assert.equal(intro, '채널 도우미가 들어온 사람을 반기고 나간 사람을 알려요. /로 부르는 매크로에도 답해요.');
  assert.doesNotMatch(intro, /, \/ /);
  assert.doesNotMatch(en('room.bot.intro'), /answers \/ macros/);
  assert.match(en('room.bot.intro'), /macros you call with \/\.$/);
});

test('답 끝 "파일 N개를 바꿨어요" 줄의 [검토]는 회색 글이 아니라 강조색 링크', () => {
  assert.match(read('../src/ui/review.css'), /\.ai-changed-go \{[^}]*color: var\(--accent-ink\); font-weight: 500; \}/);
  assert.match(css, /\.ai-cut, \.ai-tag-line \{[^}]*color: var\(--sub\); \}/, '앞 설명 글은 회색 그대로');
});

test('홈 머리줄: 알림 종도 찾기 단추·다른 탭 머리줄 아이콘처럼 맨 아이콘(유리 원 없음)', () => {
  assert.doesNotMatch(css, /\.notice-bell::before/);
  assert.doesNotMatch(css, /\.notice-bell \{ isolation: isolate; \}/);
  assert.match(read('../src/ui/tabParts.jsx'), /<IconButton icon="Bell" label=\{t\('nav\.lists\.alerts'\)\} badge=\{c\.counts\?\.activity \|\| 0\} className="notice-bell"/);
  assert.match(css, /\.toolbar-side > \.icon-btn, \.bar-side > \.icon-btn \{ color: var\(--ink\); \}/, '머리줄 아이콘은 모두 같은 색');
});

test('알림 화면 카드 안 머리(관리)는 위 여백이 카드 아래 여백(줄 12)·판정 카드 위 여백과 같아요', () => {
  const a = read('../src/ui/activity.css');
  assert.match(a, /\.activity-feed \.section-title, \.activity-feed \.activity-manage \.section-title \{ padding: 12px 16px 4px;/);
  assert.match(a, /\.activity-work \{ min-height: 4\.2rem; padding: 12px var\(--gut\);/, '판정 줄 위아래 12');
  assert.match(a, /\.activity-feed \.note-row, \.activity-work \{ padding-inline: 16px; \}/, '왼쪽·오른쪽은 16 그대로');
});

test('새 다이렉트 메시지: 알림 줄은 머리줄 아래 찾기 칸을 덮지 않고 그 아래에(채널 화면 r5 와 같은 방법)', () => {
  assert.match(read('../src/ui/PeoplePick.jsx'), /<Header title=\{t\('nav\.search\.act\.dm'\)\} onBack=\{c\.back\} \/>\n(\s*\{\/\*.*\*\/\}\n)?\s*<div className="scroll list-scroll new-chat dm-pick"/);
  assert.match(css, /:root:has\(\.layer\.top \.dm-pick\) \{ --toast-top: calc\(var\(--top\) \+ var\(--note-h\) \+ var\(--bar-row\) \+ 49px\); \}/);
  // 49 = 머리 아래 1 + 찾기 칸 40 + 간격 8
  assert.match(css, /\n\.search \{ min-height: 40px; margin: 0 var\(--gut\) 8px;/);
});
