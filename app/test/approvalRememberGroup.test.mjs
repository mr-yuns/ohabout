// 승인 카드·창의 "항상 승인할 범위"(체크 상자 묶음)와 실행 단추([거절]·[승인]) 나누기(실측 13).
// 체크 상자를 실행 단추로 알고 켰다 껐다만 하던 것을 막아요: 묶음은 이름(role="group" + 머리말)이 붙은 제 줄, 단추는 그 아래 줄.
// 모든 플랫폼(Claude 규칙·계속 승인, Codex MCP 계속 승인, ACP 계속 승인만, 묻기만 하는 요청)에서 체크 0·1·2개와 내용이 너무 긴 요청(체크 비활성)을 그려 봐요.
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
  `export { default as ApprovalDialog, RememberChoice, allowLabel, approveAnswer } from ${JSON.stringify(src('dialogs/ApprovalDialog.jsx'))};`,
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
// 묶음 안쪽: 닫히지 않은 체크 상자 묶음에는 안쪽 div 가 없어(저장할 곳 고르기는 규칙을 골랐을 때만) 첫 </div> 까지가 묶음이에요.
const groupOf = (html) => {
  const at = html.indexOf('<div class="approval-remember"');
  return at < 0 ? '' : html.slice(at, html.indexOf('</div>', at) + 6);
};
const count = (s, re) => (s.match(re) || []).length;

const base = { id: 1, roomId: 7, roomTitle: 'general', dm: false, ai: 'claude', kind: 'tool', tool: 'Bash', detail: 'npm test', lines: 1 };
const RULE = { label: '‘npm test’로 시작하는 명령', raw: 'Bash(npm test:*)', code: true, dests: ['session', 'localSettings'], dest: 'localSettings' };
const PLATFORMS = {
  // Claude: 엔진이 준 규칙 + 이 요청(체크 2개)
  claudeRule: { req: { ...base, rule: RULE }, boxes: 2 },
  // Codex MCP 도구: 이 작업 동안 이 도구(체크 1개, 엔진이 지은 글)
  codexMcp: { req: { ...base, ai: 'codex', tool: 'mcp__s__n', rememberLabel: '이 작업 동안 이 도구' }, boxes: 1 },
  // ACP: 에이전트가 "항상" 선택을 준 요청은 이 요청(체크 1개)
  acpAlways: { req: { ...base, ai: 'kiro' }, boxes: 1 },
  // ACP 의 한 번만 받는 요청·보호 파일·흐름 작업 등(noRemember)과 참고 폴더 밖(outside): 체크 0개
  acpOnce: { req: { ...base, ai: 'kiro', noRemember: true }, boxes: 0 },
  outside: { req: { ...base, outside: true }, boxes: 0 },
};

test('체크 상자 묶음과 단추 묶음은 다른 묶음: 묶음은 이름 붙은 group, 단추는 묶음 밖 아래', () => {
  for (const [name, { req, boxes }] of Object.entries(PLATFORMS)) {
    const html = draw(req);
    const group = groupOf(html);
    assert.equal(count(html, /type="checkbox"/g), boxes, `${name}: 체크 ${boxes}개`);
    if (!boxes) {
      assert.equal(group, '', `${name}: 고를 것이 없으면 묶음도 없음`);
      assert.ok(!html.includes('항상 승인할 범위'), `${name}: 체크 0개면 묶음 제목이 없음`);
    } else {
      assert.match(group, /^<div class="approval-remember" role="group" aria-labelledby="([^"]+)"><span id="\1" class="mini-label">항상 승인할 범위\(선택\)<\/span>/, `${name}: 묶음 이름은 머리말`);
      assert.equal(count(group, /type="checkbox"/g), boxes, `${name}: 체크 상자는 모두 묶음 안`);
      assert.ok(!group.includes('<button'), `${name}: 실행 단추는 묶음 밖`);
      assert.ok(!group.includes('항상 승인 ·'), `${name}: 체크 글이 단추처럼 읽히는 "항상 승인 · " 머리 없이 범위만`);
      assert.ok(!group.includes('class="hint"'), `${name}: 아무것도 고르지 않았으면 안내 줄 없음`);
    }
    const foot = html.slice(html.indexOf('<div class="modal-foot">'));
    const after = group ? foot.slice(foot.indexOf(group) + group.length) : foot;
    const deny = after.indexOf('>거절<');
    const allow = after.indexOf('>이번만 승인<');
    assert.ok(deny >= 0 && allow > deny, `${name}: [거절] 다음 [이번만 승인]이 묶음 뒤(아래 줄)에`);
  }
  // 규칙 원문은 코드로, 계속 승인 글은 엔진이 준 그대로
  assert.match(groupOf(draw(PLATFORMS.claudeRule.req)), /<code>Bash\(npm test:\*\)<\/code><\/label>.*>이 요청<\/label>/);
  assert.match(groupOf(draw(PLATFORMS.codexMcp.req)), />이 작업 동안 이 도구<\/label>/);
});

