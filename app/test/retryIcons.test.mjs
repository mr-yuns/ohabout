// '다시 하기' 단추는 자리마다 모양이 하나(2026-12-23 소유자: "아이콘 + 다시시도 버튼이 어색한 부분들이 너무 많이 보입니다").
// 그림과 글자를 함께 쓰지 않아요: 좁은 곳에는 ↻ 그림만, 넓은 곳에는 글자만. 단추를 문장 안에 끼우지 않고, 화면 하나에 실패를 알리는 곳은 하나예요.
// 자리표와 까닭은 docs/design/principles.md '불러오지 못했을 때와 다시 하기'. 폰 부품의 그리기·두 번 누름은 mobile/test/retry-button.test.mjs.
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
// 부품과 끊김 상태(lib/appNotice.js)가 같은 모듈을 보게 한 묶음으로 읽어요.
fs.writeFileSync(path.join(dir, 'entry.mjs'), [
  "export * from '../../src/ui.jsx';",
  "export { default as AppNotice } from '../../src/components/AppNotice.jsx';",
  "export { AGAIN_MS, noteConn, noticeOf, resetFails, reportFail, useBackRead, useQuietRetry } from '../../src/lib/appNotice.js';",
  "export { failWhy } from '../../src/lib/failure.js';",
  "export { useReread } from '../../src/lib/useReread.js';",
].join('\n'));
const ui = await bundle(path.relative(root.pathname, path.join(dir, 'entry.mjs')), 'ui.mjs');
const html = (C, props, ...kids) => renderToStaticMarkup(h(C, props, ...kids));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('RetryButton: 글자만(↻ 없음), 처리 중에는 글자 자리에 도는 표시만 겹쳐 폭이 그대로, 바뀐 말은 화면 읽기에만', () => {
  const { RetryButton } = ui;
  assert.equal(html(RetryButton, { onClick() {} }), '<button type="button" class="btn sm retry-btn"><span class="retry-label">다시 시도</span></button>');
  assert.equal(html(RetryButton, { className: 'btn primary lg au-go', onClick() {} }, '지금 다시 시도'), '<button type="button" class="btn primary lg au-go retry-btn"><span class="retry-label">지금 다시 시도</span></button>');
  assert.equal(html(RetryButton, { busy: true, busyText: '받는 중', onClick() {} }, '지금 받기'),
    '<button type="button" class="btn sm retry-btn busy" aria-busy="true" aria-disabled="true"><span class="retry-label">지금 받기</span><i class="spin sm" aria-hidden="true"></i><span class="sr-only">받는 중</span></button>');
  assert.match(html(RetryButton, { describedBy: 'f1', onClick() {} }), /aria-describedby="f1"/);
  const css = read('app/src/ui/retry.css');
  assert.match(css, /\.retry-btn\.busy > \.retry-label \{ opacity: 0; \}/, '글자를 지우지 않고 비치게만(폭 그대로)');
  assert.match(css, /\.retry-btn\.busy > \.spin \{ position: absolute; inset: 0; margin: auto; \}/);
});

test('RefreshButton: ↻ 그림만, 이름은 화면 읽기와 말풍선, 처리 중에는 ↻ 가 돎', () => {
  const { RefreshButton } = ui;
  const one = html(RefreshButton, { onClick() {} });
  assert.match(one, /<button [^>]*aria-label="새로고침"[^>]*><svg [\s\S]*<\/svg><\/button>/);
  assert.match(one, /class="icon-btn refresh-btn"/);
  assert.match(html(RefreshButton, { label: '다시 하기', busy: true, onClick() {} }), /aria-label="다시 하기"[\s\S]*<i class="spin icon-spin"/);
});

test('LoadFail: 가운데 한 줄 + 아래 글자 단추 하나, 까닭은 줄 때만', () => {
  const { LoadFail } = ui;
  const one = html(LoadFail, { onRetry() {} });
  const m = one.match(/^<div class="load-fail" role="alert"><p id="([^"]+)" class="load-fail-text">불러오지 못했어요<\/p><div class="load-fail-acts"><button type="button" class="btn retry-btn" aria-describedby="([^"]+)"><span class="retry-label">다시 시도<\/span><\/button><\/div><\/div>$/);
  assert.ok(m, one);
  assert.equal(m[1], m[2], '단추가 실패 글을 가리킴');
  assert.doesNotMatch(one, /<svg/, '그림 없음');
  assert.match(html(LoadFail, { why: '이 채널에 들어갈 수 없어요.', onRetry() {} }), /<p class="load-fail-why">/);
  assert.match(html(LoadFail, { onRetry() {}, more: h('button', { type: 'button', className: 'btn' }, '닫기') }), /다시 시도<\/span><\/button><button type="button" class="btn">닫기<\/button><\/div>/);
});

test('FailRow: 왼쪽 글, 오른쪽 끝 ↻, 줄 전체가 한 단추(보이는 글자 단추 없음), ErrorLine onRetry 도 같은 줄', () => {
  const { FailRow, ErrorLine } = ui;
  const one = html(FailRow, { text: '구성원을 불러오지 못했어요', onRetry() {} });
  assert.match(one, /^<span class="fail-row-box" role="alert"><button type="button" class="fail-row"><span class="fail-row-text">구성원을 불러오지 못했어요<\/span>[\s\S]*<span class="fail-row-icon"><svg [\s\S]*<\/svg><span class="sr-only">다시 시도<\/span><\/span>[\s\S]*<\/button><\/span>$/, one);
  assert.equal((one.match(/<button/g) || []).length, 1);
  assert.match(html(FailRow, { fit: true, onRetry() {} }), /class="fail-row fit"><span class="fail-row-text">불러오지 못했어요<\/span>/);
  assert.match(html(ErrorLine, { text: 'x', onRetry() {} }), /^<div class="error-line"><span class="fail-row-box" role="alert"><button type="button" class="fail-row">/);
  assert.equal(html(ErrorLine, { text: 'x' }), '<div class="error-text error-line" role="alert"><span>x</span></div>', '하던 일의 실패는 붉은 글만');
});

