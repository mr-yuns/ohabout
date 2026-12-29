// Mac 입력칸·카드·만들기 창 다듬기(2026-12-25 QA DM-03·04·05·14·15·60·61·66·67·77, MR-03, DP-11)
// 카드·도구 줄은 작은 문서 흉내(support/miniDom.mjs) 위에 실제로 그려요.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { miniDom } from './support/miniDom.mjs';
import { claudeTools } from '../electron/ai/claude.mjs';
import { codexTools } from '../electron/ai/codex.mjs';
import { koT } from '../core/i18n/index.mjs';

const app = new URL('../', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(app, p), 'utf8');
const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-mac-polish-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const channels = []; // React act 가 여는 MessageChannel 을 모아 마지막에 닫아요
globalThis.MessageChannel = class extends globalThis.MessageChannel { constructor() { super(); channels.push(this); } };
after(() => { for (const { port1, port2 } of channels) { port1.close(); port2.close(); } });
const out = path.join(dir, 'b.mjs');
await build({
  stdin: {
    contents: `
export { default as React, act } from 'react'; export { createRoot } from 'react-dom/client'; export { renderToStaticMarkup } from 'react-dom/server';
export { CardList } from './src/dialogs/AskPanel.jsx';
export { Tools } from './src/components/WorkspacePanel.jsx';
export { default as HandoffCard } from './src/components/HandoffCard.jsx';
export { default as MentionList } from './src/components/MentionList.jsx';
export { default as ReportForm } from './src/components/ReportForm.jsx';`, resolveDir: app, loader: 'jsx',
  },
  outfile: out, bundle: true, format: 'esm', platform: 'node', jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.md': 'text' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const dom = miniDom();
dom.doc.contains = (el) => !!el;
const nothing = class { observe() {} disconnect() {} unobserve() {} };
const localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.assign(dom.view, {
  setTimeout, clearTimeout, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, dispatchEvent() {}, localStorage,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), innerWidth: 1280, innerHeight: 800, location: { href: 'http://localhost/' }, navigator: {},
});
dom.view.window = dom.view;
for (const [k, v] of Object.entries({
  window: dom.view, document: dom.doc, localStorage, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: dom.view.requestAnimationFrame, cancelAnimationFrame: clearTimeout,
  getComputedStyle: () => ({ getPropertyValue: () => '', overflowY: '' }), ResizeObserver: nothing, MutationObserver: nothing, HTMLElement: class {}, Element: class {}, Node: class {},
})) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { React, act, createRoot, renderToStaticMarkup, ...ui } = await import(pathToFileURL(out).href);
const h = React.createElement;
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
const all = (sel) => [...dom.doc.body.querySelectorAll(sel)];
const names = () => all('button').map((b) => b.textContent);
const tick = (ms = 0) => act(() => new Promise((ok) => { setTimeout(ok, ms); }));
let root = null;
const draw = async (el) => { const box = dom.doc.createElement('div'); dom.doc.body.appendChild(box); root = createRoot(box); await act(async () => root.render(el)); await tick(); };
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; while (dom.doc.body.firstChild) dom.doc.body.removeChild(dom.doc.body.firstChild); });
/** 단추를 눌러요. 감싼 칸의 누름 보호(onClickCapture)가 받지 않으면 닿지 않아요 */
const press = async (label, nth = 0) => {
  const b = all('button').filter((x) => x.textContent === label)[nth];
  assert.ok(b, `${label} 단추(${names()})`);
  let stopped = false;
  b.closest ||= () => b;
  await act(async () => {
    const e = { target: b, currentTarget: b, preventDefault() {}, stopPropagation() { stopped = true; } };
    props(all('.ak-cards')[0])?.onClickCapture?.(e);
    if (!stopped) props(b).onClick(e);
  });
  await tick();
  return !stopped;
};

