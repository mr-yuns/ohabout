// 왼쪽 막대의 가입 신청 단추: 내가 승인할 수 있는 대기가 있을 때만 눈에 띄게 보이고, 누르면 사용자 관리의 가입 신청 목록으로 가요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { approvalCount } from '../src/lib/org.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

// 실제로 그려 봄(Rail.jsx 를 묶어 서버 쪽 렌더): 아래 묶음은 아래에서부터 내 프로필 > 화면 > 접속자 > 가입 신청 > 업데이트.
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-ui-')); // react 를 앱의 node_modules 에서 찾게 앱 폴더 안에 둡니다.
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const out = path.join(dir, 'rail.mjs');
await build({ entryPoints: [new URL('../src/components/Rail.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
globalThis.window = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {}, room: {} };
const { default: Rail } = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

test('수: 앱 관리자는 앱 대기, 회사 관리자는 회사 대기, 둘 다면 합, 권한이 없으면 0', () => {
  assert.equal(approvalCount({ isAdmin: true }, 3, 2), 3);
  assert.equal(approvalCount({ orgAdmin: true }, 3, 2), 2);
  assert.equal(approvalCount({ isAdmin: true, orgAdmin: true }, 3, 2), 5);
  assert.equal(approvalCount({}, 3, 2), 0);
  assert.equal(approvalCount(null, 3, 2), 0);
  assert.equal(approvalCount({ isAdmin: true }, undefined, undefined), 0);
  assert.equal(approvalCount({ isAdmin: true, orgAdmin: true }, -1, 0), 0);
});

test('대기가 없으면 단추가 없고, 있으면 바탕 없는 단추(rail-attn)에 빨간 수 배지', () => {
  const rail = read('src/components/Rail.jsx');
  const fn = rail.slice(rail.indexOf('function ApprovalButton'), rail.indexOf('\n}\n', rail.indexOf('function ApprovalButton')));
  assert.match(fn, /const count = approvalCount\(user, pendingUsers, orgPending\);\n\s*if \(count <= 0\) return null;/);
  assert.match(fn, /counted badge=\{count\} className="rail-attn" data-rail-approvals=""/);
  const css = read('src/shell.css');
  assert.doesNotMatch(css, /\.rail-btn\.rail-attn[^{,]*\{[^}]*background/, '파란 원은 고른 자리로 보여요');
  assert.match(css, /\.rail \.rail-update\.ready, \.rail-btn\.rail-attn \{ animation: rail-in var\(--dur\) var\(--ease-out\) backwards; \}/); // 넘침 없이 살짝
  assert.match(read('src/styles.css'), /@media \(prefers-reduced-motion: reduce\) \{\n\s*\*:not\(\.spin\), \*::before, \*::after \{ animation-duration: \.01ms !important;/); // 움직임 줄이기면 멈춤
  assert.doesNotMatch(read('src/styles.css'), /\.rail-badge\.accent/);
});

test('수는 살아 있어요: 앱 가입 신청 알림이 오면 방 목록(대기 수)을 다시 읽고, 회사 대기는 알림의 수로 맞춰요', () => {
  const app = read('src/App.jsx');
  assert.match(app, /if \(msg\.kind === 'pending'\) \{ notify\([^\n]*\); refreshRooms\(\); \}/);
  assert.match(app, /if \(msg\.kind === 'org_pending'\) \{/);
});

test('누르면 설정 › 사용자 관리를 열고 가입 신청 묶음으로 한 번 스크롤·포커스해요(승인은 거기서만)', () => {
  const app = read('src/App.jsx');
  assert.match(app, /onPending=\{\(\) => setOverlay\(\{ type: 'settings', tab: 'users', focus: 'requests' \}\)\}/);
  assert.match(app, /<Settings [^\n]*initialTab=\{overlay\.tab\} focusSection=\{overlay\.focus \|\| ''\}/);
  const settings = read('src/dialogs/Settings.jsx');
  assert.match(settings, /<Users me=\{user\} org=\{org\} focus=\{focusSection\}/);
  assert.match(settings, /if \(focus !== 'requests' \|\| !loaded \|\| focused\.current \|\| !requestsRef\.current\) return;/);
  assert.match(settings, /requestsRef\.current\.scrollIntoView\?\.\(\{ block: 'start' \}\);/);
  assert.match(settings, /<div className="user-group" data-section="requests" ref=\{requestsRef\} tabIndex=\{-1\} \{\.\.\.guard\}>/);
});

// 바로 아래 자식들(깊이 0 요소)의 HTML 조각
function children(html) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9]*)[^>]*?(\/?)>/g)) {
    if (m[3]) { if (depth === 0) parts.push(m[0]); continue; }
    if (!m[1]) { if (depth === 0) start = m.index; depth += 1; } else { depth -= 1; if (depth === 0) parts.push(html.slice(start, m.index + m[0].length)); }
  }
  return parts;
}
const kind = (part) => (/rail-update/.test(part) ? 'update' : /data-rail-approvals/.test(part) ? 'approvals' : /rail-theme/.test(part) ? 'theme' : /rail-me/.test(part) ? 'me' : /현재 접속자/.test(part) ? 'online' : `? ${part.slice(0, 80)}`);
function bottom({ update, pending }) {
  const html = renderToStaticMarkup(React.createElement(Rail, { user: { id: 1, name: 'A', isAdmin: true }, list: 'home', counts: {}, onlineCount: 3, onTheme: () => {}, pendingUsers: pending ? 2 : 0, update: update ? { version: '9.9.9' } : null }));
  const at = html.indexOf('<div class="rail-spacer"></div><div class="rail-group">');
  assert.ok(at > 0, '아래 묶음은 늘어나는 빈칸 뒤(막대 바닥에 붙음)');
  const group = html.slice(at + '<div class="rail-spacer"></div><div class="rail-group">'.length, html.lastIndexOf('</div></nav>'));
  return children(group);
}

for (const [update, pending, want] of [
  [false, false, ['online', 'theme', 'me']],
  [false, true, ['approvals', 'online', 'theme', 'me']],
  [true, false, ['update', 'online', 'theme', 'me']],
  [true, true, ['update', 'approvals', 'online', 'theme', 'me']],
]) {
  test(`아래 묶음 순서(업데이트 ${update ? '있음' : '없음'} · 가입 신청 ${pending ? '있음' : '없음'}): ${want.join(' > ')}, 빈 자리·구분선 없음`, () => {
    const parts = bottom({ update, pending });
    assert.deepEqual(parts.map(kind), want);
    for (const p of parts) assert.match(p, /^<span class="tip-wrap rail-tip dock-item">/, '모든 칸이 같은 막대 단추 틀(같은 간격)');
    assert.ok(!parts.some((p) => /rail-sep|role="separator"|<hr/.test(p)), '구분선 없음');
  });
}
