// 실시간 읽음: 에이전트 작업이 화면에 보이면(나뉜 칸·채팅 옆 칸 포함) 바로 읽음, 홈·서비스 봇 화면이 책상을 덮으면 보는 것이 아님.
// 폰에서 그 작업을 보면 Mac 의 기록도 읽음(remote solo.read), 폰 채널은 앱이 앞에 있을 때만 읽음.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { coversDesks, desksCovered } from '../src/lib/workspace.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const workDir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-read-visible-'));
after(() => rmSync(workDir, { recursive: true, force: true }));
async function loadComponent(name) {
  const outfile = join(workDir, `${name}.mjs`);
  await build({ entryPoints: [fileURLToPath(new URL(`../src/components/${name}.jsx`, import.meta.url))], outfile, bundle: true, format: 'esm', platform: 'node',
    external: ['react', 'react-dom'], logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' } });
  return (await import(pathToFileURL(outfile).href)).default;
}

test('에이전트 작업: 화면에 보이는 칸이면 포커스가 없어도 읽음, 덮인 책상·좁은 창의 목록이 가리면 아님', () => {
  assert.equal(coversDesks('home'), true);
  assert.equal(coversDesks('svcbot'), true);
  assert.equal(coversDesks('agent'), false);
  const desk = read('../src/components/SessionDesk.jsx');
  assert.match(desk, /renderChat\(tab, focused, paneInfo\?\.width \|\| 0, shown\)/, '칸이 보이는지(shown)를 넘김');
  const home = read('../src/components/Home.jsx');
  assert.match(home, /visible=\{shown && !deskCovered\}/);
  assert.match(home, /\{row\?\.unreadReply && visible && !obscured && <ReadReply /);
  const app = read('../src/App.jsx');
  assert.match(app, /onToast=\{notify\} deskCovered=\{desksCovered\(\{ popout: !!config\.windowRoomId, list \}\)\} \/><\/PersonalReplyShare\.Provider>/);
  // 별도 창(popout)은 list 가 늘 'home' 이라도 가리는 화면이 없어 작업을 보면 읽음(검토 1)
  assert.equal(desksCovered({ popout: true, list: 'home' }), false);
  assert.equal(desksCovered({ popout: false, list: 'home' }), true);
  assert.equal(desksCovered({ popout: false, list: 'svcbot' }), true);
  assert.equal(desksCovered({ popout: false, list: 'agent' }), false);
  const rr = read('../src/components/ReadReply.jsx');
  assert.doesNotMatch(rr, /IntersectionObserver/, '답 본문까지 스크롤하지 않아도 읽음');
  assert.match(rr, /document\.hasFocus\(\)/, '창이 앞에 있을 때만');
  assert.match(rr, /useDialogOpen/, '대화 상자가 덮으면 기다림');
});

test('ReadReply: 그려지면(작업이 보임) 250ms 뒤 읽음 처리, 창이 뒤에 있으면 앞에 올 때까지 기다림', async (t) => {
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const ReadReply = await loadComponent('ReadReply');
  // 이 컴포넌트는 DOM 을 그리지 않아요. 실제 React 가 효과를 돌릴 빈 컨테이너와 창·문서의 대역만 둬요.
  const on = {};
  let focused = false;
  const doc = { nodeType: 9, hidden: false, hasFocus: () => focused, activeElement: null, addEventListener: (n, f) => { on[`doc:${n}`] = f; }, removeEventListener() {} };
  const calls = [];
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener: (n, f) => { on[n] = f; }, removeEventListener() {},
    room: { soloReadReply: async (k, id) => { calls.push([k, id]); return true; } } };
  doc.defaultView = view;
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  const before = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const [k, v] of Object.entries({ window: before.window, document: before.document, IS_REACT_ACT_ENVIRONMENT: before.act })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await act(async () => root.render(React.createElement(ReadReply, { view: { current: null }, scope: 'claude:k1', unread: 'r1', entries: [], jump: null, loaded: false })));
  await wait(300);
  assert.deepEqual(calls, [], '창이 뒤에 있으면 읽음 처리하지 않음');
  focused = true;
  on.focus();
  await wait(300);
  assert.deepEqual(calls, [['claude:k1', 'r1']], '답 본문을 찾거나 스크롤하지 않아도 작업이 보이면 읽음');
  // 다음 새 답변으로 왔으면 기록을 받을 때까지 기다림
  await act(async () => root.render(React.createElement(ReadReply, { view: { current: null }, scope: 'claude:k2', unread: 'r2', entries: [], jump: { key: 'claude:k2', id: 'r2' }, loaded: false })));
  await wait(300);
  assert.equal(calls.length, 1);
  await act(async () => root.render(React.createElement(ReadReply, { view: { current: null }, scope: 'claude:k2', unread: 'r2', entries: [], jump: { key: 'claude:k2', id: 'r2' }, loaded: true })));
  await wait(300);
  assert.deepEqual(calls.at(-1), ['claude:k2', 'r2']);
  // Mac 이 자리 비움(잠금·잠자기·입력 없음)이면 보이는 작업도 읽음으로 치지 않고, 돌아오면 바로 다시 봐요(검토 8)
  let tell = null;
  view.room.presenceAway = async () => true;
  view.room.onPresenceAway = (fn) => { tell = fn; return () => {}; };
  await act(async () => root.render(React.createElement(ReadReply, { key: 'k3', view: { current: null }, scope: 'claude:k3', unread: 'r3', entries: [], jump: null, loaded: true })));
  await wait(300);
  assert.notDeepEqual(calls.at(-1), ['claude:k3', 'r3'], '자리 비움 동안은 읽지 않음');
  await act(async () => tell({ away: false }));
  await wait(300);
  assert.deepEqual(calls.at(-1), ['claude:k3', 'r3'], '돌아오면 읽음');
  // 자리 비움 여부를 아직 모르는 동안(presenceAway 가 답하기 전)에는 읽음으로 치지 않고, 자리에 있다는 답이 오면 읽음(검토 5)
  let answer = null;
  view.room.presenceAway = () => new Promise((r) => { answer = r; });
  view.room.onPresenceAway = () => () => {};
  await act(async () => root.render(React.createElement(ReadReply, { key: 'k4', view: { current: null }, scope: 'claude:k4', unread: 'r4', entries: [], jump: null, loaded: true })));
  await wait(300);
  assert.notDeepEqual(calls.at(-1), ['claude:k4', 'r4'], '아직 모르면 읽지 않음');
  await act(async () => answer(false));
  await wait(300);
  assert.deepEqual(calls.at(-1), ['claude:k4', 'r4'], '자리에 있다는 답이 오면 읽음');
  // 알 방법이 없거나 답이 실패하면 자리에 있는 것으로 봄
  view.room.presenceAway = () => Promise.reject(new Error('x'));
  await act(async () => root.render(React.createElement(ReadReply, { key: 'k5', view: { current: null }, scope: 'claude:k5', unread: 'r5', entries: [], jump: null, loaded: true })));
  await wait(300);
  assert.deepEqual(calls.at(-1), ['claude:k5', 'r5'], '답이 실패하면 자리에 있는 것으로 봄');
});

test('폰: 작업을 보면 Mac 의 새 답변을 읽음으로, 채널은 앱이 앞에 있을 때만 읽음', () => {
  const ai = read('../../mobile/src/ui/HomeAi.jsx');
  assert.match(ai, /useReadWhileShown\(room, remote, sKey, active\);/);
  assert.match(ai, /if \(!room\.backgrounded\) remote\.solo\.read\(key\)/);
  const rs = read('../../mobile/src/ui/RoomScreen.jsx');
  assert.match(rs, /if \(!visible\.current \|\| room\.backgrounded \|\| !last \|\| last <= lastRead\.current\) return;/);
  assert.match(rs, /room\.on\?\.\('foreground', again\);/);
  const main = read('../electron/main.mjs');
  assert.match(main, /soloRead: \(key\) => \{/);
});