test('대신 해 주기 카드: 버리기 · 수정 · 승인 차례로 주 단추가 오른쪽 끝(DM-03)', async () => {
  await draw(h(ui.CardList, { cards: [{ id: 'a', kind: 'C', summary: '배포 준비 채널의 알림을 끌까요?' }], onCard: {}, onFix() {}, onOpenScreen() {} }));
  assert.deepEqual(names(), ['버리기', '수정', '승인']);
  assert.equal(all('button').at(-1).className, 'btn primary');
  assert.match(read('src/ask.css'), /\.ak-card-acts \{[^}]*justify-content: flex-end/);
  assert.match(read('src/ask.css'), /\.ak-acts \{[^}]*justify-content: flex-end/);
});

test('끝난 카드는 결과 한 줄로 접히고, 접히며 올라온 다음 카드는 이어 누른 것에 승인되지 않아요(DM-04)', async () => {
  const done = [];
  const card = (id) => ({ id, kind: 'C', summary: `${id} 바꾸기` });
  await draw(h(ui.CardList, { cards: [card('첫째'), card('둘째')], onCard: { apply: async (c) => { done.push(c.id); } }, onFix() {}, onOpenScreen() {} }));
  await tick(650); // 막 뜬 카드는 잠깐 누름을 받지 않아요
  assert.ok(await press('승인'));
  assert.deepEqual(done, ['첫째']);
  const [over] = all('.ak-card');
  assert.equal(over.className, 'ak-card over');
  assert.match(over.textContent, /^바꿨어요첫째 바꾸기/);
  assert.doesNotMatch(over.textContent, /승인이 필요해요/);
  assert.equal(await press('승인'), false, '접힌 직후의 이어 누름');
  assert.deepEqual(done, ['첫째']);
  await tick(650);
  assert.ok(await press('승인'));
  assert.deepEqual(done, ['첫째', '둘째']);
});

test('바로 바꾸기 카드: 접힌 줄에서 되돌리기, 버린 카드도 한 줄', async () => {
  await draw(h(ui.CardList, { cards: [{ id: 'd', kind: 'D', summary: '테마를 어둡게' }], onCard: { apply: async () => ({}), undo: async () => 'undone' }, onFix() {}, onOpenScreen() {} }));
  await tick(650);
  await press('적용');
  assert.deepEqual(names(), ['되돌리기']);
  await tick(650);
  await press('되돌리기');
  assert.match(all('.ak-card')[0].textContent, /^되돌렸어요/);
  assert.deepEqual(names(), []);
});

test('넘기기 카드: 정해지면 결과가 머리인 한 줄, 펼치면 넘긴 요청(DM-04)', () => {
  const m = (state) => ({ id: 5, roomId: 1, authorIsAi: true, authorId: 3, meta: { botHandoff: { state, title: '배포 체크리스트', summary: '정기 배포 전에 볼 것', result: 9 } } });
  const html = (state) => renderToStaticMarkup(h(ui.HandoffCard, { m: m(state), members: [{ userId: 3, name: '나' }], meId: 3, onJump() {} }));
  const over = html('accepted');
  assert.match(over, /handoff-over/);
  assert.match(over, /<summary>.*?<b role="status">작업 공간으로 넘겼어요\.<\/b><span class="handoff-brief">/);
  assert.match(over, /정기 배포 전에 볼 것/);
  assert.match(html('done'), /<\/details><button type="button" class="link-btn">결과 보기/);
  assert.doesNotMatch(html('declined'), /btn primary/);
  assert.match(html('ask'), /handoff-ask/);
});

