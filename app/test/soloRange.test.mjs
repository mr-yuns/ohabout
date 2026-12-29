// 홈 세션의 범위 처리(전체 선택·폴더 전체·탭 전체), 전체 선택 상태, 세션 메뉴 항목, 다른 앱 열림 판정(ohabout 자신의 실행·끝난 실행 제외).
// 세션은 모두 지어낸 것이고 실제 사용자의 세션·설정 폴더는 건드리지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actionRows, cleanScope, filterSessions as mainFilter, scopeRows, SCOPE_EXCEPT_MAX } from '../electron/soloRange.mjs';
import { filterSessions, isPicked, pickAll, pickAllState, pickRange, pickRequest, pickStart, pickToggle, pickedRows, pickBlock, sessionMenuItems } from '../src/lib/soloList.js';
import { claudeOpenElsewhere, spawnedByApp } from '../electron/ai/claude.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { soloKey } from '../electron/soloScope.mjs';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';

const rows = [
  { key: 'a', ai: 'claude', name: '결제 오류', cwd: '/w/shop', at: 5 },
  { key: 'b', ai: 'codex', name: '로그 정리', cwd: '/w/shop', at: 4 },
  { key: 'c', ai: 'claude', name: '결제 화면', cwd: '/w/web', at: 3, archived: true },
  { key: 'd', ai: 'claude', name: '채널 세션', cwd: '/w/web', at: 2, channel: { roomId: 1, title: '주문' } },
  { key: 'e', ai: 'claude', name: '다른 앱', cwd: '', at: 1, elsewhere: true },
];

test('범위: 화면과 메인이 같은 거르기 함수를 쓰고, 탭·검색·보관·폴더·뺄 목록으로 줄을 다시 계산함', () => {
  assert.equal(filterSessions, mainFilter, '화면의 거르기는 메인과 같은 함수');
  assert.deepEqual(scopeRows(rows, { tab: 'claude' }).map((r) => r.key), ['a', 'c', 'd', 'e']);
  assert.deepEqual(scopeRows(rows, { tab: '', query: '결제' }).map((r) => r.key), ['a', 'c']);
  assert.deepEqual(scopeRows(rows, { tab: 'claude', archived: false, folder: '/w/web' }).map((r) => r.key), ['d']);
  assert.deepEqual(scopeRows(rows, { tab: 'claude', folder: '' }).map((r) => r.key), ['e'], '폴더를 모르는 묶음');
  assert.deepEqual(scopeRows(rows, { tab: '', except: ['a', 'b'] }).map((r) => r.key), ['c', 'd', 'e']);
  assert.deepEqual(actionRows(rows, 'archive').map((r) => r.key), ['a', 'b', 'd', 'e']);
  assert.deepEqual(actionRows(rows, 'unarchive').map((r) => r.key), ['c']);
  assert.equal(actionRows(rows, 'delete').length, 5);
  // 메인이 받는 범위 검사
  assert.deepEqual(cleanScope({ tab: 'codex', query: 'x', archived: false, folder: '/w', except: ['k'] }), { tab: 'codex', query: 'x', archived: false, folder: '/w', except: ['k'] });
  assert.deepEqual(cleanScope({ tab: '' }), { tab: '', query: '', archived: null, folder: null, except: [] });
  for (const bad of [null, 'x', { tab: 'gpt' }, { tab: '', folder: 3 }, { tab: '', except: 'a' }, { tab: '', except: [1] }, { tab: '', except: Array(SCOPE_EXCEPT_MAX + 1).fill('k') }]) assert.equal(cleanScope(bad), null, JSON.stringify(bad)?.slice(0, 40));
  assert.equal(cleanScope({ tab: '', query: 'x'.repeat(500) }).query.length, 200);
});

