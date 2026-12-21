// '다시 하기' 계열 단추는 모두 '↻ + 글자' 한 단추(2026-12-21 소유자: "모두 통일하되, 아이콘과 글자가 따로 클릭되지 않도록 해주세요. 버튼처럼요").
// 불러오기 실패의 다시 받기·하던 일 다시 하기·오류 화면의 다시 시도·앱 맨 위 안내 띠까지 Mac 은 ui.jsx RetryButton, 폰은 parts.jsx RetryButton 으로 그려요.
// 아이콘만 있거나 글자만 있거나, 아이콘과 글자가 따로 눌리면 실패해요. 분류·자리는 ~/.ohabout-dev/design/retry-icons/CLASSIFY.md.
// 폰 부품의 그리기·두 번 누름은 mobile/test/retry-button.test.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = new URL('../../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');
const walk = (dir) => fs.readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((e) => {
  const rel = `${dir}/${e.name}`;
  if (e.isDirectory()) return walk(rel);
  return /\.(jsx|js)$/.test(e.name) ? [rel] : [];
});
const screens = [...walk('app/src'), ...walk('mobile/src')];

// ---------- 그리기
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-retry-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const React = (await import('react')).default;
const { act } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const h = React.createElement;
const bundle = async (entry, name) => {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, root).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
  return import(pathToFileURL(out).href);
};
const ui = await bundle('app/src/ui.jsx', 'ui.mjs');
const notice = await bundle('app/src/components/AppNotice.jsx', 'notice.mjs');