test('PictureRetry: 사진 자리 가운데 ↻ 하나, 이름은 화면 읽기와 말풍선', () => {
  const one = html(ui.PictureRetry, { label: 'a.png 다시 시도', onClick() {} });
  assert.match(one, /<button type="button" class="picture-retry" aria-label="a\.png 다시 시도"><span class="picture-retry-disc" aria-hidden="true"><svg /);
});

test('안내 띠: 끊김은 글만(단추 없음), 앱 전체에 걸린 실패만 글자 단추 [다시 시도] 하나', () => {
  const { AppNotice, noticeOf } = ui;
  const conn = html(AppNotice, { notice: noticeOf({ conn: 'soft' }), onRefresh() {} });
  assert.doesNotMatch(conn, /<button|<svg/);
  const fail = html(AppNotice, { notice: noticeOf({ fail: { text: '' } }), onRefresh() {} });
  assert.match(fail, /<button type="button" class="app-notice-refresh btn sm retry-btn"><span class="retry-label">다시 시도<\/span><\/button><\/div>$/);
});

test('까닭 한 줄(failWhy): 사용자가 할 수 있는 일이 있을 때만. 서버 사정이면 없음', () => {
  const { failWhy } = ui;
  const tt = (k) => k;
  assert.equal(failWhy(tt, { code: 'offline', message: 'x' }), 'common.checkNet');
  for (const code of ['server_busy', 'server_error', 'timeout', 'too_fast']) assert.equal(failWhy(tt, { code, message: 'x' }), '', code);
  assert.equal(failWhy(tt, { status: 503, code: 'whatever', message: 'x' }), '');
  assert.equal(failWhy(tt, new Error('Failed to fetch')), '', '까닭을 모르면 적지 않음');
  assert.equal(failWhy(tt, { status: 403, code: 'not_member', message: '이 채널에 들어갈 수 없어요.' }), '이 채널에 들어갈 수 없어요.');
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
test('RetryButton·띠: 응답 전에 두 번 눌러도 한 번만 부르고, 동기 처리 함수도 최소 시간만큼 처리 중을 보여 줌', async (t) => {
  const { RetryButton, AppNotice, noticeOf } = ui;
  const mountProbe = await probes(t);
  // 단추 함수를 Probe 안에서 불러 그 훅을 Probe 가 들고, 돌려준 <button> 의 onClick 을 그대로 눌러요.
  let calls = 0;
  let done;
  let el = null;
  function Slow() { el = RetryButton({ onClick: () => { calls += 1; return new Promise((r) => { done = r; }); }, children: '다시 시도' }); return null; }
  await mountProbe(() => h(Slow));
  await act(async () => { el.props.onClick({}); el.props.onClick({}); });
  assert.equal(calls, 1, 'Promise 처리 함수: 두 번 눌러도 한 번');
  assert.equal(el.props['aria-busy'], true, '받는 동안 처리 중');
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
  assert.equal(el2.props['aria-busy'], true, '동기여도 최소 표시 시간만큼');
  await act(async () => { await wait(450); });

  let noticeCalls = 0;
  let band = null;
  function Band() { band = AppNotice({ notice: noticeOf({ fail: { text: 'x' } }), onRefresh: () => { noticeCalls += 1; } }); return null; }
  await mountProbe(() => h(Band));
  const btn = band.props.children[1];
  await act(async () => { btn.props.onClick(); btn.props.onClick(); });
  assert.equal(noticeCalls, 1, '띠 단추도 두 번 눌러 한 번');
  await act(async () => { await wait(550); });
});

test('RetryButton: 처리 함수 오류는 onError, 없으면 console.error 로 남김', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const { RetryButton } = ui;
  const m = await mountMini(t, act);
  let caught = null;
  let el = null;
  function Fails() { el = RetryButton({ onClick: () => { throw new Error('x'); }, onError: (e) => { caught = e; } }); return null; }
  await m.render(h(Fails));
  await act(async () => { el.props.onClick({}); await wait(450); });
  assert.equal(caught?.message, 'x');
  const logged = [];
  const orig = console.error;
  console.error = (e) => logged.push(e);
  try {
    function Quiet() { el = RetryButton({ onClick: async () => { throw new Error('y'); } }); return null; }
    await m.render(h(Quiet));
    await act(async () => { el.props.onClick({}); await wait(450); });
  } finally { console.error = orig; }
  assert.equal(logged[0]?.message, 'y');
});

test('다시 실패해도 단추가 튀지 않음: 다시 읽는 동안 같은 단추가 그대로 있고(처리 중), 끊기면 같은 단추가 누를 수 없는 글이 되고(초점이 남음) 다시 붙으면 스스로 읽음', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const { LoadFail, FailRow, useReread, noteConn, resetFails } = ui;
  resetFails();
  const m = await mountMini(t, act);
  const reads = []; // 읽기마다 { ok, no }
  function Pane({ kind }) {
    const read = useReread();
    const [state, setState] = React.useState('wait');
    React.useEffect(() => {
      let alive = true;
      if (!read.again.current) setState('wait');
      new Promise((ok, no) => reads.push({ ok, no })).then(() => alive && setState('ok'), () => alive && setState('fail')).finally(() => alive && read.done());
      return () => { alive = false; };
    }, [read.tick]);
    if (state === 'wait') return h('p', null, '뼈대');
    if (state === 'ok') return h('p', null, '내용');
    return h(kind === 'whole' ? LoadFail : FailRow, { onRetry: read.reread, ...(kind === 'beside' && { beside: true }) });
  }
  for (const kind of ['whole', 'row', 'beside']) { // row: 그 묶음을 통째로 못 받음, beside: 내용 옆의 한 줄
    reads.length = 0;
    await m.render(h(Pane, { kind, key: kind }));
    await act(async () => { reads[0].no(new Error('x')); });
    let btn = m.container.querySelector('button');
    assert.ok(btn, `${kind}: 실패하면 단추`);
    const reactClick = () => { const k = Object.keys(btn).find((x) => x.startsWith('__reactProps')); return btn[k].onClick?.({ preventDefault() {} }); };
    await act(async () => { reactClick(); reactClick(); });
    assert.equal(reads.length, 2, `${kind}: 두 번 눌러도 한 번만 다시 읽음`);
    assert.ok(m.container.querySelector('button') === btn, `${kind}: 읽는 동안 뼈대로 갔다 오지 않고 같은 단추`);
    assert.equal(btn.getAttribute('aria-busy'), 'true');
    await act(async () => { reads[1].no(new Error('x')); await wait(450); });
    assert.ok(m.container.querySelector('button') === btn, `${kind}: 다시 실패해도 같은 단추`);
    assert.equal(btn.getAttribute('aria-busy'), null);
    if (kind === 'beside') { // 다른 내용 옆의 한 줄: 끊긴 동안은 맨 위 띠 하나만 보이게 숨어요(지키던 초점이 있을 때는 아래처럼 둠)
      await act(async () => { noteConn(false); });
      assert.equal(m.container.textContent, '', '끊긴 동안은 줄이 없음');
      const before = reads.length;
      await act(async () => { noteConn(true); });
      assert.deepEqual([reads.length, m.container.textContent], [before + 1, ''], '다시 붙어 읽는 동안에도 번쩍 나타나지 않음');
      await act(async () => { reads[before].no(new Error('x')); await wait(20); });
      btn = m.container.querySelector('button');
      assert.ok(btn && btn.getAttribute('aria-disabled') !== 'true', '그래도 못 읽었을 때만 다시 나타남');
      reads.length = 2;
      btn.focus();
    }
    await act(async () => { noteConn(false); });
    assert.ok(m.container.querySelector('button') === btn, `${kind}: 끊겨도 같은 단추라 초점을 잃지 않음`);
    assert.deepEqual([btn.getAttribute('aria-disabled'), btn.getAttribute('tabindex')], ['true', '-1'], `${kind}: 끊긴 동안은 누를 수 없음(맨 위 띠가 알림)`);
    await act(async () => { reactClick(); });
    assert.equal(reads.length, 2, `${kind}: 끊긴 동안 눌러도 읽지 않음`);
    assert.match(m.container.textContent, kind === 'beside' ? /불러오지 못했어요/ : /연결되면 보여 드려요/);
    await act(async () => { noteConn(true); });
    assert.equal(reads.length, 3, `${kind}: 다시 붙으면 스스로 읽음`);
    await act(async () => { reads[2].no(new Error('x')); await wait(20); });
    assert.ok(m.container.querySelector('button') === btn && btn.getAttribute('aria-disabled') !== 'true', `${kind}: 그래도 못 읽으면 같은 단추를 다시 누를 수 있음`);
    await act(async () => { reactClick(); });
    await act(async () => { reads[3].ok(); await wait(20); });
    assert.equal(m.container.textContent, '내용');
  }
  resetFails();
});