test('전체 선택: 범위 전체에서 뺀 것만 기억하고, Shift 범위는 뺀 목록에서 덜어 냄. 넘길 때는 범위(키 목록 아님)', () => {
  const ok = (k) => k !== 'd';
  let st = pickAll(pickStart(['a']), true);
  assert.deepEqual([st.all, st.keys, st.except], [true, [], []]);
  assert.equal(isPicked(st, 'b'), true);
  st = pickToggle(st, 'b', ok);
  assert.deepEqual(st.except, ['b']);
  assert.equal(isPicked(st, 'b'), false);
  st = pickToggle(st, 'c', ok);
  assert.deepEqual(st.except, ['b', 'c']);
  st = pickRange({ ...st, anchor: 'a' }, 'b', ['a', 'b', 'c'], ok);
  assert.deepEqual(st.except, ['c'], 'Shift 로 고른 사이는 다시 선택');
  const scope = { tab: '', query: '', archived: null };
  const sel = pickedRows(st, rows, scope, (r) => !pickBlock(r));
  assert.deepEqual(sel.map((r) => r.key), ['a', 'b', 'd', 'e'], '채널에 묶인 세션과 다른 앱에서 열린 세션도 고를 수 있음(보관됨)');
  assert.equal(pickAllState(st, sel.length), 'mixed');
  assert.equal(pickAllState(pickAll(st, true), 3), true);
  assert.equal(pickAllState(pickStart(), 0), false);
  // 넘길 것: 전체 선택이면 범위 + 뺄 목록(개수와 상관없이 작음)
  assert.deepEqual(pickRequest(st, scope, sel, 2), { scope: { ...scope, except: ['c'] } });
  // 고른 키 목록이 상한을 넘으면 넘기지 않음
  assert.deepEqual(pickRequest(pickStart(['a', 'b', 'e']), scope, sel, 2), { too: true, keys: [] });
  assert.deepEqual(pickRequest(pickStart(['a']), scope, [rows[0]], 2), { keys: ['a'] });
  // 뺀 목록이 너무 길면 키 목록으로
  const huge = { all: true, keys: [], except: Array.from({ length: SCOPE_EXCEPT_MAX + 1 }, (_, i) => `x${i}`), anchor: '' };
  assert.deepEqual(pickRequest(huge, scope, [rows[0]], 2), { keys: ['a'] });
});

test('세션 메뉴: 항목과 순서, 맞지 않는 항목은 막고 까닭을 한 줄씩', () => {
  const ids = (m) => m.items.map((x) => (x.sep ? '|' : x.id)).join(' ');
  const ok = { ok: true };
  const sent = sessionMenuItems({ key: 'a', ai: 'claude', has: true }, { resume: ok });
  assert.equal(ids(sent), 'pin rename routine fork export desktop open copy | pick archive | delete');
  assert.ok(sent.items.every((x) => x.sep || !x.disabled));
  assert.deepEqual(sent.notes, []);
  // Codex 는 Claude 앱에서 열기가 없음, 보관된 세션은 보관 해제
  assert.equal(ids(sessionMenuItems({ key: 'b', ai: 'codex', has: true, archived: true }, { resume: ok })), 'rename fork export open copy | pick unarchive | delete');
  // 아직 보내지 않은 새 세션: 갈래·열기·보관이 막히고 이름 바꾸기·삭제는 됨
  const fresh = sessionMenuItems({ key: 'n', ai: 'claude', has: false }, { resume: null });
  const dis = (m) => m.items.filter((x) => x.disabled).map((x) => x.id);
  assert.deepEqual(dis(fresh), ['fork', 'export', 'desktop', 'open', 'copy', 'archive']);
  assert.deepEqual(fresh.notes, ['아직 보내지 않은 새 작업이에요.']);
  // 채널 작업 공간이 쓰는 세션: 삭제만 막음
  const ch = sessionMenuItems({ key: 'd', ai: 'claude', has: true, channel: { title: '주문' } }, { resume: ok });
  assert.deepEqual(dis(ch), ['delete']);
  // 다른 앱에서 열림: 삭제만 막고 이름 바꾸기·보관은 됨
  const open = sessionMenuItems({ key: 'e', ai: 'claude', has: true, elsewhere: true }, { resume: ok });
  assert.deepEqual(dis(open), ['delete']);
  assert.deepEqual(open.notes, ['다른 앱에서 열려 있어 삭제할 수 없어요.']);
  // 일하는 중·다른 정리 중·이어 가기 판정 결과
  assert.deepEqual(dis(sessionMenuItems({ key: 'a', ai: 'claude', has: true }, { resume: ok, working: true })), ['fork'], '일하는 중에도 보관·삭제는 할 수 있음(확인 창에서 멈춘다고 알림)');
  assert.deepEqual(dis(sessionMenuItems({ key: 'a', ai: 'claude', has: true }, { resume: ok, job: true })), ['archive', 'delete']);
  const far = sessionMenuItems({ key: 'a', ai: 'claude', has: true }, { resume: { ok: false, reason: '이 세션의 폴더를 찾을 수 없어요(옮겼거나 삭제됐어요).' } });
  assert.deepEqual(dis(far), ['desktop', 'open', 'copy']);
  assert.deepEqual(far.notes, ['이 세션의 폴더를 찾을 수 없어요(옮겼거나 삭제됐어요).']);
  // 판정을 기다리는 동안은 다른 곳에서 열기 항목만 잠시 막고 까닭 줄은 없음
  const wait = sessionMenuItems({ key: 'a', ai: 'claude', has: true }, { resume: null });
  assert.deepEqual([dis(wait), wait.notes], [['desktop', 'open', 'copy'], []]);
  // 선택 모드에서는 "선택"이 없음
  assert.ok(!ids(sessionMenuItems({ key: 'a', ai: 'claude', has: true }, { resume: ok, picking: true })).includes('pick'));
  // 화면 글 규칙: 단추·레이블에 부호 없음, 안내 줄은 완결 문장
  // 문구 길이 기준: 까닭 줄은 한 문장
  for (const m of [fresh, ch, open, far]) for (const t of m.notes) assert.ok(t.split(/(?<=[.?!])\s/).length === 1, t);
  for (const m of [fresh, ch, open, far]) {
    for (const x of m.items) if (!x.sep) assert.ok(!/[.?!…]$/.test(x.label), x.label);
    for (const t of m.notes) assert.match(t, /[.?!]$/);
  }
});

