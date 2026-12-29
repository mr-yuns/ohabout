// 에이전트 작업 가져오기의 물음(메인 ai:adoptSession): 물을 것이 있을 때만, 한 번만. 작업 공간을 끝내야 하면 끝낼지 묻고 이어서 가져와요.
// main.mjs 는 Electron 없이 불러올 수 없어, 그 통로의 소스를 그대로 떼어 가짜 조정부로 돌려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';
import { thisRoom, roomKind } from '../core/roomTerms.mjs';
import { askedRepeats, workspaceCloseText } from '../electron/dialogText.mjs';
import { stopsLine } from '../src/lib/roomExit.js';
import { initialDesk, sessionDesk } from '../src/lib/sessionDesk.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const { t } = createI18n('ko');

function bridge({ folder = '', ws = null, cwd = '/w/shop', risk = { level: 'ok' }, servers = {}, stops = 0, unsure = false, cuts = { jobs: 0, repeats: 0 }, repeats = 0, answer = true, online = true, busy = '' } = {}) {
  const calls = [], asked = [];
  const state = { ws, folder };
  const orchestrator = {
    solo: {
      adoptCheck: async () => ({ cwd, sessionId: 's1', name: '결제 정리' }),
      adoptHistory: async () => { calls.push('history'); return []; },
      markServers: (f, names) => { if (names.length) calls.push(`servers ${names}`); },
    },
    claudeLive: { holder: () => undefined },
    sessionBusyReason: () => busy, roomGuard: () => () => true, roomDm: () => null,
    adoptEnds: (id, f) => !!state.ws && (state.ws.mode !== 'direct' || state.ws.folder !== f),
    adoptRefusal: (id, f) => (!state.ws ? '열려 있지 않음' : state.ws.folder !== f ? '다른 폴더' : ''),
    repeatsIn: () => repeats, moveStops: async () => ({ jobs: stops, ...(unsure ? { unsure } : {}) }), moveCuts: async () => cuts,
    askAllRepeats: async (scopes, ask) => (!repeats || await ask(repeats) ? () => {} : null),
    ownModeOf: async () => null,
    askTakeover: async () => ({ ok: true, takeover: null }),
    closeWorkspace: async (id, { confirm, ready }) => {
      if (!(await confirm({ mode: state.ws.mode, dirty: state.ws.dirty || 0, files: ['a.js'], stops: { jobs: 0, repeats } }))) return { closed: false };
      await ready();
      state.ws = null; calls.push('close'); return { closed: true };
    },
    openChannelWorkspace: async (id, { adopt }) => { state.ws = { id: 'new', mode: 'direct', folder: adopt.folder }; state.folder = adopt.folder; calls.push(`open ${adopt.folder}`); return state.ws; },
    adoptSession: (id, { sessionId, folder: f }) => { state.folder = f; calls.push(`adopt ${sessionId}`); },
    continueFirstWork() {}, reportStatus() {}, sync: async () => {},
  };
  const deps = {
    t, thisRoom, roomKind, askedRepeats, workspaceCloseText, stopsLine, orchestrator,
    needUser() {}, roomNo: Number, adoptAi: (x) => x, soloNo: (x) => x,
    localError: (m) => new Error(m), workspaces: { has: () => !!state.ws, get: () => state.ws }, store: { room: () => ({ folder: state.folder }) },
    folderRiskReal: () => risk, folderWarnText: () => '홈 폴더예요.', folderMcpServers: () => servers, folderServersText: (s) => (s.length ? `서버 ${s.length}개를 써요.` : ''),
    roomStates: new Map([[1, { kind: 'channel' }]]), confirmStops: () => async () => { asked.push('되풀이'); return answer; }, wsTakeover: null, isAcpPlatform: () => false, send() {}, roomLocal: () => ({ folder: state.folder }),
    confirmBox: async (box) => { asked.push(box); return { ok: answer }; },
    conn: { api: async () => { if (!online) throw new Error('offline'); return { me: {}, room: {} }; } },
  };
  const src = read('electron/main.mjs');
  const body = src.slice(src.indexOf("handle('ai:adoptSession'")).split('\n});\n')[0] + '\n});';
  let run;
  new Function('handle', ...Object.keys(deps), body)((name, fn) => { run = fn; }, ...Object.values(deps));
  return { calls, asked, state, run: (open = false) => run(1, 'claude', 'k1', open, false) };
}