test('보이던 목록 아래의 한 줄(later): 두 번 더 읽어 보고도 안 될 때만 나타나고, 끊긴 동안은 숨음. 할 일이 없는 실패(useQuietRetry)는 글 없이 계속 읽음', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const { AGAIN_MS, FailRow, noteConn, resetFails, useQuietRetry } = ui;
  resetFails();
  const m = await mountMini(t, act);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.mock.method(Math, 'random', () => 0.5);
  const step = (ms) => act(async () => { t.mock.timers.tick(ms); for (let i = 0; i < 5; i += 1) await Promise.resolve(); t.mock.timers.tick(200); });
  let reads = 0;
  await m.render(h('div', null, '보이던 줄', h(FailRow, { later: true, onRetry: () => { reads += 1; } })));
  assert.equal(m.container.textContent, '보이던 줄', '처음 실패는 말하지 않음');
  await step(AGAIN_MS[0]);
  assert.deepEqual([reads, m.container.textContent], [1, '보이던 줄']);
  await step(AGAIN_MS[1]);
  assert.equal(reads, 2);
  assert.match(m.container.textContent, /불러오지 못했어요/, '두 번 더 읽어도 안 되면 한 줄');
  await act(async () => { noteConn(false); });
  assert.equal(m.container.textContent, '보이던 줄', '끊긴 동안은 맨 위 띠 하나만');
  await act(async () => { noteConn(true); });

  let quiet = 0;
  function Silent({ failed }) { useQuietRetry(failed, () => { quiet += 1; }); return h('p', null, '고른 것'); }
  await m.render(h(Silent, { failed: true }));
  for (const ms of [AGAIN_MS[0], AGAIN_MS[1], AGAIN_MS[2]]) await step(ms);
  assert.deepEqual([quiet, m.container.textContent], [3, '고른 것']);
  await m.render(h(Silent, { failed: false }));
  await step(AGAIN_MS[2]);
  assert.equal(quiet, 3, '읽었으면 멈춤');
  resetFails();
});