test('내용이 너무 긴 요청: 묶음은 그대로, 체크 상자와 [승인]만 비활성', () => {
  const html = draw({ ...PLATFORMS.claudeRule.req, truncated: true });
  const group = groupOf(html);
  assert.equal(count(group, /type="checkbox" disabled=""/g), 2);
  assert.match(html, /class="btn primary"[^>]*disabled=""/);
});

test('영어: 묶음 제목과 범위 글이 영어', () => {
  const group = groupOf(draw(PLATFORMS.claudeRule.req, 'en'));
  assert.match(group, /class="mini-label">Always approve \(optional\)<\/span>/);
  assert.match(group, />This request<\/label>/);
  assert.doesNotMatch(group, /[가-힣]/);
});

// RememberChoice 가 그린 나무를 받아 체크 상자의 onChange 를 직접 불러 봐요(서버 렌더링이라 누르기 대신).
const tree = (props) => {
  let got = null;
  const Probe = () => { got = m.RememberChoice(props); return got; };
  renderToStaticMarkup(React.createElement(m.I18nProvider, { locale: 'ko' }, React.createElement(Probe)));
  return got;
};
const kids = (el) => React.Children.toArray(el?.props?.children);

test('체크를 켜도 승인되지 않음: 고른 값만 바뀌고, [승인]을 눌러야 그 값으로 답해요', () => {
  const calls = [];
  const req = PLATFORMS.claudeRule.req;
  const props = { req, remember: false, rule: false, dest: '', onRemember: (v) => calls.push(['remember', v]), onRule: (v) => calls.push(['rule', v]), onDest: (v) => calls.push(['dest', v]), tip: '' };
  const el = tree(props);
  assert.equal(el.props.role, 'group');
  const box = kids(el).find((k) => k.type === 'label');
  kids(box).find((k) => k.type === 'input').props.onChange({ target: { checked: true } });
  kids(el).find((k) => k.props?.rule === RULE).props.onToggle(true);
  // 둘은 함께 고를 수 없어(하나를 켜면 다른 하나를 꺼요) 기록만 바뀌고, 답(승인)은 어디에도 없어요.
  assert.deepEqual(calls, [['remember', true], ['rule', false], ['rule', true], ['remember', false]]);
  // RememberChoice 는 답하는 함수를 받지 않아요(두 자리 모두): 답은 [승인] 단추만
  for (const f of ['dialogs/ApprovalDialog.jsx', 'components/AiParts.jsx']) {
    const line = fs.readFileSync(src(f), 'utf8').split('\n').find((l) => l.includes('<RememberChoice '));
    assert.doesNotMatch(line, /onAnswer|answer\(/, f);
  }
  // 고르면 안내 줄과 단추 글이 그 선택을 따라요: [이번만 승인] → [승인]
  const on = tree({ ...props, remember: true });
  assert.ok(kids(on).some((k) => k.props?.className === 'hint'), '고르면 "[승인]을 눌러야 적용돼요" 안내');
  assert.equal(m.allowLabel(req, {}), '이번만 승인');
  assert.equal(m.allowLabel(req, { remember: true }), '승인');
  assert.equal(m.approveAnswer(req, { remember: true }), 'room');
  assert.equal(m.approveAnswer(req, { rule: true, dest: 'session' }), 'rule:session');
  assert.equal(m.approveAnswer(req, {}), 'once');
  // 고를 것이 없으면 아무것도 그리지 않아요(묶음·제목 없음)
  assert.equal(tree({ ...props, req: PLATFORMS.acpOnce.req }), null);
});