test('판정·다시 쓰기 단추 줄: 취소가 왼쪽, 주 단추가 오른쪽 끝(DM-03)', () => {
  assert.match(read('src/components/Message.jsx'), /<div className="decision-actions end">\n\s*<button className="btn text" onClick=\{\(\) => \{ setPicked\(null\)[^\n]*\n\s*<button className="btn primary"/);
  assert.match(read('src/components/Composer.jsx'), /<div className="decision-actions end">\n\s*<button className="btn text sm"[^\n]*\n\s*<button className="btn sm primary" onClick=\{applyRewrite\}/);
  assert.match(read('src/styles.css'), /\.decision-actions\.end \{ justify-content: flex-end; \}/);
});

test('꺼진 [만들기]·[예약]에 까닭 말풍선(DM-05), 새 채널은 이름 칸이 맨 앞(DM-60)', () => {
  const d = read('src/dialogs/RoomDialogs.jsx');
  assert.match(d, /\{blockReason \? <Tip text=\{blockReason\}>\{createBtn\}<\/Tip> : createBtn\(\)\}/);
  assert.match(read('src/dialogs/ScheduleDialog.jsx'), /\{at \? saveBtn\(\) : <Tip text=\{t\('chat\.schedule\.future'\)\}>\{saveBtn\}<\/Tip>\}/);
  assert.ok(d.indexOf('id="room-title"') < d.indexOf("t('room.dlg.withWho')"));
  assert.match(d, /<input id="room-title" className="input" autoFocus/);
  // 첫 칸의 Enter 로 바로 만들어지지 않아요(예전 첫 칸은 사람 찾기라, 사람 이름을 치고 Enter 를 누르던 손)
  assert.match(d, /id="room-title"[^\n]*querySelector\('\.pick input'\)\?\.focus\(\)/);
});

test('모임 만들기의 체크는 줄 오른쪽(DM-61), 비밀번호 창의 취소는 글자 단추(DM-12), 참여는 테두리 알약(DP-11)', () => {
  assert.match(read('src/dialogs/ChatGroupDialog.jsx'), /<span className="chat-pick-title">\{r\.title\}<\/span><input type="checkbox"/);
  assert.match(read('src/dialogs/Settings.jsx'), /foot=\{<><ModalCancel \/>\n\s*<BusyButton type="submit" form="s-pwform"/);
  assert.match(read('src/dialogs/RoomDialogs.jsx'), /className="btn sm accent" aria-label=\{t\('room\.browse\.joinName'/);
});

test('입력칸: 질문은 말풍선 안 물음표(DM-14), 끊겨도 보내기는 화살표(DM-66)', () => {
  const c = read('src/components/Composer.jsx');
  assert.equal(c.match(/<Icon\.AskPerson size=\{16\} \/>/g).length, 3);
  assert.doesNotMatch(c, /<Icon\.Question|offlineQueue \? <Icon|!connected \? <Icon/);
});

test('멘션 목록: 봇은 네모 그림, 이름 앞 @ 없음, 전체는 "모두"(DM-67)', () => {
  const picker = { candidates: [{ all: true, userId: 'all', name: 'ALL', role: '이 채널의 모든 사람' }, { userId: 3, name: '김하늘' }, { userId: 3, name: '김하늘', aiMention: true, ai: 'claude' }], pick: 0, setPick() {}, apply() {}, listId: 'l', optionId: (i) => `o${i}` };
  const html = renderToStaticMarkup(h(ui.MentionList, { picker, dupNames: new Set() }));
  const shown = [...html.matchAll(/class="mention-name">([^<]*)</g)].map((x) => x[1]);
  assert.equal(shown[0], '모두');
  assert.equal(shown[1], '김하늘');
  assert.doesNotMatch(shown[2], /^@/);
  assert.equal(html.match(/class="avatar sm ai"/g).length, 1);
});

test('신고 창: 보내기 왼쪽에 취소, 취소를 받지 않는 폰은 예전 그대로(DM-77)', () => {
  const target = { kind: 'user', targetUserId: 4, name: '가' };
  const mac = renderToStaticMarkup(h(ui.ReportForm, { target, api() {}, onSent() {}, onCancel() {} }));
  assert.match(mac, /<div class="report-acts"><button type="button" class="btn text">취소<\/button><button type="submit"/);
  const phone = renderToStaticMarkup(h(ui.ReportForm, { target, api() {}, onSent() {} }));
  assert.doesNotMatch(phone, /report-acts|취소/);
  assert.match(phone, /<button type="submit" class="btn primary"/);
});

test('접는 줄: 글만 있는 summary 는 브라우저 ▶ 대신 앱 꺾쇠(DM-15)', () => {
  const css = read('src/styles.css');
  const rule = css.match(/\n:is\(([^)]*)\) > summary \{ list-style: none;/)[1].split(', ');
  assert.deepEqual(rule, ['.fold-line', '.quote-current', '.composer-recovered', '.ai-activity', '.ai-err-detail', '.relay-original', '.md-details']);
  // class 없는 <details> 를 새로 쓰면 ▶ 가 되돌아와요
  const files = ['src/components', 'src/dialogs', 'src/lib'].flatMap((d) => fs.readdirSync(path.join(app, d)).filter((f) => f.endsWith('.jsx')).map((f) => `${d}/${f}`));
  const bare = files.filter((f) => /<details>/.test(read(f).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')));
  assert.deepEqual(bare, ['src/dialogs/AskPanel.jsx'], '끝난 카드의 접는 줄은 ask.css 가 꺾쇠를 그림');
});

test('연결된 도구: 파일이 없으면 없음, 깨졌으면 읽지 못함(MR-03)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-polish-home-'));
  const work = path.join(home, 'work');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(work);
  assert.deepEqual(claudeTools(work, home), { plugins: [], mcpServers: [], failed: false });
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { wiki: {} } }));
  fs.writeFileSync(path.join(work, '.mcp.json'), '{ 깨진 파일');
  const part = claudeTools(work, home);
  assert.equal(part.failed, true);
  assert.deepEqual(part.mcpServers.map((m) => m.name), ['wiki'], '읽은 것은 그대로');
});

test('연결된 도구: Codex 가 답하지 못하면 읽지 못함, 깔려 있지 않거나 모르는 조회면 없음(MR-03)', async () => {
  const fail = (e) => async () => { throw e; };
  assert.equal((await codexTools(fail(Object.assign(new Error('x'), { code: 'missing' })))).failed, false);
  assert.equal((await codexTools(fail(new Error('종료됨')))).failed, true);
  assert.equal((await codexTools(async () => ({ request: fail(new Error('Method not found')) }))).failed, false);
  // 문구가 달라도 JSON-RPC 번호(-32601)로 알아봐요. 다른 번호는 실패예요
  assert.equal((await codexTools(async () => ({ request: fail(Object.assign(new Error('no such call'), { rpc: -32601 })) }))).failed, false);
  assert.equal((await codexTools(async () => ({ request: fail(Object.assign(new Error('internal'), { rpc: -32603 })) }))).failed, true);
  assert.match(read('electron/ai/codex.mjs'), /if \(msg\.error\) reject\(Object\.assign\(new Error\([^\n]*, \{ rpc: msg\.error\.code \}\)\);/);
  assert.equal((await codexTools(async () => ({ request: fail(new Error('timeout')) }))).failed, true);
  const ok = await codexTools(async () => ({ request: async (m) => (m === 'mcpServerStatus/list' ? { data: [{ name: 'wiki' }] } : { marketplaces: [] }) }));
  assert.deepEqual([ok.failed, ok.mcpServers.map((m) => m.name)], [false, ['wiki']]);
});

test('작업 공간: 도구를 읽지 못하면 한 줄로 알리고 ↻ 로 다시 읽어요. 정말 없으면 줄이 없어요(MR-03)', async () => {
  let answer = { claude: { plugins: [], mcpServers: [], failed: true } };
  dom.view.room = { aiTools: async () => { if (!answer) throw new Error('끊김'); return answer; } };
  await draw(h(ui.Tools, { roomId: 1, ai: 'claude' }));
  assert.equal(dom.doc.body.textContent.includes(koT('workspace.panel.toolsFailed')), true);
  answer = { claude: { plugins: ['wiki'], mcpServers: [], failed: false } };
  await act(async () => { props(all('.fail-row')[0]).onClick({ preventDefault() {}, stopPropagation() {} }); });
  await tick(50);
  assert.match(dom.doc.body.textContent, /연결된 도구 1개/);
  assert.equal(all('.fail-row').length, 0);
  await act(async () => root.unmount()); root = null;
  answer = { claude: { plugins: [], mcpServers: [], failed: false } };
  await draw(h(ui.Tools, { roomId: 2, ai: 'claude' }));
  assert.equal(dom.doc.body.textContent, '');
});

test('글쇠로 끝낸 카드: 초점이 창 맨 앞으로 떨어지지 않고 접힌 줄로 가요. 다른 곳으로 옮겼으면 그대로', async () => {
  const focus = async (el) => { await act(async () => { el.focus(); props(el.closest('.ak-card')).onFocus({ target: el }); }); };
  let end; let fail = false;
  const apply = () => new Promise((ok, no) => { end = () => (fail ? no(new Error('끊김')) : ok({})); });
  const card = (id) => ({ id, kind: 'C', summary: `${id} 바꾸기` });
  await draw(h(ui.CardList, { cards: [card('첫째'), card('둘째')], onCard: { apply }, onFix() {}, onOpenScreen() {} }));
  const primary = (n = 0) => all('.primary')[n];
  // 실패하면 돌아온 주 단추로
  await tick(650); await focus(primary()); fail = true; await press('승인');
  assert.equal(dom.doc.activeElement === dom.doc.body || !dom.doc.activeElement, true, '기다리는 동안은 단추가 없어요');
  await act(async () => end()); await tick();
  assert.equal(dom.doc.activeElement, primary());
  // 끝나면 접힌 줄로(화면을 끌어내리지 않게)
  fail = false; await tick(650); await press('승인');
  await act(async () => end()); await tick();
  assert.equal(dom.doc.activeElement, all('summary')[0]);
  assert.match(read('src/dialogs/AskPanel.jsx'), /\?\.focus\(\{ preventScroll: true \}\)/);
  // 둘째 카드: 기다리는 동안 입력칸으로 옮겼으면 뺏지 않아요
  await tick(650); await focus(primary()); await press('승인');
  const input = dom.doc.createElement('input'); dom.doc.body.appendChild(input); input.focus();
  await act(async () => end()); await tick();
  assert.equal(all('.ak-card.over').length, 2);
  assert.equal(dom.doc.activeElement, input);
});

test('새 채널 이름 칸: ⌘↵ 는 사람 찾기로 옮기지 않고 만들기에만(이름이 비었으면 그대로)', () => {
  const line = read('src/dialogs/RoomDialogs.jsx').match(/id="room-title"[^\n]*/)[0];
  const body = line.match(/onKeyDown=\{\(e\) => \{ (.*?) \}\} \/>/)[1];
  const moved = (keys) => { let n = 0; new Function('e', body)({ key: 'Enter', nativeEvent: {}, ...keys, currentTarget: { closest: () => ({ querySelector: () => ({ focus() { n += 1; } }) }) } }); return n; };
  assert.deepEqual([moved({}), moved({ metaKey: true }), moved({ ctrlKey: true }), moved({ nativeEvent: { isComposing: true } })], [1, 0, 0, 0]);
  assert.match(read('src/dialogs/RoomDialogs.jsx'), /modEnterHandler\(\(\) => \{ if \(!blockReason && !busy\) submit\(\); \}\)/);
});

test('채널 정보 [진행 단계] 머리 줄: [설정] 자리를 줄이 비워 두고, 좁으면 앞 글이 줄어요', () => {
  const panel = read('src/components/InfoPanel.jsx');
  assert.match(panel, /\{detailsOpen && canSet && <span className="flow-set-room" aria-hidden="true">\{t\('flow\.panel\.settings'\)\}<\/span>\}<span className="fold-chev"/);
  assert.match(panel, /\{canSet && <button type="button" className="link-btn flow-set"/);
  const css = read('src/flow.css');
  assert.match(css, /> \.flow-set-room \{ flex: none; margin-left: auto; padding-right: 8px; visibility: hidden; /);
  assert.match(css, /summary > \.fold-count \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/);
});

test('카드에서 누르고 있는 Enter 는 옮겨 간 초점의 단추를 이어 누르지 않아요', async () => {
  await draw(h(ui.CardList, { cards: [{ id: 'a', kind: 'C', summary: '바꾸기' }], onCard: {}, onFix() {}, onOpenScreen() {} }));
  const stopped = (keys) => { let n = false; props(all('.ak-card')[0]).onKeyDown({ key: 'Enter', repeat: false, preventDefault() { n = true; }, ...keys }); return n; };
  assert.deepEqual([stopped({ repeat: true }), stopped({ repeat: true, key: ' ' }), stopped({}), stopped({ repeat: true, key: 'Tab' })], [true, true, false, false]);
});