test('다시 해도 같은 실패(권한 없음·나감·지워짐)는 까닭만: 단추도, 저절로 읽기도, "연결되면 보여 드려요"도 없음', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const { AGAIN_MS, FailRow, LoadFail, MoreRow, noteConn, resetFails } = ui;
  resetFails();
  const m = await mountMini(t, act);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let reads = 0;
  const onRetry = () => { reads += 1; };
  for (const error of [{ status: 403, code: 'not_member', message: '참여 중이 아니에요' }, { status: 404, code: 'no_room' }, { code: 'forbidden' }, { denied: true }]) {
    for (const [C, props] of [[LoadFail, { onRetry }], [FailRow, { onRetry }], [FailRow, { onRetry, later: true }], [MoreRow, { failed: true, onMore: onRetry }]]) {
      await m.render(h(C, { ...props, error, key: Math.random() }));
      const name = `${C.name} ${JSON.stringify(error)}`;
      assert.ok(!m.container.querySelector('button'), `${name}: 단추 없음`);
      assert.ok(m.container.textContent.length > 3 && !/연결되면/.test(m.container.textContent), `${name}: 까닭은 말함`);
      await act(async () => { noteConn(false); });
      assert.ok(!/연결되면/.test(m.container.textContent), `${name}: 끊긴 동안에도 그대로`);
      await act(async () => { noteConn(true); for (const ms of AGAIN_MS) t.mock.timers.tick(ms * 1.3); });
      assert.equal(reads, 0, `${name}: 저절로 읽지 않음`);
    }
  }
  // 서버 사정(5xx)·앞단이 준 404 처럼 잠깐일 수 있는 것은 그대로 다시 읽어요
  for (const error of [{ status: 503, code: 'server_busy' }, { status: 404 }, new Error('fetch failed')]) {
    await m.render(h(FailRow, { onRetry, error, key: Math.random() }));
    assert.ok(m.container.querySelector('button'), JSON.stringify(error));
  }
  await m.render(null);
  resetFails();
});

test('끊긴 동안 실패 한 줄에 초점이 있으면 떠날 때까지만 두고, 떠나면 숨음', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const { FailRow, noteConn, resetFails } = ui;
  resetFails();
  const m = await mountMini(t, act);
  await m.render(h('div', null, '목록', h(FailRow, { beside: true, onRetry: () => {} })));
  const btn = m.container.querySelector('button');
  btn.focus();
  await act(async () => { noteConn(false); });
  assert.ok(m.container.querySelector('button') === btn && !m.container.querySelector('.fail-row-icon'), '초점을 잃지 않게 글만');
  btn.blur();
  await act(async () => { btn[Object.keys(btn).find((x) => x.startsWith('__reactProps'))].onBlur(); });
  assert.equal(m.container.textContent, '목록');
  await m.render(null);
  resetFails();
});

test('끊긴 동안 통째로 못 받은 묶음(제목만 있는 자리)은 비워 두지 않고 "연결되면 보여 드려요", 내용이 보이는 곳의 줄(beside·later·다음 쪽)은 숨음', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const { ErrorLine, FailRow, MoreRow, noteConn, resetFails } = ui;
  resetFails();
  const m = await mountMini(t, act);
  const onRetry = () => {};
  await act(async () => { noteConn(false); });
  for (const [name, el] of [['FailRow', h(FailRow, { onRetry })], ['글이 따로 있는 FailRow', h(FailRow, { text: '구성원을 불러오지 못했어요', onRetry })], ['ErrorLine', h(ErrorLine, { text: '요청을 불러오지 못했어요', onRetry })]]) {
    await m.render(h('section', { key: name }, el));
    assert.equal(m.container.textContent, '연결되면 보여 드려요', `${name}: 없는 것처럼 비워 두지 않음`);
    assert.ok(!m.container.querySelector('.fail-row-icon'), `${name}: 누를 것은 없음`);
  }
  for (const [name, el] of [['beside', h(FailRow, { beside: true, onRetry })], ['later', h(FailRow, { later: true, onRetry })], ['ErrorLine beside', h(ErrorLine, { beside: true, text: '확인하지 못했어요', onRetry })], ['MoreRow', h(MoreRow, { failed: true, onMore: onRetry })]]) {
    await m.render(h('section', { key: name }, '보이던 것', el));
    assert.equal(m.container.textContent, '보이던 것', `${name}: 맨 위 띠 하나만`);
  }
  await m.render(null);
  resetFails();
});

