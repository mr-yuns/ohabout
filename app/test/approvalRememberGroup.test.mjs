// 승인 카드·창의 [항상 승인 ⌄](어디까지 묻지 않을지)와 이번 요청의 답([거절]·[이번만 승인]) 나누기(실측 13, 2026-12-22 확정 시안).
// 전에는 단추 위의 체크 상자 묶음이라 체크를 실행 단추로 알고 켰다 껐다만 했어요. 이제 범위는 [항상 승인 ⌄]을 열어야 보이고, 줄마다 어디까지인지 적혀 있어요.
// 모든 플랫폼(Claude 규칙·계속 승인, Codex MCP 계속 승인, ACP 계속 승인만, 묻기만 하는 요청)에서 고를 줄 0·1·2개와 내용이 너무 긴 요청을 봐요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(import.meta.dirname, '.tmp-approval-remember-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as ApprovalDialog } from ${JSON.stringify(src('dialogs/ApprovalDialog.jsx'))};`,
  `export { approvalScopes } from ${JSON.stringify(src('lib/approvalView.js'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const draw = (req, locale = 'ko') => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(m.ApprovalDialog, { req, more: 0, onAnswer() {}, onDismiss() {} }))); } finally { m.setLocale('ko'); }
};
// 단추 줄(카드 맨 아래): [거절] ……… [항상 승인 ⌄] [이번만 승인]
const footOf = (html) => { const at = html.indexOf('<div class="pm-foot">'); return at < 0 ? '' : html.slice(at, html.indexOf('</div>', at) + 6); };
const scopes = (req, dest, locale = 'ko') => { m.setLocale(locale); try { return m.approvalScopes(req, dest); } finally { m.setLocale('ko'); } };
const count = (s, re) => (s.match(re) || []).length;

const base = { id: 1, roomId: 7, roomTitle: 'general', dm: false, ai: 'claude', kind: 'tool', tool: 'Bash', detail: 'npm test', lines: 1 };
const RULE = { label: '‘npm test’로 시작하는 명령 모두', raw: 'Bash(npm test:*)', code: true, dests: ['session', 'localSettings'], dest: 'localSettings' };
const PLATFORMS = {
  // Claude: 엔진이 준 규칙 + 이 요청(줄 2개)
  claudeRule: { req: { ...base, rule: RULE }, rows: 2 },
  // Codex MCP 도구: 이 작업 동안 이 도구(줄 1개)
  codexMcp: { req: { ...base, ai: 'codex', tool: 'mcp__s__n', rememberLabel: '이 작업 동안 이 도구' }, rows: 1 },
  // ACP: 에이전트가 "항상" 선택을 준 요청은 이 요청(줄 1개)
  acpAlways: { req: { ...base, ai: 'kiro' }, rows: 1 },
  // ACP 의 한 번만 받는 요청·보호 파일·흐름 작업 등(noRemember)과 참고 폴더 밖(outside): 줄 0개
  acpOnce: { req: { ...base, ai: 'kiro', noRemember: true }, rows: 0 },
  outside: { req: { ...base, outside: true }, rows: 0 },
};

// 서버 렌더링에는 화면 크기가 없어 "다 봤는지"를 아직 모르는 때예요. 이때 주 단추는 승인이 아니라 [끝까지 보기]이고 [항상 승인 ⌄]은 꺼져 있어요.
const FIRST = '끝까지 보기';
test('[항상 승인 ⌄]은 고를 범위가 있을 때만, 이번 요청의 답([거절]·[이번만 승인])과 다른 단추', () => {
  for (const [name, { req, rows }] of Object.entries(PLATFORMS)) {
    const html = draw(req);
    const foot = footOf(html);
    assert.equal(count(html, /type="checkbox"/g), 0, `${name}: 단추로 잘못 읽히던 체크 상자가 없음`);
    assert.equal(scopes(req).items.length, rows, `${name}: 고를 범위 ${rows}개`);
    assert.equal(count(foot, /aria-haspopup="menu"[^>]*>항상 승인</g), rows ? 1 : 0, `${name}: 고를 것이 없으면 단추도 없음`);
    assert.ok(!foot.includes('role="menuitem"'), `${name}: 열기 전에는 범위 줄이 없음`);
    const deny = foot.indexOf('>거절<');
    const always = foot.indexOf('>항상 승인<');
    const once = foot.indexOf(`>${FIRST}<`);
    assert.ok(deny >= 0 && once > deny && (!rows || (always > deny && once > always)), `${name}: [거절] [항상 승인 ⌄] [이번만 승인] 차례`);
    assert.equal(count(foot, /class="btn primary"/g), 1, `${name}: 주 단추는 이번 요청의 답 하나`);
    if (rows) assert.match(foot, /disabled=""[^>]*aria-haspopup="menu"/, `${name}: 다 보기 전에는 넓게 허락할 수 없음`);
  }
});

test('범위 줄: 좁은 것부터, 줄마다 어디까지인지와 답할 값이 정해져 있음(체크 상태에서 답을 지어내지 않음)', () => {
  const claude = scopes(PLATFORMS.claudeRule.req);
  assert.deepEqual(claude.items.map((x) => [x.value, x.label]), [['room', '이 작업 공간에서 똑같은 명령'], ['rule:localSettings', RULE.label]]);
  assert.ok(claude.items.every((x) => x.hint), '줄마다 어디까지 묻지 않는지');
  // 저장할 곳을 바꾸면 규칙 줄의 값과 풀이만 바뀜(고르기만 하고 답하지 않음)
  assert.deepEqual(claude.dests.map((d) => d.value), ['session', 'localSettings']);
  const session = scopes(PLATFORMS.claudeRule.req, 'session').items;
  assert.equal(session[1].value, 'rule:session');
  assert.notEqual(session[1].hint, claude.items[1].hint);
  assert.deepEqual(scopes(PLATFORMS.codexMcp.req).items.map((x) => [x.value, x.label]), [['room', '이 작업에서 이 도구 모두']], '이 도구 모두(보내는 내용이 달라도)임을 말함');
  assert.deepEqual(scopes(PLATFORMS.acpAlways.req).items.map((x) => x.value), ['room']);
  // 메뉴를 열거나 저장할 곳을 고르는 것은 답이 아니에요. 답은 범위 줄([role=menuitem].pm-scope)만 보냄
  const ask = fs.readFileSync(src('components/ApprovalAsk.jsx'), 'utf8');
  const menu = ask.slice(ask.indexOf('function AlwaysMenu'));
  assert.equal(count(menu, /onAnswer\(/g), 1);
  assert.match(menu, /className=\{`menu-item pm-scope[^\n]*onClick=\{\(\) => \{ setAnchor\(null\); onAnswer\(x\.value\); \}\}/);
});

test('내용이 너무 긴 요청: 다 보지 못했으니 어떤 승인 단추도 없고 [거절]만', () => {
  const req = { ...PLATFORMS.claudeRule.req, truncated: true };
  const foot = footOf(draw(req));
  assert.deepEqual(scopes(req).items, []);
  assert.ok(foot.includes('>거절<'));
  assert.doesNotMatch(foot, /승인|btn primary/);
});

test('되돌리기 어려운 명령: 넓게 허락하는 [항상 승인 ⌄]을 보이지 않고 이번만', () => {
  const foot = footOf(draw({ ...PLATFORMS.claudeRule.req, detail: 'rm -rf dist' }));
  assert.doesNotMatch(foot, /항상 승인/);
  assert.equal(count(foot, /class="btn primary"/g), 1);
});

test('영어: 단추와 범위 글이 영어', () => {
  const req = { ...PLATFORMS.claudeRule.req, rule: { ...RULE, label: 'All commands starting with “npm test”' } };
  assert.match(footOf(draw(req, 'en')), />Decline<[\s\S]*>Always approve<[\s\S]*>Review all</);
  const { items, dests } = scopes(req, undefined, 'en');
  assert.doesNotMatch(JSON.stringify([items, dests]), /[가-힣]/);
});