test('다른 앱 열림 판정: ohabout 이 띄운 프로세스(적어 둔 것·부모를 따라가면 ohabout 인 것)와 끝난 프로세스의 파일은 세지 않음', () => {
  const dir = mkdtempSync(join(tmpdir(), 'claude-sessions-'));
  const S = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
  for (const [pid, n] of [[101, 1], [102, 2], [103, 3], [104, 4]]) writeFileSync(join(dir, `${pid}.json`), JSON.stringify({ pid, sessionId: S(n), startedAt: pid }));
  const self = 50;
  // 101: ohabout 이 띄워 적어 둔 것 · 102: 감싼 실행 파일 아래(103 → 50) · 103: 다른 앱(Claude 앱 → 1) · 104: 끝난 프로세스
  const parents = { 101: self, 102: 120, 120: self, 103: 130, 130: 1 };
  const mine = (pid, stamp) => spawnedByApp(pid, stamp, { self, parentOf: (p) => parents[p] || 0, memo: null });
  const got = claudeOpenElsewhere({ dir, skip: (pid) => pid === 101, alive: (pid) => pid !== 104, mine });
  assert.deepEqual(got, [S(3)]);
  // 부모 찾기는 기억해 두어 같은 프로세스는 다시 묻지 않음(일괄 정리에서 세션마다 다시 읽어도 가벼움)
  let asked = 0;
  const memo = new Map();
  for (let i = 0; i < 5; i += 1) spawnedByApp(103, 'x', { self, parentOf: (p) => { asked += 1; return parents[p] || 0; }, memo });
  assert.equal(asked, 2);
  assert.equal(spawnedByApp(102, 'y', { self, parentOf: (p) => parents[p] || 0, memo }), true);
  // 실제 프로세스: 이 시험 프로세스의 자식이 아닌 자기 자신의 부모 쪽은 ohabout 이 아님
  assert.equal(spawnedByApp(process.pid, 'self', { memo: null }), false);
  // main.mjs 는 적어 둔 프로세스(isTracked)를 넘김
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /claudeElsewhere: \(\) => claudeOpenElsewhere\(\{ skip: isTracked \}\)/);
});