test('내용 옆의 실패 줄에는 beside 를 붙여 둠(끊긴 동안 보이는 목록에 "연결되면"이 끼지 않게)', () => {
  const app = (p) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
  const mobile = (p) => fs.readFileSync(new URL(`../../mobile/src/ui/${p}`, import.meta.url), 'utf8');
  for (const [name, src, re] of [
    ['Presets', app('components/Presets.jsx'), /<FailRow beside onRetry=\{load\.retry\}/],
    ['RoomSettingsPane', app('components/RoomSettingsPane.jsx'), /<FailRow beside onRetry=\{presetsLoad\.retry\}/],
    ['ThreadPanel', app('components/ThreadPanel.jsx'), /<FailRow beside className="thread-page-error"/],
    ['ReportHistory', app('components/ReportHistory.jsx'), /error\?\.more && <FailRow beside /],
    ['InfoPanel', app('components/InfoPanel.jsx'), /<FailRow beside=\{items\.length > 0\}/],
    ['SearchPalette', app('dialogs/SearchPalette.jsx'), /hits\.length > 0 && <div className="palette-fail"[^\n]*<FailRow beside /],
    ['BotConsentSettings', app('components/BotConsentSettings.jsx'), /<ErrorLine stay text=\{t\('composer\.consent\.unsure'\)\}/],
    ['AiConsentSettings', mobile('AiConsentSettings.jsx'), /<ErrorLine stay text=\{t\('composer\.consent\.unsure'\)\}/],
    ['AiParts', mobile('AiParts.jsx'), /problem && s\.entries\.length \? <FailRow beside /],
    ['Chats', mobile('Chats.jsx'), /<FailRow beside=\{!!archivedShown\?\.length\}/],
  ]) assert.match(src, re, name);
});

test('로그인한 기기(Mac): 받아 둔 목록은 서버 주소와 계정이 모두 같을 때만, 로그아웃시킨 기기는 다시 읽지 못해도 바로 빠짐', () => {
  const src = fs.readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  assert.match(src, /<DevicesGroup who=\{`\$\{serverUrl\}\|\$\{user\.id\}`\}/);
  assert.match(src, /<Account key=\{accountKey\} serverUrl=\{serverUrl\}/);
  assert.match(src, /api\('DELETE', `\/api\/me\/devices\/\$\{ask\.id\}`\); setList\(\(l\) => keepDevices\(who, l\.filter\(\(x\) => x\.id !== ask\.id\)\)\);/);
});

test('로그인한 기기: 이 기기는 늘 맨 위, 나머지는 받은 순서 그대로(Mac·폰 공용, S2M-04)', async () => {
  const { keepDevices, lastDevices } = await import('../src/lib/lastDevices.js');
  const got = [{ id: 3 }, { id: 9 }, { id: 1, current: true }, { id: 4 }];
  assert.deepEqual(keepDevices('s2m', got).map((d) => d.id), [1, 3, 9, 4]);
  assert.deepEqual(lastDevices('s2m').map((d) => d.id), [1, 3, 9, 4]);
  assert.deepEqual(got.map((d) => d.id), [3, 9, 1, 4], '받은 목록은 건드리지 않음');
});

test('화면 읽기는 나타날 때 한 번만 말함: 끊김·다시 붙음으로 글이 바뀌어도 되풀이하지 않음', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const { FailRow, LoadFail, noteConn, resetFails } = ui;
  resetFails();
  const m = await mountMini(t, act);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  for (const C of [LoadFail, FailRow]) {
    await m.render(h(C, { onRetry() {}, key: C.name }));
    const box = m.container.querySelector('[role="alert"]');
    assert.equal(box.getAttribute('aria-live'), null, `${C.name}: 처음에는 말함`);
    await act(async () => { t.mock.timers.tick(1100); });
    assert.equal(box.getAttribute('aria-live'), 'off', `${C.name}: 그 뒤로는 조용히`);
    await act(async () => { noteConn(false); });
    assert.ok(m.container.querySelector('[role="alert"]') === box, `${C.name}: 같은 요소`);
    assert.equal(box.getAttribute('aria-live'), 'off');
    await act(async () => { noteConn(true); });
  }
  await m.render(null);
  resetFails();
});

test('받지 못한 사진: 끊긴 동안 ↻ 를 감추고, 다시 붙으면 화면에 보이는 것만 흩뜨려서 한 번씩 스스로 받음', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const { PictureRetry, noteConn, resetFails } = ui;
  resetFails();
  const m = await mountMini(t, act);
  const eyes = new Map(); // 요소 → 보이는지 알리는 함수
  const before = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; } observe(el) { eyes.set(el, (on) => this.fn([{ isIntersecting: on }])); } disconnect() {} };
  t.after(() => { globalThis.IntersectionObserver = before; });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const got = [];
  await m.render(h('div', null, ...['가', '나', '다'].map((name) => h(PictureRetry, { key: name, label: name, local: name === '다', onClick: () => { got.push(name); } }))));
  const [a, b, c] = m.container.querySelectorAll('button');
  const disc = (el) => !!el.querySelector('.picture-retry-disc');
  assert.deepEqual([disc(a), disc(b), disc(c)], [true, true, true]);
  await act(async () => { noteConn(false); });
  assert.deepEqual([disc(a), disc(b), disc(c)], [false, false, true], '끊긴 동안 ↻ 없음(이 Mac 의 파일은 그대로)');
  await act(async () => { noteConn(true); });
  assert.deepEqual([disc(a), disc(b)], [true, true]);
  await act(async () => { eyes.get(a)(true); eyes.get(b)(false); });
  assert.deepEqual(got, [], '바로 몰리지 않음');
  await act(async () => { t.mock.timers.tick(1300); });
  assert.deepEqual(got, ['가'], '보이는 것만 한 번');
  await act(async () => { eyes.get(b)(true); t.mock.timers.tick(1300); });
  assert.deepEqual(got, ['가', '나'], '화면 밖의 것은 보일 때');
  await act(async () => { t.mock.timers.tick(300_000); });
  assert.deepEqual(got, ['가', '나'], '그래도 못 받으면 되풀이하지 않고 ↻ 로 남음');
  await m.render(null);
  resetFails();
});