test('4: 폴더가 없던 채널은 묻지 않고 그 작업의 폴더를 써요', async () => {
  const b = bridge();
  await b.run(true);
  assert.deepEqual(b.asked, []);
  assert.deepEqual(b.calls, ['history', 'open /w/shop', 'adopt s1']);
  assert.equal(b.state.folder, '/w/shop');
});

test('4: 다른 폴더를 쓰던 채널은 지금처럼 한 번 묻고, 말은 작업 폴더', async () => {
  const b = bridge({ folder: '/w/old' });
  await b.run(true);
  assert.equal(b.asked.length, 1);
  assert.match(b.asked[0].message, /작업 폴더를 ‘shop’ 폴더로 바꿀까요\?/);
  const no = bridge({ folder: '/w/old', answer: false });
  await assert.rejects(no.run(true), { code: 'cancelled' });
  assert.deepEqual(no.calls, []);
});

test('4: 폴더가 없던 채널이어도 위험한 폴더·MCP 서버·멈추는 일은 그대로 확인받고, 막힌 폴더는 쓰지 않아요', async () => {
  for (const [opts, says] of [[{ risk: { level: 'warn' } }, /홈 폴더예요/], [{ servers: { db: {} } }, /서버 1개를 써요/], [{ stops: 1 }, /옮길까요\? 백그라운드 작업 1개가 멈춰요\.$/], [{ unsure: true }, /옮길까요\? 백그라운드 작업이나 되풀이가 멈출 수 있어요\.$/], [{ unsure: true, cuts: { jobs: 2, repeats: 0 } }, /백그라운드 작업 2개가 멈춰요\. 더 있을 수 있어요\.$/], [{ cuts: { jobs: 2, repeats: 1 } }, /백그라운드 작업 2개와 되풀이 1개가 멈춰요/]]) {
    const b = bridge(opts);
    await b.run(true);
    assert.equal(b.asked.length, 1);
    assert.match(b.asked[0].message, /‘결제 정리’ 작업을 이 채널의 작업 공간으로 옮길까요\?/);
    assert.match(b.asked[0].message, says);
    assert.doesNotMatch(b.asked[0].message, /바꿀까요/);
  }
  const bad = bridge({ risk: { level: 'block', reason: '쓸 수 없는 폴더' } });
  await assert.rejects(bad.run(true), /쓸 수 없는 폴더/);
  assert.deepEqual([bad.asked, bad.calls], [[], []]);
  const loop = bridge({ repeats: 2 }); // 창이 없어졌어도 되풀이는 물음
  await loop.run(true);
  assert.deepEqual(loop.asked, ['되풀이']);
});

test('열려 있는 작업 공간과 같은 폴더의 작업이면 옮길지 한 창에서 묻고, 멈추는 것도 그 창이 함께 말해요', async () => {
  const ws = () => ({ id: 'a', mode: 'direct', folder: '/w/shop' });
  const b = bridge({ folder: '/w/shop', ws: ws(), repeats: 1, stops: 2, cuts: { jobs: 1, repeats: 0 }, risk: { level: 'warn' }, servers: { db: {} } });
  await b.run();
  assert.equal(b.asked.length, 1, '되풀이를 따로 또 묻지 않음');
  assert.equal(b.asked[0].message, '‘결제 정리’ 작업을 이 채널의 작업 공간으로 옮길까요? 백그라운드 작업 3개와 되풀이 1개가 멈춰요.');
  assert.deepEqual(b.calls, ['history', 'adopt s1']);
  const no = bridge({ folder: '/w/shop', ws: ws(), answer: false });
  await assert.rejects(no.run(), { code: 'cancelled' });
  assert.deepEqual([no.asked[0].message, no.calls], ['‘결제 정리’ 작업을 이 채널의 작업 공간으로 옮길까요?', []]);
});