test('정보 파일 쓰기 모으기: hold 동안은 쓰지 않고 flush·release 에서 한 번에', () => {
  const dir = mkdtempSync(join(tmpdir(), 'solo-hold-'));
  const store = new SoloStore(dir);
  store.setScope('http://t', 1);
  let writes = 0;
  const real = store.write.bind(store);
  store.write = () => { writes += 1; real(); };
  store.hold();
  for (let i = 0; i < 250; i += 1) store.setArchived('claude', `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, true);
  assert.equal(writes, 0);
  store.flush();
  assert.equal(writes, 1);
  store.release();
  assert.equal(writes, 1, '바뀐 것이 없으면 다시 쓰지 않음');
  store.setArchived('claude', '99999999-0000-4000-8000-000000000000', true);
  assert.equal(writes, 2, 'hold 밖에서는 바로 씀');
  const again = new SoloStore(dir);
  again.setScope('http://t', 1);
  assert.equal(again.archivedIds('claude').size, 251);
});

// 조정부·홈 세션을 가짜 자료로 띄웁니다(sessionManage.test.mjs 와 같은 방식). n 개의 Claude 세션(대부분 1개짜리 폴더)과 Codex 세션 몇 개.
async function startMany(n, { confirm = async () => ({ ok: true }), elsewhere = [] } = {}) {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-range-')));
  const work = join(home, 'work');
  mkdirSync(work, { recursive: true });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문' });
  const disk = fakeDisk({ room: {} });
  disk.store.rooms = () => [];
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const C = (i) => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;
  const gone = new Set();
  const asked = [];
  const calls = { delete: 0, archive: 0 };
  const claude = Array.from({ length: n }, (_, i) => ({ sessionId: C(i), summary: i % 2 ? `평가 ${i}` : `작업 ${i}`, cwd: i < 10 ? work : `/tmp/eval-${i}`, lastModified: n - i }));
  const codex = [{ id: 'x1', name: 'x1', cwd: work, updatedAt: 1 }, { id: 'x2', name: 'x2', cwd: work, updatedAt: 1 }];
  const api = {
    listClaude: async ({ limit } = {}) => { const l = claude.filter((s) => !gone.has(s.sessionId)); return limit ? l.slice(0, limit) : l; },
    claudeInfo: async () => null, claudeMessages: async () => [],
    listCodex: async () => codex.filter((t) => !gone.has(t.id)), listCodexArchived: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }),
    claudeElsewhere: async () => elsewhere,
    codexArchive: async () => { calls.archive += 1; }, codexUnarchive: async () => {}, codexDelete: async (id) => { calls.delete += 1; gone.add(id); },
    claudeDelete: async (id) => { calls.delete += 1; gone.add(id); },
  };
  const orch = new Orchestrator({
    connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: { codexOwn: async () => '', store: disk.store, logs: disk.logs, runners: { claude: async () => ({ text: '' }), codex: async () => ({ text: '' }) }, sessionApi: {}, solo: { store, api, home, confirm: async (q) => { asked.push(q.message); return confirm(q); }, roomTitle: () => '주문' } },
  });
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, solo: orch.solo, store, asked, calls, C, work };
}

test('범위 삭제: 가짜 세션 5,000개를 개수 제한 없이 끝까지, 확인 글은 메인이 센 개수(플랫폼별·건너뛸 수), 진행·결과 집계', async () => {
  const t = await startMany(5000, { elsewhere: [] });
  await t.solo.list();
  t.solo.source.api.claudeElsewhere = async () => [t.C(7)];
  const progress = [];
  const started = Date.now();
  const r = await t.solo.manageScope('delete', { tab: 'claude', query: '', archived: null, folder: null, except: [soloKey('claude', t.C(3))] }, { onProgress: (p) => progress.push(p.done) });
  const ms = Date.now() - started;
  // 확인 창의 수는 실제로 지울 수(다른 앱에서 열린 하나는 미리 빼고 결과에서 말함, MA5a-19)
  assert.deepEqual(t.asked, ['작업 4,998개를 삭제할까요? 되돌릴 수 없어요.']);
  assert.deepEqual([r.total, r.done, r.ok, r.skipped.elsewhere, r.failed, r.stopped], [4998, 4998, 4998, 1, 0, false]);
  assert.equal(t.calls.delete, 4998);
  assert.equal(progress.length, 4999, '시작(0)과 하나마다');
  assert.equal(progress[0], 0, '확인 창에 답한 뒤에 0부터');
  assert.equal(progress.at(-1), 4998);
  const left = (await t.solo.list({ force: true })).rows;
  assert.deepEqual(left.filter((x) => x.ai === 'claude').map((x) => x.id).sort(), [t.C(3), t.C(7)].sort(), '뺀 세션과 다른 앱에서 열린 세션만 남음');
  assert.equal(left.filter((x) => x.ai === 'codex').length, 2, 'Claude 탭 범위라 Codex 는 그대로');
  assert.ok(ms < 30000, `5,000개 처리 ${ms}ms`);
});

test('범위 보관: 검색·폴더 범위, 중지하면 거기까지, 거절하면 아무것도 지우지 않음', async () => {
  const t = await startMany(3000);
  await t.solo.list();
  // 폴더 묶음 하나(작업 폴더의 Claude 10개)
  const g = await t.solo.manageScope('archive', cleanScope({ tab: 'claude', query: '', archived: false, folder: t.work }));
  assert.deepEqual([g.total, g.ok], [10, 10]);
  // 검색 범위 + 중지
  const ac = new AbortController();
  const half = await t.solo.manageScope('archive', cleanScope({ tab: '', query: '평가', archived: false }), { signal: ac.signal, onProgress: (p) => { if (p.done === 700) ac.abort(); } });
  assert.deepEqual([half.total, half.done, half.ok, half.stopped], [1495, 700, 700, true], '평가 세션 1,500개 가운데 작업 폴더의 5개는 이미 보관됨');
  // 삭제 확인을 거절하면 그대로
  t.solo.confirm = async () => ({ ok: false });
  const shown = [];
  const no = await t.solo.manageScope('delete', cleanScope({ tab: '' }), { onProgress: (p) => shown.push(p) });
  assert.equal(no.cancelled, true);
  assert.deepEqual(shown, [], '확인 창에 답하기 전에는 진행 줄이 뜨지 않음(MA5a-19)');
  assert.equal(t.calls.delete, 0);
  // 범위가 비면 알림
  await assert.rejects(t.solo.manageScope('unarchive', cleanScope({ tab: 'codex' })), /정리할 작업이 없어요/);
});

test('메인 통로: 범위는 cleanScope 로 다시 확인하고 뺄 키는 soloNo 로, 키 목록 통로만 2,000개 상한, 한 번에 하나의 정리', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const h = main.slice(main.indexOf("handle('solo:manageScope'")).split('\nhandle(')[0];
  assert.match(h, /needUser\(\)/);
  assert.match(h, /cleanScope\(rawScope\)/);
  assert.match(h, /scope\.except\.map\(\(k\) => soloNo\(k\)\)/);
  assert.match(h, /runManage\(/);
  assert.ok(!/SOLO_MANAGE_MAX/.test(h));
  const k = main.slice(main.indexOf("handle('solo:manage'")).split('\nhandle(')[0];
  assert.match(k, /rawKeys\.length > SOLO_MANAGE_MAX/);
  // 화면은 전체 선택·폴더 묶음 전체를 범위로 보냄
  const home = readFileSync(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.match(home, /window\.room\.soloManageScope\(action, req\.scope, req\.told\)/);
  assert.match(home, /scope: \{ tab, agent, query: '', archived, folder: it\.cwd, skipPinned: !archived \}/);
});

test('폴더 묶음 일괄 처리는 실행 직전 고정된 세션도 제외하고 전체 선택은 원래 범위를 유지합니다', () => {
  const rows = [{ key: 'a', ai: 'claude', cwd: '/x', pinned: true }, { key: 'b', ai: 'claude', cwd: '/x' }];
  const scope = cleanScope({ tab: '', folder: '/x', archived: false, skipPinned: true });
  assert.deepEqual(scopeRows(rows, scope).map(r => r.key), ['b']);
  assert.deepEqual(scopeRows(rows, { folder: '/x' }).map(r => r.key), ['a', 'b']);
});

test('대화 내보내기는 세션 기록만 읽어 보관된 대화와 로컬 질문, 채널 작업 공간의 작업도 저장한다', () => {
  const action = (target) => sessionMenuItems(target).items.find(item => item.id === 'export');
  assert.equal(action({ has: true, archived: true }).disabled, false);
  assert.equal(action({ has: false, hasLocalTranscript: true }).disabled, false);
  assert.equal(action({ has: false }).disabled, true);
  assert.equal(action({ has: true, channel: { title: '출시' } }).disabled, false);
  assert.equal(action({ has: true, locked: '확인할 수 없는 폴더예요.' }).disabled, false);
  assert.equal(action({ has: true, home: true }).disabled, false);
  assert.equal(action({ has: true, home: true, homeOk: true }).disabled, false);
});