// ---------- 다시 생기지 않게
// '다시 하기' 계열 문구 키: 이 키를 글로 쓰는 곳은 아래 부품 안이어야 해요(자리에 맞는 모양과 '한 번만 불림'을 부품이 지켜요).
const RETRY_KEYS = [
  // 불러오기 실패의 다시 받기
  'misc.block.recheck', 'chat.desk.reload',
  // 하던 일 다시 하기
  'common.retry', 'ai.chat.retry', 'ai.chat.reresearch', 'ai.ask.retry', 'ai.limitWait.retry', 'ai.limitWait.now', 'ai.chat.receiveAgain', 'auth.resend', 'auth.resendIn',
  'bots.core.callAgain',
  'chat.handoff.retry', 'chat.msg.sendAgain', 'chat.msg.reResearch', 'chat.msg.reAnswer', 'chat.msg.reResearchEdited', 'chat.msg.recordsRecheck', 'chat.schedule.resend',
  'flow.briefUi.reread', 'flow.panel.stage.recheck', 'flow.panel.stage.retry', 'flow.consult.reask', 'flow.review.fromAnswer', 'home.svc.resend', 'workspace.ans.retry',
  'account.deletion.recheck', 'settings.agents.recheck', 'agent.mcp.reconnectBtn',
  // 오류 화면·안내 띠·머리의 새로고침
  'auth.connect.retryNow', 'ui.crashReload', 'solo.ui.recheck', 'onboarding.agents.recheck', 'onboarding.agents.rescan', 'misc.notice.refresh',
];
const OK_TAGS = new Set(['RetryButton', 'RefreshButton', 'LoadFail', 'FailRow', 'ErrorLine', 'PictureRetry']);
// 부품 밖에서 그 키를 쓰는 곳(까닭과 함께)
const OUTSIDE = {
  'app/src/ui.jsx': { 'common.retry': 2, 'misc.notice.refresh': 1 }, // 부품의 기본 글자·이름
  'mobile/src/ui/parts.jsx': { 'common.retry': 2, 'misc.notice.refresh': 1 }, // 부품의 기본 글자·이름
  'app/src/components/McpList.jsx': { 'agent.mcp.reconnectBtn': 3 }, // 끊긴 줄의 글자 단추와 그 이름, 연결된 커넥터의 ⋯ 메뉴 항목(그림 없음)
  'app/src/components/AppNotice.jsx': { 'common.retry': 1 }, // 띠의 글자 단추(스스로 처리 중을 셈)
  'app/src/components/Room.jsx': { 'common.retry': 1 }, // 입력칸 위 안내 줄 Banner retry → RetryButton
  'app/src/components/ConsultCard.jsx': { 'flow.consult.reask': 1 }, // 누르면 사람 메뉴가 열리는 글자 단추(글자 + ▾): 처리 중 표시는 확인 창이 맡음
  'app/src/components/UserBlocks.jsx': { 'misc.block.recheck': 1 }, // ProfileBlockAction: Retry(=FailRow)로 그림
  'app/src/dialogs/ProfileDialog.jsx': { 'misc.block.recheck': 1 }, // 프로필 메뉴 항목(메뉴는 모든 항목이 그림 + 글자)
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
  assert.equal(enclosingTag('<FailRow text={x} label={'), 'FailRow', '닫히지 않은 여는 태그의 속성');
  assert.equal(enclosingTag('<RetryButton onClick={() => a > b && go()} busyText={'), 'RetryButton', '화살표·비교가 있는 속성');
  assert.equal(enclosingTag('<Code n={6} bad={!!p}\n  resend={<RetryButton disabled={wait > 0} onClick={send}>{wait > 0 ? x : '), 'RetryButton', '속성 안의 JSX 단추');
  assert.equal(enclosingTag('<Code resend={<RetryButton onClick={send}>a</RetryButton>} label={'), 'Code', '속성 안 단추가 닫힌 뒤의 다른 속성');
  assert.equal(enclosingTag('<>{ok && <b>a</b>}<button>'), 'button', '조각(<>)·닫힌 요소 뒤');
  assert.equal(enclosingTag('<button><>{a}</>'), 'button', '조각 닫기(</>)가 바깥 요소를 닫지 않음');
});

test('다시 생기지 않게: 다시 하기 계열 문구는 다시 하기 부품 안에만', () => {
  const found = {};
  for (const file of screens) {
    for (const { key, tag, line } of keyUses(read(file))) {
      if (OK_TAGS.has(tag)) continue;
      found[file] ??= {};
      found[file][key] = (found[file][key] || 0) + 1;
      assert.ok(OUTSIDE[file]?.[key], `${file}:${line} ${key} 를 <${tag}> 안에 썼어요. 자리에 맞는 부품(${[...OK_TAGS].join('·')})으로`);
    }
  }
  assert.deepEqual(found, OUTSIDE, '부품 밖 예외가 바뀌면 까닭을 적고 이 표를 고쳐요');
});