test('15: 다른 폴더나 브랜치의 작업 공간이면 한 창에서 끝낼지 묻고 이어서 가져와요', async () => {
  const b = bridge({ folder: '/w/old', ws: { id: 'a', mode: 'worktree', folder: '/w/old', dirty: 1 }, servers: { db: {} }, repeats: 1 });
  await b.run();
  assert.equal(b.asked.length, 1, '한 번만 물음');
  const { message, buttons, danger } = b.asked[0];
  assert.match(message, /^지금 작업 공간을 끝내고 ‘결제 정리’ 작업을 가져올까요\?\n지금 작업 공간의 폴더와 메모가 삭제돼요\./);
  assert.equal(message.split('\n').length, 6, '제목 · 삭제되는 것과 남는 것 · 변경 · 되돌릴 수 없음 · 멈추는 것 · 달라지는 것');
  for (const line of [/변경 1개도 삭제돼요: a\.js/, /되풀이 1개가 멈춰요/, /작업 폴더가 ‘shop’ 폴더로 바뀌고, 내용이 답으로 공유될 수 있어요/, /서버 1개를 써요/]) assert.match(message, line);
  assert.deepEqual([buttons, danger], [['끝내고 가져오기', '취소'], true]);
  assert.deepEqual(b.calls, ['history', 'close', 'servers db', 'open /w/shop', 'adopt s1']);
});

test('15: 취소·오프라인·일하는 중이면 작업 공간을 끝내지 않아요', async () => {
  const ws = () => ({ id: 'a', mode: 'direct', folder: '/w/old' });
  const no = bridge({ folder: '/w/old', ws: ws(), servers: { db: {} }, answer: false });
  await assert.rejects(no.run(), { code: 'cancelled' });
  assert.deepEqual([no.calls, no.state.ws.id, no.state.folder], [['history'], 'a', '/w/old']);
  const off = bridge({ folder: '/w/old', ws: ws(), online: false });
  await assert.rejects(off.run(), /offline/);
  assert.deepEqual([off.asked, off.state.ws.id], [[], 'a']);
  const busy = bridge({ folder: '/w/old', ws: ws(), busy: '일하는 중' });
  await assert.rejects(busy.run(), /일하는 중/);
  assert.deepEqual([busy.asked, busy.calls], [[], []]);
});

test('4·15 화면: 메뉴·창 제목·여는 화면의 단추가 같은 말이고, 묻는 일은 메인 한 곳에서 해요', () => {
  const panel = read('src/components/WorkspacePanel.jsx'), parts = read('src/components/WorkspaceParts.jsx');
  assert.match(panel, /<Modal title=\{t\('workspace\.panel\.adopt'\)\}/);
  assert.match(parts, /onClick=\{onChooseSession\}>\{t\('workspace\.panel\.adopt'\)\}/);
  assert.match(panel, /<AdoptRows [^\n]*onPick=\{adopt\}/);
  assert.doesNotMatch(panel, /askContinue/);
  assert.match(panel, /skipFirst=\{directedOpen\} held=\{held\} onChooseSession=\{setAdopting\}/, '채널 자료가 없어도 가져오는 단추가 보임');
});

test('8: 옮긴 작업의 탭만 닫혀 같은 작업 공간이 두 칸에 보이지 않고, 다른 칸은 그대로예요', () => {
  assert.match(read('src/components/WorkspacePanel.jsx'), /onDone=\{\(r, next\) => \{\n\s+setAdopting\(false\);\n\s+agentDesk\?\.closeChat\?\.\(r\.key\);[^\n]*\n\s+onAdopted\?\.\(\);/);
  assert.match(read('src/App.jsx'), /onAdopted=\{\(\) => setSidePeek\(\(p\) => p && \{ \.\.\.p, stay: true \}\)\}/); // 칸이 합쳐져도 작업 공간은 그대로(S2A-83, workArea 의 sidePeekNext)
  let s = initialDesk();
  for (const id of ['claude:a', 'claude:b']) s = sessionDesk(s, { type: 'open', tab: { id, kind: 'chat' } });
  const before = s.tabs.map((x) => x.id);
  assert.deepEqual(before, ['claude:a', 'claude:b']);
  const after = sessionDesk(s, { type: 'close', id: 'claude:a', forget: true });
  assert.deepEqual([after.tabs.map((x) => x.id), after.panes], [['claude:b'], ['claude:b']]);
  assert.equal(sessionDesk(after, { type: 'close', id: 'claude:none', forget: true }), after, '열려 있지 않던 작업이면 아무것도 바뀌지 않음');
});