test('Mac RetryButton: ↻ 와 글자가 한 <button> 안(btn sm), 보이는 글자가 이름, 아이콘 크기는 btn 크기를 따름', () => {
  const { RetryButton } = ui;
  const html = renderToStaticMarkup(h(RetryButton, { onClick() {} }));
  assert.match(html, /^<button type="button" class="btn sm retry-btn"><svg [^>]*width="13"[^>]*>[\s\S]*?<\/svg>다시 시도<\/button>$/);
  assert.equal((html.match(/<button/g) || []).length, 1, '누르는 곳은 하나');
  assert.doesNotMatch(html, /aria-label|title=/, '이름은 보이는 글자');
  assert.match(renderToStaticMarkup(h(RetryButton, { className: 'btn primary lg au-go', onClick() {} }, '지금 다시 시도')), /^<button type="button" class="btn primary lg au-go retry-btn"><svg [^>]*width="16"[\s\S]*<\/svg>지금 다시 시도<\/button>$/);
  assert.match(renderToStaticMarkup(h(RetryButton, { className: 'btn primary', onClick() {} }, '다시 시도')), /class="btn primary retry-btn"><svg [^>]*width="14"/);
  const busy = renderToStaticMarkup(h(RetryButton, { busy: true, busyText: '받는 중', onClick() {} }, '다시 받기'));
  assert.match(busy, /^<button type="button" class="btn sm retry-btn busy" aria-busy="true" aria-disabled="true"><i class="spin icon-spin" aria-hidden="true"><svg [\s\S]*<\/svg><\/i>받는 중<\/button>$/, '처리 중에는 ↻ 가 돌고 글자는 busyText, .busy 로 움직임 줄이기에서도 흐려짐');
  assert.match(read('app/src/styles.css'), /@media \(prefers-reduced-motion: reduce\) \{\n {2}\.icon-btn\.busy, \.btn\.busy, \.link-btn\.busy \{ opacity: \.55; \}/, '움직임 줄이기: ↻ 가 멈춰도 흐린 단추로 처리 중');
  // 처음 하는 일(first): ↻ 없이 글자만, 처리 중엔 BusyButton 과 같은 .spin.sm
  assert.equal(renderToStaticMarkup(h(RetryButton, { first: true, onClick() {} }, '확인')), '<button type="button" class="btn sm retry-btn">확인</button>');
  assert.equal(renderToStaticMarkup(h(RetryButton, { first: true, busy: true, onClick() {} }, '확인')), '<button type="button" class="btn sm retry-btn busy" aria-busy="true" aria-disabled="true"><i class="spin sm" aria-hidden="true"></i>확인</button>');
  assert.match(renderToStaticMarkup(h(RetryButton, { describedBy: 'f1', onClick() {} })), /aria-describedby="f1"/);
  assert.match(read('app/src/styles.css'), /\.retry-btn:not\(:is\(\.primary, \.danger, \.danger-solid\)\) > \.icon-spin \{ color: var\(--sub\); \}/, '도는 ↻ 도 멈춘 ↻ 와 같은 색');
});

test('Mac FailRetry·ErrorLine: 실패 글 바로 오른쪽 \'↻ 다시 시도\'(btn sm), 단추가 실패 글을 가리킴(aria-describedby)', () => {
  const { FailRetry, ErrorLine } = ui;
  const html = renderToStaticMarkup(h(FailRetry, { text: '목록을 불러오지 못했어요.', onClick() {} }));
  const m = html.match(/^<span class="fail-retry"><span id="([^"]+)">목록을 불러오지 못했어요\.<\/span> <button type="button" class="btn sm retry-btn" aria-describedby="([^"]+)"><svg [\s\S]*<\/svg>다시 시도<\/button><\/span>$/);
  assert.ok(m, html);
  assert.equal(m[1], m[2]);
  assert.match(renderToStaticMarkup(h(FailRetry, { text: 'x', label: '새로고침', onClick() {} })), /<\/svg>새로고침<\/button>/);
  const line = renderToStaticMarkup(h(ErrorLine, { text: '목록을 불러오지 못했어요.', onRetry() {} }));
  assert.match(line, /role="alert"><span class="fail-retry"><span id="[^"]+">목록을 불러오지 못했어요\.<\/span> <button type="button" class="btn sm retry-btn"/);
  assert.doesNotMatch(renderToStaticMarkup(h(ErrorLine, { text: 'x' })), /<button/);
  assert.match(read('app/src/styles.css'), /\.fail-retry > \.btn \{ vertical-align: middle; margin-block: -4px; \}/, '줄 높이를 늘리지 않게');
});

test('Mac 오류 화면: 앱 전체 오류의 주 단추·칸 오류의 다시 그리기도 \'↻ + 글자\' 한 단추(링크 모양 없음)', () => {
  const src = read('app/src/ErrorBoundary.jsx');
  // 06·08·09 는 같은 '화면 전체 오류'라 큰 주 단추(btn primary lg, Mac 연결 화면 au-go·폰 연결 화면 wide 와 같은 크기)
  assert.match(src, /<RetryButton className="btn primary lg" onClick=\{\(\) => window\.location\.reload\(\)\}>\{t\('common\.retry'\)\}<\/RetryButton>/);
  assert.match(read('app/src/components/Auth.jsx'), /<RetryButton className="btn primary lg au-go" /);
  assert.match(read('mobile/src/ui/Auth.jsx'), /<RetryButton className="btn primary lg wide" /);
  assert.match(src, /<FailRetry text=\{t\('ui\.partError'\)\} label=\{t\('ui\.partRetry'\)\} onClick=\{onRetry\} \/>/);
  assert.doesNotMatch(src, /link-btn/);
});

// 화면 없이 훅만 돌려 보는 자리(mobile/test/pull-fail.test.mjs 와 같은 방식). 한 시험 안 여러 자리는 끝에 한꺼번에 내려요.
async function probes(t) {
  const { createRoot } = await import('react-dom/client');
  const doc = { nodeType: 9, hidden: false, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  const before = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  const roots = [];
  t.after(async () => {
    for (const r of roots) await act(async () => r.unmount());
    for (const [k, v] of Object.entries({ window: before.window, document: before.document, IS_REACT_ACT_ENVIRONMENT: before.act })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  return async (render) => {
    const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
    const r = createRoot(container);
    roots.push(r);
    await act(async () => r.render(render()));
  };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('Mac RetryButton·안내 띠: 응답 전에 두 번 눌러도 한 번만 부르고, 동기 처리 함수도 처리 중(↻ 돎)을 보여 줌', async (t) => {
  const { RetryButton } = ui;
  const mountProbe = await probes(t);
  // 단추 함수를 Probe 안에서 불러 그 훅을 Probe 가 들고, 돌려준 <button> 의 onClick 을 그대로 눌러요.
  let calls = 0;
  let done;
  let el = null;
  function Slow() { el = RetryButton({ onClick: () => { calls += 1; return new Promise((r) => { done = r; }); }, children: '다시 시도' }); return null; }
  await mountProbe(() => h(Slow));
  await act(async () => { el.props.onClick({}); el.props.onClick({}); });
  assert.equal(calls, 1, 'Promise 처리 함수: 두 번 눌러도 한 번');
  assert.equal(el.props['aria-busy'], true, '받는 동안 ↻ 가 돎');
  await act(async () => { el.props.onClick({}); });
  assert.equal(calls, 1, '처리 중에 또 눌러도 그대로');
  await act(async () => { done(); await wait(450); });
  assert.equal(el.props['aria-busy'], undefined, '끝나면 멈춤');

  let syncCalls = 0;
  let el2 = null;
  function Sync() { el2 = RetryButton({ onClick: () => { syncCalls += 1; } }); return null; }
  await mountProbe(() => h(Sync));
  await act(async () => { el2.props.onClick({}); el2.props.onClick({}); });
  assert.equal(syncCalls, 1, '동기 처리 함수도 두 번 눌러 한 번');
  assert.equal(el2.props['aria-busy'], true, '동기여도 최소 표시 시간만큼 돎');
  await act(async () => { await wait(450); });

  let noticeCalls = 0;
  let band = null;
  function Band() { band = notice.default({ notice: { kind: 'fail', tone: 'warn', text: 'x' }, onRefresh: () => { noticeCalls += 1; }, icon: h('svg') }); return null; }
  await mountProbe(() => h(Band));
  const btn = band.props.children[1];
  await act(async () => { btn.props.onClick(); btn.props.onClick(); });
  assert.equal(noticeCalls, 1, '띠 단추도 두 번 눌러 한 번');
  await act(async () => { await wait(550); });
});

test('Mac RetryButton: 처음(first) → 다시로 바뀌어도 같은 <button> 이라 포커스를 잃지 않음, 처리 함수 오류는 onError(없으면 console.error)', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const { RetryButton } = ui;
  const m = await mountMini(t, act);
  await m.render(h(RetryButton, { first: true, onClick() {} }, '판정 기록 확인'));
  const btn = m.container.querySelector('button');
  assert.equal(btn.querySelector('svg'), null, '처음은 ↻ 없음');
  btn.focus();
  await m.render(h(RetryButton, { first: false, onClick() {} }, '판정 기록 다시 확인'));
  assert.equal(m.container.querySelector('button'), btn, '같은 요소');
  assert.equal(m.doc.activeElement, btn, '포커스 그대로');
  assert.ok(btn.querySelector('svg'), '다시는 ↻');
  assert.equal(btn.textContent, '판정 기록 다시 확인');

  let caught = null;
  let el = null;
  function Fails() { el = RetryButton({ onClick: () => { throw new Error('x'); }, onError: (e) => { caught = e; } }); return null; }
  await m.render(h(Fails));
  await act(async () => { el.props.onClick({}); await wait(450); });
  assert.equal(caught?.message, 'x', 'onError 로 받음');
  const logged = [];
  const orig = console.error;
  console.error = (e) => logged.push(e);
  try {
    function Quiet() { el = RetryButton({ onClick: async () => { throw new Error('y'); } }); return null; }
    await m.render(h(Quiet));
    await act(async () => { el.props.onClick({}); await wait(450); });
  } finally { console.error = orig; }
  assert.equal(logged[0]?.message, 'y', 'onError 가 없으면 console.error 로 남김');
});

test('안내 띠: \'↻ 새로고침\' 한 단추(btn sm), 바깥 .app-notice·단추 .app-notice-refresh 이름은 그대로', () => {
  const html = renderToStaticMarkup(h(notice.default, { notice: { kind: 'fail', tone: 'warn', text: '' }, onRefresh() {}, icon: h('svg') }));
  assert.match(html, /^<div id="app-notice" class="app-notice warn" data-kind="fail" role="status"><span class="app-notice-text" [^>]*>[^<]*<\/span><button type="button" class="app-notice-refresh btn sm"><i class="app-notice-icon" aria-hidden="true"><svg><\/svg><\/i>새로고침<\/button><\/div>$/);
  assert.doesNotMatch(html, /aria-label/);
  assert.match(read('app/src/ui/appNotice.css'), /\.app-notice-refresh \{ flex: none; -webkit-app-region: no-drag; \}/);
  for (const [file, sel] of [['mobile/src/mobile.css', '.app'], ['mobile/src/ui/authm.css', '.m-auth']]) {
    const s = read(file);
    assert.ok(s.includes(`${sel} > .app-notice .app-notice-refresh { position: relative; min-height: 32px; height: 32px; }`), `${file}: 띠 높이 40 안 보이는 높이 32`);
    assert.ok(s.includes(`${sel} > .app-notice .app-notice-refresh::after { content: ''; position: absolute; inset: -6px 0; }`), `${file}: 누르는 칸 44`);
  }
});

// ---------- 다시 생기지 않게
// '다시 하기' 계열 문구 키: 이 키를 글로 쓰는 곳은 RetryButton·FailRetry·ErrorLine(retryLabel) 안이어야 해요(↻ 없는 글자 단추 금지).
const RETRY_KEYS = [
  // 불러오기 실패의 다시 받기(가)
  'agent.import.reread', 'misc.block.recheck', 'flow.panel.waitQ.retry', 'nav.search.retry', 'nav.search.recheck', 'chat.desk.reload', 'mobile.me.platformNoMacRetry',
  // 하던 일 다시 하기(나)
  'common.retry', 'ai.chat.retry', 'ai.chat.reresearch', 'ai.ask.retry', 'ai.limitWait.retry', 'ai.limitWait.now', 'ai.chat.receiveAgain', 'auth.resend', 'auth.resendIn',
  'bots.svcGl.retry', 'bots.svcGl.tryAgain', 'bots.tf.reload', 'bots.tf.reapply', 'bots.svcGg.reconnect', 'bots.svcSl.reinstall', 'bots.svcSl.remake', 'bots.svcGh.reinstall',
  'chat.handoff.retry', 'chat.msg.sendAgain', 'chat.msg.reResearch', 'chat.msg.reAnswer', 'chat.msg.reResearchEdited', 'chat.msg.recordsRecheck', 'chat.schedule.resend',
  'flow.briefUi.reread', 'flow.panel.stage.recheck', 'flow.panel.stage.retry', 'flow.consult.reask', 'flow.review.fromAnswer', 'home.svc.resend', 'workspace.ans.retry',
  'account.deletion.recheck', 'settings.agents.recheck', 'agent.mcp.reconnectBtn',
  // 오류 화면(다)·[제안]·안내 띠·머리의 새로고침
  'auth.connect.retryNow', 'ui.partRetry', 'solo.ui.recheck', 'onboarding.agents.recheck', 'onboarding.agents.rescan', 'misc.notice.refresh',
];
const OK_TAGS = new Set(['RetryButton', 'FailRetry', 'ErrorLine']);
// 부품 밖에서 그 키를 쓰지만 아이콘과 글자가 한 누름 칸인 곳(까닭과 함께, CLASSIFY.md '예외')
const ONE_TARGET = {
  'app/src/ui.jsx': { 'common.retry': 1 }, // RetryButton 기본 글자
  'mobile/src/ui/parts.jsx': { 'common.retry': 1 }, // 폰 RetryButton 기본 글자
  'app/src/components/AppNotice.jsx': { 'misc.notice.refresh': 1 }, // 안내 띠: ↻ 와 글자가 같은 <button class="app-notice-refresh btn sm">
  'app/src/components/Attach.jsx': { 'common.retry': 1 }, // 그림 미리보기 실패 칩: 칩 전체가 한 단추, 맨 앞 '↻ 다시 시도'
  'app/src/components/Room.jsx': { 'common.retry': 1 }, // 입력칸 위 안내 줄 Banner retry → RetryButton
  'app/src/components/UserBlocks.jsx': { 'misc.block.recheck': 1 }, // ProfileBlockAction: Retry(=FailRetry)로 그림
  'app/src/dialogs/ProfileDialog.jsx': { 'misc.block.recheck': 1 }, // 프로필 메뉴 항목: ↻ 아이콘 + 글자 한 줄(항목 전체가 누름 칸)
  'mobile/src/ui/Me.jsx': { 'mobile.me.platformNoMacRetry': 1 }, // 폰 설정 줄(NavRow): 줄 전체가 한 단추, 오른쪽 ↻ (설정 목록 줄 관례)
};
// 그 글이 놓인 JSX 요소: 앞쪽 1500자를 한 글자씩 읽어 여닫는 태그를 쌓아요(스스로 닫힌 태그·이미 닫힌 요소는 빠져요). 남은 맨 안쪽 요소예요.
// 태그 머리(속성) 안의 '>' 는 그 태그와 같은 {} 깊이에서만 머리의 끝으로 봐요({wait > 0}·화살표 => 는 끝이 아님). 그래서 속성 안의
// JSX(resend={<RetryButton>…</RetryButton>})나 아직 닫히지 않은 여는 태그의 속성(label={t(..)})도 제 요소로 짚어요.
export const enclosingTag = (before) => {
  const stack = [];
  let depth = 0;
  for (let i = 0; i < before.length; i++) {
    const c = before[i];
    const top = stack.at(-1);
    if (c === '{') depth += 1;
    else if (c === '}') depth -= 1;
    else if (c === '<' && before[i + 1] === '/') {
      const m = /^<\/([A-Za-z][\w.]*)?\s*>/.exec(before.slice(i));
      if (m) { const at = m[1] ? stack.findLastIndex((e) => !e.head && e.name === m[1]) : -1; if (at >= 0) stack.length = at; i += m[0].length - 1; } // </> 조각 닫기는 쌓지 않았으니 건너뜀
    } else if (c === '<' && /[A-Za-z]/.test(before[i + 1] || '')) {
      const name = /^<([A-Za-z][\w.]*)/.exec(before.slice(i))[1];
      stack.push({ name, depth, head: true });
      i += name.length;
    } else if (top?.head && depth === top.depth && c === '/' && before[i + 1] === '>') { stack.pop(); i += 1; }
    else if (top?.head && depth === top.depth && c === '>' && before[i - 1] !== '=') top.head = false;
  }
  return stack.at(-1)?.name || '';
};
const keyUses = (src) => {
  const out = [];
  for (const key of RETRY_KEYS) {
    const re = new RegExp(`t\\('${key.replace(/\./g, '\\.')}'`, 'g');
    for (let m; (m = re.exec(src));) {
      out.push({ key, tag: enclosingTag(src.slice(Math.max(0, m.index - 1500), m.index)), line: src.slice(0, m.index).split('\n').length });
    }
  }
  return out;
};

test('다시 생기지 않게: 글이 놓인 요소 짐작이 스스로 닫힌·이미 닫힌 태그를 건너뜀', () => {
  assert.equal(enclosingTag('<button className="btn">{x ? <RetryButton onClick={() => go()} /> : null}'), 'button', '앞의 스스로 닫힌 RetryButton 에 속지 않음');
  assert.equal(enclosingTag('<RetryButton onClick={() => run()}><Icon.Check size={14} />'), 'RetryButton', '안의 아이콘이 아니라 단추');
  assert.equal(enclosingTag('<div><RetryButton>a</RetryButton><span>'), 'span', '이미 닫힌 RetryButton 뒤');
  assert.equal(enclosingTag('<FailRetry text={x} label={'), 'FailRetry', '닫히지 않은 여는 태그의 속성');
  assert.equal(enclosingTag('<RetryButton onClick={() => a > b && go()} busyText={'), 'RetryButton', '화살표·비교가 있는 속성');
  assert.equal(enclosingTag('<Code n={6} bad={!!p}\n  resend={<RetryButton disabled={wait > 0} onClick={send}>{wait > 0 ? x : '), 'RetryButton', '속성 안의 JSX 단추');
  assert.equal(enclosingTag('<Code resend={<RetryButton onClick={send}>a</RetryButton>} label={'), 'Code', '속성 안 단추가 닫힌 뒤의 다른 속성');
  assert.equal(enclosingTag('<>{ok && <b>a</b>}<button>'), 'button', '조각(<>)·닫힌 요소 뒤');
  assert.equal(enclosingTag('<button><>{a}</>'), 'button', '조각 닫기(</>)가 바깥 요소를 닫지 않음');
});

test('다시 생기지 않게: 다시 하기 계열 문구는 \'↻ + 글자\' 한 단추 안에만(글자만 단추·삼항·속성 모두)', () => {
  const found = {};
  for (const file of screens) {
    for (const { key, tag, line } of keyUses(read(file))) {
      if (OK_TAGS.has(tag)) continue;
      found[file] ??= {};
      found[file][key] = (found[file][key] || 0) + 1;
      assert.ok(ONE_TARGET[file]?.[key], `${file}:${line} ${key} 를 <${tag}> 안에 썼어요. 다시 하기 단추는 <RetryButton>(↻ + 글자 한 단추)으로`);
    }
  }
  assert.deepEqual(found, ONE_TARGET, '부품 밖 예외가 바뀌면 CLASSIFY.md 와 이 표를 함께 고쳐요');
});

// first(처음 하는 일이라 ↻ 없음)를 쓰는 곳: 새로 쓰면 이 목록과 CLASSIFY.md 의 `first` 줄을 함께 고쳐요(늘 ↻ 없는 다시 하기 단추를 막아요).
const FIRST_SITES = ['app/src/components/Message.jsx', 'mobile/src/ui/InviteSheet.jsx'];

test('다시 생기지 않게: ↻ 만 있는 단추, 아이콘과 글자가 따로 눌리는 구조, 링크 모양 다시 하기 단추 없음', () => {
  const firstAt = [];
  for (const file of screens) {
    const src = read(file);
    assert.doesNotMatch(src, /\bRetryIcon\b|retry-icon/, `${file}: 아이콘만 있던 옛 부품`);
    assert.doesNotMatch(src, /<RetryButton\b(?:=>|[^>])*\sfirst(?:[\s/>]|=\{true\})/, `${file}: first(↻ 없음)는 '처음 하는 일'일 때만 조건으로(늘 ↻ 없는 다시 하기 단추 금지)`);
    for (const m of src.matchAll(/<RetryButton\b(?:=>|[^>])*\sfirst=/g)) firstAt.push(`${file}:${src.slice(0, m.index).split('\n').length}`);
    assert.doesNotMatch(src, /<IconButton\b(?:=>|[^>])*>\s*<Icon\.Refresh\b/, `${file}: ↻ 만 있는 아이콘 단추`);
    assert.doesNotMatch(src, /<button\b(?:=>|[^>])*>\s*(?:\{[^{}]*\?\s*<i[^>]*>\s*)?<Icon\.Refresh size=\{\d+\} \/>(?:<\/i>\s*:\s*<Icon\.Refresh size=\{\d+\} \/>\})?\s*<\/button>/, `${file}: 글자 없는 ↻ 단추`);
    assert.doesNotMatch(src, /<Icon\.Refresh\b[^>]*\/>\s*(?:<\/i>)?\s*<\/(?:button|IconButton|BusyButton|Busy)>\s*\{?[^<]{0,60}<(?:button|BusyButton|Busy|RetryButton)\b/, `${file}: ↻ 단추와 글자 단추가 나란히(따로 눌림)`);
    for (const m of src.matchAll(/<RetryButton\b[^>]*?className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      assert.match(m[1] ?? m[2], /^btn\b/, `${file}: RetryButton 은 btn 체계(링크 모양 금지)`);
    }
  }
  assert.deepEqual([...new Set(firstAt.map((at) => at.replace(/:\d+$/, '')))].sort(), [...FIRST_SITES].sort(), `first 를 쓰는 곳이 바뀌었어요(${firstAt.join(', ')}). '처음 하는 일'인지 보고 FIRST_SITES·CLASSIFY.md 를 함께 고쳐요`);
  assert.equal(firstAt.length, FIRST_SITES.length, `first 는 파일마다 한 곳(${firstAt.join(', ')})`);
  // ↻ 그림을 쓰는 곳 목록: 새 자리는 '↻ + 글자 한 단추'인지 보고 더해요
  const icons = {};
  for (const file of screens) {
    const n = (read(file).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').match(/Icon\.Refresh\b|n="refresh"/g) || []).length;
    if (n) icons[file] = n;
  }
  assert.deepEqual(icons, {
    'app/src/ui.jsx': 2, // RetryButton(멈춤·돎)
    'mobile/src/ui/parts.jsx': 4, // RetryButton(멈춤·돎) · 당기기 표시 둘
    'app/src/App.jsx': 1, // 안내 띠 단추 안 ↻
    'mobile/src/ui/MobileApp.jsx': 1, // 안내 띠 단추 안 ↻
    'app/src/components/Auth.jsx': 3, // 연결 화면 안내 띠 단추 안 ↻ · 자동 로그인 기다림 표시 · 연결 시도 횟수 표시(누르지 않음)
    'mobile/src/ui/Auth.jsx': 1, // 연결 화면 안내 띠 단추 안 ↻
    'app/src/components/Attach.jsx': 1, // 칩 한 단추 안 '↻ 다시 시도'
    'app/src/dialogs/ProfileDialog.jsx': 1, // 메뉴 항목 '↻ 차단 상태 다시 확인'
    'mobile/src/ui/Me.jsx': 1, // 설정 줄 한 단추 오른쪽 ↻
    'app/src/components/AiChat.jsx': 1, // '↻ 여기서부터 다시'(되감기, 같은 줄 고쳐 보내기·복사와 한 모양의 한 단추)
    'app/src/components/Room.jsx': 1, // '↻ 다시 검토'(btn sm 한 단추)
    'app/src/components/Home.jsx': 1, // 최근 작업 이어 하기 카드(카드 전체 한 단추)
    'app/src/components/Presets.jsx': 1, // 메뉴 항목 '덮어쓰기'
    'app/src/components/ServiceBotGithub.jsx': 1, // 메뉴 항목 '키 바꾸기'
    'app/src/components/ServiceBotGoogle.jsx': 1, // 몇 분마다 확인 안내(누르지 않음)
    'app/src/components/ServiceBotAuto.jsx': 1, // 자동 정리 머리 그림(누르지 않음)
    'app/src/components/PullRefresh.jsx': 2, // 당기기 표시(누르지 않음)
  });
});

// 바꾼 자리: 파일마다 [RetryButton 수, FailRetry 수]의 아래 한계(2026-12-22). 자리가 사라지면 실패하고, 다른 가지가 더한 자리는 깨지 않아요.
// 파일이 통째로 없어지면(다른 가지가 지움) 건너뛰어요. 자리를 일부러 빼면 이 표와 CLASSIFY.md 를 함께 고쳐요.
const SITES = {
  'app/src/ErrorBoundary.jsx': [1, 1],
  'app/src/components/AgentImport.jsx': [0, 1],
  'app/src/components/AgentLimits.jsx': [1, 0],
  'app/src/components/AiChat.jsx': [3, 0],
  'app/src/components/AiOptionsPanel.jsx': [2, 0],
  'app/src/components/AppStrips.jsx': [1, 0],
  'app/src/components/Attach.jsx': [1, 0],
  'app/src/components/Auth.jsx': [3, 0],
  'app/src/components/ChatDesk.jsx': [0, 1],
  'app/src/components/Composer.jsx': [1, 0],
  'app/src/components/ConsultCard.jsx': [1, 0],
  'app/src/components/FlowBrief.jsx': [1, 0],
  'app/src/components/FlowPanel.jsx': [2, 1],
  'app/src/components/FlowReview.jsx': [1, 0],
  'app/src/components/HandoffParts.jsx': [1, 0],
  'app/src/components/Home.jsx': [1, 0],
  'app/src/components/LimitWaitCard.jsx': [3, 0],
  'app/src/components/McpList.jsx': [1, 0],
  'app/src/components/MemoConflict.jsx': [1, 0],
  'app/src/components/Message.jsx': [4, 0],
  'app/src/components/Onboarding.jsx': [3, 0],
  'app/src/components/Quotes.jsx': [0, 1],
  'app/src/components/Room.jsx': [1, 0],
  'app/src/components/ServiceBotGithub.jsx': [1, 0],
  'app/src/components/ServiceBotGitlab.jsx': [2, 0],
  'app/src/components/ServiceBotGoogle.jsx': [3, 0],
  'app/src/components/ServiceBotHome.jsx': [3, 0],
  'app/src/components/ServiceBotParts.jsx': [1, 0],
  'app/src/components/ServiceBotSlack.jsx': [2, 0],
  'app/src/components/ServiceBotTriggers.jsx': [2, 0],
  'app/src/components/ThreadPanel.jsx': [0, 2],
  'app/src/components/WorkspacePanel.jsx': [2, 0],
  'app/src/dialogs/AccountDelete.jsx': [1, 1],
  'app/src/dialogs/AskPanel.jsx': [1, 0],
  'app/src/dialogs/FeedbackAdmin.jsx': [1, 0],
  'app/src/dialogs/FlowStartDialog.jsx': [1, 0],
  'app/src/dialogs/MyTurnDialog.jsx': [0, 1],
  'app/src/dialogs/ScheduleDialog.jsx': [1, 0],
  'app/src/dialogs/SearchPalette.jsx': [0, 2],
  'app/src/dialogs/SessionSwitcher.jsx': [0, 1],
  'app/src/dialogs/Settings.jsx': [1, 1],
  'app/src/dialogs/SoloShareDialog.jsx': [0, 1],
  'app/src/dialogs/SpaceDialogs.jsx': [0, 1],
  'mobile/src/ui/AiLimits.jsx': [1, 0],
  'mobile/src/ui/AiParts.jsx': [1, 0],
  'mobile/src/ui/AiTasks.jsx': [3, 0],
  'mobile/src/ui/Ask.jsx': [1, 0],
  'mobile/src/ui/Auth.jsx': [3, 0],
  'mobile/src/ui/Composer.jsx': [1, 0],
  'mobile/src/ui/HandoffCard.jsx': [1, 0],
  'mobile/src/ui/InviteSheet.jsx': [1, 0],
  'mobile/src/ui/Me.jsx': [0, 1],
  'mobile/src/ui/Message.jsx': [1, 0],
  'mobile/src/ui/OrgAdmin.jsx': [1, 0],
  'mobile/src/ui/Setup.jsx': [0, 1],
  'mobile/src/ui/WorkspaceDecisionAction.jsx': [0, 1],
  'mobile/src/ui/WorkspaceScreen.jsx': [1, 0],
};
test('바꾼 자리: 파일마다 RetryButton·FailRetry 가 아래 한계 이상(Mac 55·16, 폰 15·3 에서 시작)', () => {
  let total = [0, 0, 0, 0];
  for (const [file, [buttons, fails]] of Object.entries(SITES)) {
    if (!fs.existsSync(new URL(file, root))) continue;
    const src = read(file);
    const n = [(src.match(/<RetryButton\b/g) || []).length, (src.match(/<FailRetry\b/g) || []).length];
    assert.ok(n[0] >= buttons, `${file}: RetryButton ${n[0]}곳(${buttons}곳 이상이어야 해요)`);
    assert.ok(n[1] >= fails, `${file}: FailRetry ${n[1]}곳(${fails}곳 이상이어야 해요)`);
    const at = file.startsWith('app/') ? 0 : 2;
    total[at] += n[0]; total[at + 1] += n[1];
  }
  assert.ok(total[0] >= 50 && total[1] >= 14 && total[2] >= 14 && total[3] >= 3, `모두 합쳐 너무 적어요: ${total}`);
  // 결정 기록 확인·초대 참여: 처음(↻ 없음)과 다시(↻)가 같은 단추 하나(누른 뒤 포커스를 잃지 않게)
  assert.match(read('app/src/components/Message.jsx'), /<RetryButton first=\{records === null\} busyText=\{t\('chat\.msg\.recordsChecking'\)\} onClick=\{read\}>\{t\(records === null \? 'chat\.msg\.recordsCheck' : 'chat\.msg\.recordsRecheck'\)\}<\/RetryButton>/);
  assert.match(read('mobile/src/ui/InviteSheet.jsx'), /<RetryButton className="btn primary lg wide" first=\{problem !== 'retry'\} disabled=\{busy\} onClick=\{onAccept\}>\{t\(problem === 'retry' \? 'common\.retry' : 'mobile\.inviteSheet\.join'\)\}<\/RetryButton>/);
  assert.match(read('app/src/dialogs/AskPanel.jsx'), /<RetryButton className="btn primary" onClick=\{\(\) => run\(tn\.key, tn\.q\)\}>/, '처리 함수의 Promise 를 넘겨 끝날 때까지 ↻ 가 돎');
  // 차단 상태 확인 실패(B): 중립 실패 글 + '↻ 차단 상태 다시 확인'(Mac 프로필 메뉴와 같은 뜻), 폰 프로필도 같은 부품
  assert.match(read('app/src/components/UserBlocks.jsx'), /<Retry text=\{t\('misc\.block\.checkFail'\)\} label=\{t\('misc\.block\.recheck'\)\} onClick=\{reload\} \/>/);
  assert.match(read('mobile/src/ui/Profile.jsx'), /Retry=\{FailRetry\}/);
  // 계정 삭제: 아래 단추 줄의 [다시 시도] 대신 실패 글 마지막 줄 끝 '↻ 다시 시도'(Mac·폰 같음)
  assert.doesNotMatch(read('app/src/dialogs/AccountDelete.jsx'), /onClick=\{load\}>\{t\('common\.retry'\)\}/);
  assert.doesNotMatch(read('mobile/src/ui/Me.jsx'), /onClick=\{load\}>\{t\('common\.retry'\)\}/);
  // 첨부 미리보기 실패 칩: 끝의 '· 다시 시도' 대신 맨 앞 '↻ 다시 시도'
  assert.doesNotMatch(read('app/src/components/Attach.jsx'), /reloadFailedOf/, '칩 이름은 보이는 글 그대로(↻ 다시 시도 · 파일 이름 · 불러오지 못했어요)');
  assert.match(read('app/src/components/Attach.jsx'), /<span className="att-retry"><Icon\.Refresh size=\{13\} \/>\{t\('common\.retry'\)\}<\/span><span className="file-name">\{f\.name\}<\/span><span className="file-size">\{t\('chat\.attachUi\.loadFailed'\)\}<\/span>/);
  assert.doesNotMatch(read('app/src/components/reports.css'), /rep-retry/);
});