// 어긴 자리를 '파일:줄 까닭' 으로 모아 한꺼번에 보여요(다른 가지를 합친 뒤 옛 모양이 돌아오면 고칠 곳을 바로 알게).
const lineAt = (src, i) => src.slice(0, i).split('\n').length;
const blank = (src) => src.replace(/\/\*[\s\S]*?\*\/|(^|[\s;{(,])\/\/.*$/gm, (m, a) => (a || '') + m.slice((a || '').length).replace(/[^\n]/g, ' ')); // 주석을 지워도 줄 번호는 그대로
const none = (bad) => assert.deepEqual(bad, [], `\n${bad.join('\n')}\n옮기는 법: docs/design/principles.md '불러오지 못했을 때와 다시 하기'\n`);

test('다시 생기지 않게: ↻ 와 글자를 한 단추에 함께 쓰지 않음, 글자 단추 안에 ↻ 없음, 옛 부품 없음', () => {
  const bad = [];
  const icons = {};
  const at = {};
  for (const file of screens) {
    const src = blank(read(file));
    const find = (re, why, ok = () => false) => { for (const m of src.matchAll(re)) if (!ok(m)) bad.push(`${file}:${lineAt(src, m.index)} ${why}`); };
    find(/\bFailRetry\b|\bLoadFailed\b|\bRetryIcon\b|retry-icon|"fail-retry"/g, '없앤 부품이에요. 다른 내용이 보이는 곳은 FailRow, 아무것도 없으면 LoadFail');
    find(/<RetryButton\b(?:=>|[^>])*>\s*(?:\{[^{}]*\?\s*)?<Icon\./g, 'RetryButton 은 글자만. 그림만 둘 곳은 RefreshButton');
    find(/\bon(?:Retry|More)=\{\(\) => (?:\{ )?set[A-Z]\w*\(/g, '상태를 비우거나 숫자만 올리면 읽는 동안 줄이 사라졌다 나타나요. 읽기가 끝나면 풀리는 Promise 를 주세요(lib/useReread.js)');
    find(/<RetryButton\b(?:=>|[^>])*\sfirst\b/g, '없앤 속성 first');
    find(/<RetryButton\b[^>]*?className=(?:"([^"]*)"|\{`([^`]*)`\})/g, 'RetryButton 은 btn 체계예요(링크 모양 금지)', (m) => /^btn\b/.test(m[1] ?? m[2]));
    for (const m of src.matchAll(/Icon\.Refresh\b|n="refresh"/g)) { icons[file] = (icons[file] || 0) + 1; (at[file] ??= []).push(lineAt(src, m.index)); }
  }
  // ↻ 그림을 부품 밖에서 직접 쓰는 곳: 새 자리는 RefreshButton·FailRow·PictureRetry 로 그릴 수 없는지 먼저 봐요
  const drawn = {
    'app/src/ui.jsx': 5, // 부품: RefreshButton 하나, FailRow·PictureRetry 의 멈춤·돎 둘씩
    'mobile/src/ui/parts.jsx': 4, // 부품의 멈춤·돎 둘, 당기기 표시 둘
    'mobile/src/ui/Message.jsx': 2, // 사진 자리 가운데 ↻(누르는 칸은 사진 단추 전체) · 말풍선 메뉴 항목
    'app/src/components/SendState.jsx': 1, // 보내지 못한 글의 ↻ | ✕(D-19)
    'mobile/src/ui/SendState.jsx': 1, // 위와 같음
    'app/src/components/Attach.jsx': 1, // 보낼 파일 타일의 ↻(타일이 한 단추)
    'app/src/components/Auth.jsx': 1, // 자동 로그인 기다림(누르지 않음)
    'app/src/components/AiOptionsPanel.jsx': 1, // HeadRefresh: 모델 고르는 창의 머리(그림만, 2026-12-23 소유자 확정)
    'app/src/components/AiChat.jsx': 1, // '여기서부터 다시'(되감기, 고쳐 보내기·복사와 한 줄의 한 모양)
    'app/src/components/Room.jsx': 1, // '다시 검토'(아직 실패가 아닌 하는 일)
    'mobile/src/ui/PhotoSheet.jsx': 1, // 사진 판: 받지 못한 사진 위 ↻(사진 한 칸이 한 단추)
    'app/src/components/PullRefresh.jsx': 1, // 당기기 표시(누르지 않음)
    'app/src/dialogs/ProfileDialog.jsx': 1, // 메뉴 항목
  };
  for (const file of new Set([...Object.keys(icons), ...Object.keys(drawn)])) {
    if ((icons[file] || 0) !== (drawn[file] || 0)) bad.push(`${file}:${(at[file] || []).join(',')} ↻ 그림을 직접 그린 곳이 ${drawn[file] || 0}곳이어야 하는데 ${icons[file] || 0}곳. 글자와 함께 쓰지 말고 RefreshButton·FailRow·PictureRetry 로(메뉴 항목이면 이 표를 고쳐요)`);
  }
  none(bad);
});

// 다시 하는 단추가 문장 뒤에 바로 붙었는지: 단추 바로 앞의 형제가 글({t('…')}·{problem}·화면 글자)이거나, 단추가 문단(<p>) 안이에요.
export const inSentence = (before) => {
  if (enclosingTag(before) === 'p') return true;
  let b = before.trimEnd();
  for (let cut; (cut = b.replace(/\{[^{}<>]*(?:&&|\?)\s*\(?$/, '').trimEnd()) !== b;) b = cut; // {조건 && ( 는 건너뛰고 그 앞의 형제를 봐요
  if (/[>}][^<>{}]*[가-힣][^<>{}]*$/.test(b)) return true;
  const last = /(^|[^=])(\{[^{}<>]*(?:\{[^{}]*\}[^{}<>]*)*\})$/.exec(b)?.[2] || '';
  return /^\{(?:[^{}]*(?:\?|:|&&|\|\|)\s*)?(?:t|tNow|sentenceLines|errorText|failureText)\(/.test(last) || /^\{[\w.?]*(?:text|message|error|problem)\}$/i.test(last);
};
test('다시 생기지 않게: 다시 하는 단추를 문장 안에 끼우지 않음', () => {
  for (const x of ["<div className=\"board-empty\">{t('misc.notice.notLoaded')} ", "<p>{problem} {canRetry && ", '<span>불러오지 못했어요. ', "<p className=\"x\"><b>a</b>", "<div>{error.message}\n  "]) assert.equal(inSentence(x), true, x);
  for (const x of ["<div><p>{t('a')}</p>", "<div>{open ? <b>{t('a')}</b> : null}\n", "<div>{btn('no', t('a'))}", "<span>{t('a')}</span>\n{s.login ? <Login /> : s.failed ? ", '<div className="acts">', '<Row action={', "<div title={t('a')}>", '<div>{list.map((x) => <i key={x} />)}\n']) assert.equal(inSentence(x), false, x);
  const bad = [];
  for (const file of screens) {
    const src = blank(read(file));
    for (const m of src.matchAll(/<(?:RetryButton|RefreshButton)\b/g)) if (inSentence(src.slice(Math.max(0, m.index - 1500), m.index))) bad.push(`${file}:${lineAt(src, m.index)} 문장 뒤에 단추가 붙었어요. 줄 전체가 단추인 FailRow(다른 내용이 있을 때)나 가운데 LoadFail 로`);
  }
  none(bad);
});

test('다시 생기지 않게: 맨 위 띠로 올리는 실패(useScreenFail)는 앱 전체의 일(열쇠 맞추기를 멈춤) 하나뿐', () => {
  const bad = [];
  const kept = [];
  for (const file of screens) {
    if (file === 'app/src/lib/appNotice.js') continue;
    const src = blank(read(file));
    for (const m of src.matchAll(/\buseScreenFail\(([^\n]*)/g)) {
      if (m[1].startsWith("keysHeld ? tNow('core.e2ee.syncHeld')")) kept.push(file);
      else bad.push(`${file}:${lineAt(src, m.index)} 띠 대신 그 자리에서 알려요: 보일 것이 없으면 LoadFail, 있으면 FailRow, 목록의 다음 쪽이면 MoreRow`);
    }
  }
  none(bad);
  assert.deepEqual(kept, ['app/src/App.jsx', 'mobile/src/ui/MobileApp.jsx']);
});

test('다시 생기지 않게: 보이던 것이 그대로 있으면 스스로 다시 읽어 본 뒤에만 말함(D-24, FailRow later)', () => {
  // 빈 자리면 LoadFail, 보이면 FailRow 로 갈라 그리는 곳: FailRow 에는 later(조용히 두 번 더 읽음)나 까닭 글(text)·보낸 일의 실패(local)가 있어야 해요
  const bad = [];
  let seen = 0;
  for (const file of screens) {
    const src = blank(read(file));
    for (const m of src.matchAll(/<FailRow\b((?:[^<>]|=>)*)\/>\s*(?:<\/div>\s*)?:\s*<LoadFail\b|<LoadFail\b(?:[^<>]|=>)*\/>\s*:\s*(?:<div[^<>]*>\s*)?<FailRow\b((?:[^<>]|=>)*)\/>/g)) {
      seen += 1;
      if (!/(?:^|\s)(?:later|local|text)\b/.test(m[1] ?? m[2])) bad.push(`${file}:${lineAt(src, m.index)} 보이던 것이 그대로면 <FailRow later …>`);
    }
  }
  assert.ok(seen >= 8, `찾는 식이 맞는지(${seen})`);
  none(bad);
});

test('보이던 목록을 새로 읽지 못한 줄(FailRow later)은 목록 아래: 나타나고 사라져도 읽던 줄이 움직이지 않음', () => {
  // 파일 → 그 목록이 끝나는 곳. 실패 줄은 그보다 뒤에 있어야 해요
  const ends = {
    'components/AlertsList.jsx': 'onOpen={() => onAgent?.(row)} />', 'components/ServiceBots.jsx': '</React.Fragment>', 'components/ReportHistory.jsx': '</article>',
    'components/UserBlocks.jsx': '</article>', 'components/Quotes.jsx': '<QuoteList quotes={quotes}', 'components/InfoPanel.jsx': "t('room.info.noLinks')",
    'dialogs/ThreadsDialog.jsx': '</ul>', 'dialogs/MyTurnDialog.jsx': '{waiting.map(', 'dialogs/BookmarksDialog.jsx': '</ul>', 'dialogs/ProfileDialog.jsx': '</dl>', 'dialogs/SpaceDialogs.jsx': 'className="user-list space-members"',
    'components/Sidebar.jsx': '<div className="room-list', 'components/Room.jsx': '<Message key={it.key}',
    'components/ConnectedServices.jsx': 'onClick={u.go}', 'components/SvcConnList.jsx': "setWiz({ id: p.id, mode: 'connect' })",
  };
  for (const [file, end] of Object.entries(ends)) {
    const src = fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    const rows = [...src.matchAll(/<FailRow[^>]* later/g)].map((m) => m.index); // 한 파일에 목록이 여럿이면 그 목록 뒤의 것
    assert.ok(rows.some((row) => src.lastIndexOf(end, row) > 0), `${file}: 목록(${end}) 뒤에 실패 줄`);
  }
});
