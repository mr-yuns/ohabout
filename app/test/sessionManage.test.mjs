// 홈 세션의 보관·삭제와 홈 폴더 세션 확인 후 허용(메인 프로세스 쪽). 세션·대화 자료는 모두 지어낸 것이고, 실제 사용자의 세션은 건드리지 않습니다.
// - Claude 삭제: 임시 CLAUDE_CONFIG_DIR 에 지어낸 세션 파일로, 지울 자리 계산과 경계 검사(.., 절대 경로, 링크, 다른 폴더의 같은 번호)를 봅니다.
// - Codex 보관·삭제: 가짜 app-server(test/support/fake-codex.cjs)로 실제 요청 이름과 인자를 봅니다(이 Mac 의 codex 는 띄우지 않음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { deleteSession } from '@anthropic-ai/claude-agent-sdk';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeSessionFile, projectDirName, removeSessionFile, removeSessionLeftovers, sideIndex } from '../electron/sessionFiles.mjs';
import * as claudeMod from '../electron/ai/claude.mjs';
import { codexThreadOptions } from '../electron/ai/codex.mjs';
import { folderRisk } from '../electron/ipcGuard.mjs';
import { caseKey } from '../electron/pathCase.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { sessionRows } from '../electron/soloSessions.mjs';
import { homeAsk, SOLO_MANAGE_MAX, deleteAsk } from '../electron/soloRunner.mjs';
import { soloKey } from '../electron/soloScope.mjs';
import { FakeServer, fakeDisk, sleep } from './support/flowHarness.mjs';
import { until } from './support/until.mjs';

const ID = '11111111-2222-4333-8444-555555555555';
const ID2 = '66666666-2222-4333-8444-555555555555';

// 임시 설정 폴더에 세션 파일을 지어 둡니다. → { config, work, file }
function claudeHome() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-claude-')));
  const config = join(base, 'config');
  const work = join(base, 'work', 'shop');
  mkdirSync(work, { recursive: true });
  const put = (cwd, id, body = '{"type":"user"}\n') => {
    const dir = join(config, 'projects', projectDirName(cwd));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id}.jsonl`), body);
    return join(dir, `${id}.jsonl`);
  };
  return { base, config, work, put };
}

test('Claude 삭제 자리: 세션 번호와 그 세션의 폴더로만 계산하고, 자리 밖·링크·다른 폴더의 같은 번호는 건드리지 않음', async () => {
  const h = claudeHome();
  try {
    const file = h.put(h.work, ID);
    const other = join(h.base, 'work', 'other');
    mkdirSync(other, { recursive: true });
    const otherFile = h.put(other, ID2);
    const spot = claudeSessionFile({ configDir: h.config, cwd: h.work, id: ID });
    assert.equal(spot.file, file);
    assert.equal(spot.sub, '');
    // 대문자 번호도 같은 세션(소문자로 맞춤)
    assert.equal(claudeSessionFile({ configDir: h.config, cwd: h.work, id: ID.toUpperCase() }).file, file);
    // 번호 모양: 경로 조각·절대 경로·옵션 모양은 받지 않음
    for (const bad of ['../x', '/etc/passwd', `${ID}/../${ID2}`, `../${ID}`, '-rf', '', `${ID}.jsonl`]) assert.throws(() => claudeSessionFile({ configDir: h.config, cwd: h.work, id: bad }), /작업 번호가 맞지 않아요/, bad);
    // 폴더: 상대 경로·.. 이 든 경로는 받지 않음
    for (const bad of ['work/shop', `${h.work}/../shop`, '', 'x']) assert.throws(() => claudeSessionFile({ configDir: h.config, cwd: bad, id: ID }), /폴더를 알 수 없어/, bad);
    // 다른 폴더의 같은 번호: 그 세션의 폴더 자리에 없으면 찾지 못함(다른 폴더의 파일은 그대로)
    assert.throws(() => claudeSessionFile({ configDir: h.config, cwd: h.work, id: ID2 }), (e) => e.code === 'not_found');
    assert.ok(existsSync(otherFile));
    // 세션 파일이 링크(밖의 파일을 가리킴)면 지우지 않음
    const outside = join(h.base, 'secret.txt');
    writeFileSync(outside, '지켜야 할 파일');
    const linked = join(h.config, 'projects', projectDirName(h.work), `${ID2}.jsonl`);
    symlinkSync(outside, linked);
    assert.throws(() => claudeSessionFile({ configDir: h.config, cwd: h.work, id: ID2 }), /보통 파일이 아니라서/);
    assert.equal(readFileSync(outside, 'utf8'), '지켜야 할 파일');
    // 폴더 자리가 링크면 지우지 않음
    const elsewhere = join(h.base, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, `${ID}.jsonl`), 'x');
    const linkedCwd = join(h.base, 'work', 'linked');
    symlinkSync(elsewhere, join(h.config, 'projects', projectDirName(linkedCwd)));
    assert.throws(() => claudeSessionFile({ configDir: h.config, cwd: linkedCwd, id: ID }), /바로 가기/);
    assert.ok(existsSync(join(elsewhere, `${ID}.jsonl`)));
    // 보조 기록 폴더가 링크면 지우지 않음
    symlinkSync(elsewhere, join(h.config, 'projects', projectDirName(h.work), ID));
    assert.throws(() => claudeSessionFile({ configDir: h.config, cwd: h.work, id: ID }), /보조 기록/);
    rmSync(join(h.config, 'projects', projectDirName(h.work), ID));
    // 보조 기록 폴더(보통 폴더)는 함께 지우고, 그 안의 링크는 따라가지 않음
    const sub = join(h.config, 'projects', projectDirName(h.work), ID);
    mkdirSync(sub);
    symlinkSync(elsewhere, join(sub, 'link'));
    await removeSessionFile(claudeSessionFile({ configDir: h.config, cwd: h.work, id: ID }));
    assert.equal(existsSync(file), false);
    assert.equal(existsSync(sub), false);
    assert.ok(existsSync(join(elsewhere, `${ID}.jsonl`)), '링크가 가리키던 파일은 그대로');
    // 긴 폴더 경로(200자 넘음): 앞 200자와 해시가 붙은 폴더 이름에서 찾음
    const long = join(h.base, 'w', 'a'.repeat(230));
    const longDir = join(h.config, 'projects', `${projectDirName(long).slice(0, 200)}-abc123`);
    mkdirSync(longDir, { recursive: true });
    writeFileSync(join(longDir, `${ID}.jsonl`), 'x');
    assert.equal(claudeSessionFile({ configDir: h.config, cwd: long, id: ID }).file, join(longDir, `${ID}.jsonl`));
  } finally {
    rmSync(h.base, { recursive: true, force: true });
  }
});

test('Claude 삭제: SDK 를 부르지 않고 직접 지우며, 같은 자료에서 SDK deleteSession 이 지우는 것과 같음(다른 폴더의 같은 번호는 남음)', async () => {
  // 같은 모양의 자료 둘: 하나는 SDK deleteSession, 하나는 ohabout 의 직접 삭제로 지운 뒤 projects 아래에 남은 것을 견줍니다.
  const make = () => {
    const h = claudeHome();
    spawnSync('git', ['init', '-q', h.work]); // SDK 는 세션 폴더에서 git worktree list 를 부릅니다
    h.put(h.work, ID, `{"type":"user","message":{"role":"user","content":"지어낸 요청"},"uuid":"aaaaaaaa-0000-4000-8000-000000000001","timestamp":"2026-11-01T00:00:00Z","sessionId":"${ID}","cwd":${JSON.stringify(h.work)},"entrypoint":"cli"}\n`);
    const pd = join(h.config, 'projects', projectDirName(h.work));
    mkdirSync(join(pd, ID, 'subagents'), { recursive: true });
    writeFileSync(join(pd, ID, 'subagents', 'agent-a.jsonl'), '{}\n');
    h.put(h.work, ID2);
    const other = join(h.base, 'work', 'other');
    mkdirSync(other, { recursive: true });
    h.put(other, ID);
    return h;
  };
  const left = (h) => {
    const root = join(h.config, 'projects');
    const out = [];
    const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); out.push(p.slice(root.length).replace(projectDirName(h.base), 'BASE')); if (e.isDirectory()) walk(p); } };
    walk(root);
    return out.sort();
  };
  const a = make();
  const b = make();
  const before = process.env.CLAUDE_CONFIG_DIR;
  try {
    process.env.CLAUDE_CONFIG_DIR = a.config;
    await deleteSession(ID, { dir: a.work });
    process.env.CLAUDE_CONFIG_DIR = b.config;
    await claudeMod.deleteClaudeSession(ID, b.work, { configDir: b.config });
    assert.deepEqual(left(b), left(a), 'SDK 와 같은 것을 지움');
    assert.ok(left(b).some((p) => p.endsWith(`${ID2}.jsonl`)) && left(b).some((p) => p.includes('-work-other/') && p.endsWith(`${ID}.jsonl`)), '다른 세션·다른 폴더의 같은 번호는 그대로');
    assert.equal(existsSync(join(b.config, 'projects', projectDirName(b.work), ID)), false);
    // 직접 삭제는 SDK 를 부르지 않음(git 하위 프로세스를 세션마다 띄우지 않음)
    const src = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
    assert.ok(!/\bdeleteSession\b[^:]*from '@anthropic-ai\/claude-agent-sdk'/.test(src.split('\n').filter((l) => l.startsWith('import')).join('\n')));
    await assert.rejects(claudeMod.deleteClaudeSession('../../etc', b.work, { configDir: b.config }), /작업 번호가 맞지 않아요/);
    await assert.rejects(claudeMod.deleteClaudeSession(ID, b.work, { configDir: b.config }), (e) => e.code === 'not_found');
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before;
    rmSync(a.base, { recursive: true, force: true });
    rmSync(b.base, { recursive: true, force: true });
  }
});

test('Claude 일괄 삭제: 곁자리 폴더는 한 번만 읽어 두고(sideIndex) 지울 때 이름 규칙·링크를 다시 봄', async () => {
  const h = claudeHome();
  try {
    const ids = [ID, ID2];
    for (const id of ids) h.put(h.work, id);
    for (const d of ['todos', 'debug']) mkdirSync(join(h.config, d), { recursive: true });
    writeFileSync(join(h.config, 'todos', `${ID}-agent-${ID}.json`), '[]');
    writeFileSync(join(h.config, 'todos', `${ID2}.json`), '[]');
    writeFileSync(join(h.config, 'todos', `${ID}-other.json`), '[]'); // 이름 규칙에 맞지 않음
    writeFileSync(join(h.config, 'debug', `${ID2}.txt`), 'x');
    const keep = join(h.base, 'keep.json');
    writeFileSync(keep, '지킬 것');
    symlinkSync(keep, join(h.config, 'todos', `${ID2}-agent-${ID2}.json`));
    const idx = sideIndex(h.config);
    assert.deepEqual(idx.todos.get(ID).sort(), [`${ID}-agent-${ID}.json`, `${ID}-other.json`]);
    const batch = {};
    for (const id of ids) await claudeMod.deleteClaudeSession(id, h.work, { configDir: h.config, batch });
    assert.ok(batch.leftovers?.todos instanceof Map);
    assert.deepEqual(readdirSync(join(h.config, 'todos')).sort(), [`${ID}-other.json`, `${ID2}-agent-${ID2}.json`].sort());
    assert.deepEqual(readdirSync(join(h.config, 'debug')), []);
    assert.equal(readFileSync(keep, 'utf8'), '지킬 것', '링크는 따라가지 않음');
  } finally {
    rmSync(h.base, { recursive: true, force: true });
  }
});

test('Codex 보관·보관 해제·삭제: app-server 의 thread/archive·thread/unarchive·thread/delete 와 thread/list archived 로', () => {
  const home = mkdtempSync(join(tmpdir(), 'codex-manage-'));
  try {
    const bin = join(home, 'bin');
    const work = join(home, 'work');
    mkdirSync(bin, { recursive: true });
    mkdirSync(work);
    const fake = join(bin, 'codex');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    const app = fileURLToPath(new URL('../electron/', import.meta.url));
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const c = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      c.setCodexTimeouts({ initMs: 3000, requestMs: 3000, infoMs: 2000, stuckMs: 1000 });
      const out = {};
      const a = await c.runCodex({ mode: 'chat', cwd: ${JSON.stringify(work)}, prompt: 'x', system: '', askApproval: async () => 'deny' });
      const b = await c.runCodex({ mode: 'chat', cwd: ${JSON.stringify(work)}, prompt: 'x', system: '', askApproval: async () => 'deny' });
      const ids = async (archived) => (await c.listCodexThreads({ archived })).map((t) => t.id).sort();
      out.start = [await ids(false), await ids(true)];
      await c.archiveCodexThread(a.threadId);
      out.archived = [await ids(false), await ids(true)];
      await c.unarchiveCodexThread(a.threadId);
      out.back = [await ids(false), await ids(true)];
      await c.deleteCodexThread(b.threadId);
      out.deleted = [await ids(false), await ids(true)];
      out.missing = await c.deleteCodexThread(b.threadId).then(() => '', (e) => e.message);
      out.ids = [a.threadId, b.threadId];
      c.stopCodex();
      console.log(JSON.stringify(out));
      process.exit(0);`;
    const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: home, FAKE_CWD: work }, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout.trim().split('\n').at(-1));
    const [a, b] = out.ids;
    assert.deepEqual(out.start, [[a, b].sort(), []]);
    assert.deepEqual(out.archived, [[b], [a]]);
    assert.deepEqual(out.back, [[a, b].sort(), []]);
    assert.deepEqual(out.deleted, [[a], []]);
    assert.match(out.missing, /no rollout found/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('홈 폴더 세션: ohabout 은 AI 의 파일 접근 막기나 승인 방식 덮어쓰기를 덧붙이지 않음(각 플랫폼의 설정을 그대로 따름)', () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-homeplain-')));
  try {
    // Claude: 홈 폴더를 작업 폴더로 둔 내 대화에도 거절 규칙을 더하지 않음, 홈 판정 함수도 없음
    const o = claudeMod.claudeOptions({ mode: 'chat', cwd: home, system: '', aiOptions: {}, userMode: '' });
    assert.deepEqual(o.settings, { autoContinueAtUsageLimit: false }, '한도 뒤 이어 가기 끄기만(앱이 이어 감), 거절 규칙·승인 방식은 더하지 않음');
    assert.deepEqual(o.settingSources, ['user', 'project', 'local']);
    for (const name of ['homeToolVerdict', 'homeDenyRules', 'HOME_REASON']) assert.equal(claudeMod[name], undefined, name);
    // Codex: 고른 승인 방식 그대로(내 설정 따르기·자동·전체 접근), 앱이 막는 폴더를 넣지 않음
    assert.equal(codexThreadOptions({ mode: 'chat', cwd: home, aiOptions: {} }).config.permissions, undefined);
    assert.equal(codexThreadOptions({ mode: 'chat', cwd: home, aiOptions: { approval: 'full-access' } }).sandbox, 'danger-full-access');
    const auto = codexThreadOptions({ mode: 'chat', cwd: home, aiOptions: { approval: 'auto' } });
    assert.deepEqual([auto.sandbox, auto.config.permissions], ['workspace-write', undefined]);
    // 남이 보낸 질문 조사의 격리(비밀값 규칙)는 그대로
    assert.ok(claudeMod.claudeOptions({ mode: 'question', cwd: home, system: '' }).settings.permissions.deny.length > 10);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('폴더 판정의 대소문자: macOS 처럼 접으면 대소문자만 다른 디스크 전체·시스템·홈·~/Library 도 같은 곳으로 봄(괜찮던 폴더는 그대로)', () => {
  const H = '/Users/me';
  const f = (p) => folderRisk(p, H, { fold: true });
  assert.match(f('/SYSTEM').reason, /시스템 폴더/);
  assert.match(f('/system/x').reason, /시스템 폴더/);
  assert.match(f('/users/me').reason, /홈 폴더 전체는/);
  assert.match(f('/Users/ME').reason, /홈 폴더 전체는/);
  assert.match(f('/USERS/other').reason, /다른 사용자의 홈 폴더/);
  assert.match(f('/Users/me/LIBRARY').reason, /~\/Library/);
  assert.match(f('/PRIVATE/var/x').reason, /시스템 폴더 아래/);
  assert.equal(f('/private/VAR/folders/a').level, 'ok');
  assert.equal(f('/Users/me/DOCUMENTS').level, 'warn');
  for (const ok of ['/Users/me/work', '/Users/me/Work/Shop', '/Volumes/disk/proj', '/opt/projects/x']) assert.deepEqual(f(ok), folderRisk(ok, H, { fold: false }), ok);
  // 접지 않으면 예전 그대로
  assert.match(folderRisk('/Users/ME', H, { fold: false }).reason, /다른 사용자의 홈 폴더/);
  // 견줄 열쇠: 실제 철자로 풀고 접음
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-case-')));
  try {
    mkdirSync(join(base, 'Home'));
    assert.equal(caseKey(join(base, 'HOME'), { fold: true }), caseKey(join(base, 'home'), { fold: true }));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('세션 목록: Codex 보관 목록·Claude 의 ohabout 쪽 보관 표시·홈 폴더·쓸 수 없는 폴더 표시', () => {
  const rows = sessionRows({
    claude: [{ ai: 'claude', id: ID, name: '보관한 Claude', cwd: '/Users/me/work', at: 3 }, { ai: 'claude', id: ID2, name: '홈', cwd: '/Users/me', at: 2 }],
    codex: [{ ai: 'codex', id: 'x1', name: '살아 있음', cwd: '/', at: 1 }, { ai: 'codex', id: 'x2', name: '방금 보관함', cwd: '/Users/me/work', at: 1 }],
    codexArchived: [{ ai: 'codex', id: 'x2', name: '방금 보관함', cwd: '/Users/me/work', at: 1 }],
    archived: new Set([ID]),
    metas: [[soloKey('claude', ID2), { ai: 'claude', sessionId: ID2, cwd: '/Users/me', homeOk: true }]],
    folder: (cwd) => (cwd === '/Users/me' ? { home: true } : cwd === '/' ? { locked: '디스크 전체는 고를 수 없어요.' } : {}),
  });
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by[ID].archived, true);
  assert.deepEqual([by[ID2].home, by[ID2].homeOk, by[ID2].archived], [true, true, undefined]);
  assert.equal(by.x1.locked, '디스크 전체는 고를 수 없어요.');
  assert.equal(by.x2.archived, true);
  assert.equal(rows.filter((r) => r.id === 'x2').length, 1, '보관한 Codex 세션은 한 줄');
});

// 조정부·홈 세션을 가짜 자료로 띄웁니다(solo.test.mjs 와 같은 방식).
async function startSolo({ sessions = {}, room = {}, confirm = async () => ({ ok: true }), elsewhere = [] } = {}) {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-manage-')));
  const work = join(home, 'work', 'shop');
  mkdirSync(work, { recursive: true });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({ room });
  disk.store.rooms = () => [[1, disk.store.room(1)]];
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const calls = [];
  const asked = [];
  const codexArchived = new Set(sessions.codexArchived || []);
  const gone = new Set();
  const api = {
    listClaude: async () => (sessions.claude || []).filter((s) => !gone.has(s.sessionId)), claudeInfo: async () => null, claudeMessages: async () => [],
    listCodex: async () => (sessions.codex || []).filter((t) => !codexArchived.has(t.id) && !gone.has(t.id)), listCodexArchived: async () => (sessions.codex || []).filter((t) => codexArchived.has(t.id) && !gone.has(t.id)),
    codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }), claudeElsewhere: async () => elsewhere,
    codexArchive: async (id) => { calls.push(['codexArchive', id]); codexArchived.add(id); }, codexUnarchive: async (id) => { calls.push(['codexUnarchive', id]); codexArchived.delete(id); },
    codexDelete: async (id) => { calls.push(['codexDelete', id]); if (id === 'bad-thread') throw new Error('no rollout found for thread id bad-thread'); gone.add(id); },
    claudeDelete: async (id, cwd) => { calls.push(['claudeDelete', id, cwd]); gone.add(id); },
  };
  const orch = new Orchestrator({
    connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: { store: disk.store, logs: disk.logs, runners: { claude: async () => ({ text: '' }), codex: async () => ({ text: '' }) }, sessionApi: {}, solo: { store, api, home, confirm: async (q) => { asked.push(q.message); return confirm(q); }, roomTitle: () => '주문 취소 개선', dataDir: join(home, 'Library', 'Application Support', 'ohabout') } },
  });
  orch.setUser(me);
  orch.dms.set(1, false); // 방 목록으로 안 방 종류(채널): 글의 "채널"
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, solo: orch.solo, store, calls, asked, home, work };
}

test('일괄 보관·보관 해제·삭제: 진행을 알리고, 새 세션은 건너뛰고(다른 앱에서 열린 세션은 보관은 하고 삭제만 건너뜀), 실패는 까닭과 함께 셈', async () => {
  const C = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
  let t;
  const sessions = {
    get claude() { return [1, 2, 3, 4].map((n) => ({ sessionId: C(n), summary: `세션 ${n}`, cwd: t.work, lastModified: n })); },
    get codex() { return ['x1', 'x2', 'bad-thread'].map((id) => ({ id, name: id, cwd: t.work, updatedAt: 1 })); },
  };
  t = await startSolo({ sessions, room: { claudeSessionId: C(1) }, elsewhere: [C(2)] });
  await t.solo.list();
  const fresh = await t.solo.create('claude', t.work);
  const progress = [];
  // 보관: Claude 는 ohabout 쪽 표시, Codex 는 thread/archive
  const keys = [C(1), C(2), C(3)].map((id) => soloKey('claude', id)).concat([soloKey('codex', 'x1'), fresh]);
  const r = await t.solo.manage('archive', keys, { onProgress: (p) => progress.push(p.done) });
  assert.deepEqual([r.total, r.done, r.ok, r.failed, r.stopped], [5, 5, 4, 0, false], '채널 작업 공간의 작업도 목록에서 치움');
  assert.deepEqual(r.skipped, { channel: 0, busy: 0, elsewhere: 0, fresh: 1, unavailable: 0 }, 'Claude 보관은 ohabout 목록에서만 숨기는 것이라 다른 앱에서 열려 있어도 함');
  assert.equal(t.store.isArchived('claude', C(2)), true);
  assert.deepEqual(progress, [0, 1, 2, 3, 4, 5]);
  assert.equal(t.store.isArchived('claude', C(3)), true);
  assert.deepEqual(t.calls, [['codexArchive', 'x1']]);
  const rows = (await t.solo.list({ force: true })).rows;
  assert.equal(rows.find((x) => x.id === C(3)).archived, true);
  assert.equal(rows.find((x) => x.id === 'x1').archived, true);
  // 보관 해제
  const back = await t.solo.manage('unarchive', [soloKey('claude', C(3)), soloKey('codex', 'x1')]);
  assert.equal(back.ok, 2);
  assert.equal(t.store.isArchived('claude', C(3)), false);
  assert.deepEqual(t.calls.at(-1), ['codexUnarchive', 'x1']);
  // 삭제: 메인 프로세스의 확인 창(개수는 세션 이름에서 셈)을 거치고, 플랫폼 저장소에서도(Claude 는 그 세션의 폴더와 함께), 이 Mac 의 정보도 뺌. 실패한 것은 까닭과 함께 셈.
  const asked0 = t.asked.length;
  t.store.setArchived('claude', C(4), true);
  t.store.put(soloKey('claude', C(4)), { ai: 'claude', sessionId: C(4), cwd: t.work, name: '이름', custom: true });
  const del = await t.solo.manage('delete', [soloKey('claude', C(4)), soloKey('codex', 'x2'), soloKey('codex', 'bad-thread'), fresh]);
  assert.deepEqual([del.ok, del.failed], [3, 1]);
  assert.deepEqual(t.asked.slice(asked0), ['작업 4개를 삭제할까요? 되돌릴 수 없어요.']);
  // 다른 앱에서 열린 세션의 삭제는 건너뜀
  const open = await t.solo.manage('delete', [soloKey('claude', C(2))]);
  assert.deepEqual([open.ok, open.skipped.elsewhere], [0, 1]);
  assert.equal(t.asked.at(-1), '‘세션 2’ 작업을 삭제할까요? 되돌릴 수 없어요.', '하나면 그 이름으로 물음(MA5a-06)');
  assert.match(del.reason, /no rollout found/);
  // 동시에 처리하므로 부른 차례는 정해져 있지 않습니다.
  assert.deepEqual(t.calls.filter((c) => c[0] !== 'codexArchive' && c[0] !== 'codexUnarchive').map((c) => c.join(' ')).sort(), [['claudeDelete', C(4), t.work], ['codexDelete', 'x2'], ['codexDelete', 'bad-thread']].map((c) => c.join(' ')).sort());
  assert.equal(t.store.get(soloKey('claude', C(4))), null);
  assert.equal(t.store.isArchived('claude', C(4)), false);
  assert.equal(t.store.get(fresh), null, '보내지 않은 새 세션은 이 Mac 의 정보만 뺌');
  // 멈춤: 거기까지 처리한 결과(하나씩 처리할 때. 동시에 처리할 때는 아래 '동시 처리' 시험)
  const ac = new AbortController();
  const half = await t.solo.manage('archive', [soloKey('claude', C(3)), soloKey('codex', 'x1')], { signal: ac.signal, onProgress: (p) => { if (p.done) ac.abort(); }, concurrency: 1 });
  assert.deepEqual([half.done, half.stopped], [1, true]);
  // 잘못된 요청
  await assert.rejects(t.solo.manage('wipe', [soloKey('claude', C(3))]), /요청을 처리하지 못했어요/);
  // 상한은 화면이 보내는 키 목록(IPC)에만 둡니다. 메인 안의 처리는 개수 제한이 없습니다(범위 처리).
  const many = await t.solo.manage('archive', Array.from({ length: SOLO_MANAGE_MAX + 1 }, (_, i) => soloKey('claude', C(i + 10))));
  assert.equal(many.total, SOLO_MANAGE_MAX + 1);
  // 메인 프로세스 통로: 세션 이름을 하나하나 soloNo 로 다시 확인하고 상한을 둠
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const h = main.slice(main.indexOf("handle('solo:manage'")).split('\nhandle(')[0];
  assert.match(h, /needUser\(\)/);
  assert.match(h, /rawKeys\.length > SOLO_MANAGE_MAX/);
  assert.match(h, /rawKeys\.map\(\(k\) => soloNo\(k\)\)/);
});

test('일하는 중인 세션은 Claude·Codex 앱처럼 하던 일을 멈추고 정리, 확인 창에 그 사실을 알림, 멈추지 않으면 건너뜀', async () => {
  let t;
  const C1 = '77777777-0000-4000-8000-000000000000';
  const C2 = '77777777-0000-4000-8000-000000000001';
  t = await startSolo({ sessions: { get claude() { return [{ sessionId: C1, summary: '도는 중', cwd: t.work, lastModified: 1 }, { sessionId: C2, summary: '안 멈춤', cwd: t.work, lastModified: 2 }]; } } });
  await t.solo.list();
  const asked = [];
  const confirm = t.solo.confirm;
  t.solo.confirm = (q) => { asked.push(q.message); return confirm ? confirm(q) : { ok: true }; };
  // 도는 차례: 멈추면(중단 신호) 세션 잠금을 풉니다(실제 실행의 끝처럼).
  const k1 = soloKey('claude', C1);
  t.orch.useSession(k1, 'claude', C1);
  const ac = new AbortController();
  ac.signal.addEventListener('abort', () => { t.orch.jobs.delete(k1); t.orch.releaseSession(k1, 'claude', C1); });
  t.orch.jobs.set(k1, ac);
  t.orch.running.set(k1, { label: '답 쓰는 중' });
  ac.signal.addEventListener('abort', () => t.orch.running.delete(k1));
  assert.ok(t.solo.busyKeys().has(k1), '목록에도 일하는 중으로 보임');
  const r = await t.solo.manage('delete', [k1]);
  assert.equal(ac.signal.aborted, true, '하던 일을 멈춤');
  assert.deepEqual([r.ok, r.skipped.busy], [1, 0]);
  assert.match(asked[0], /되돌릴 수 없어요\. 하던 일이 멈춰요\.$/);
  assert.equal(t.calls.length, 1);
  // 멈추지 않는 일(잠금이 풀리지 않음)은 기다리다가 건너뜁니다.
  const k2 = soloKey('claude', C2);
  t.orch.useSession(k2, 'claude', C2);
  t.solo.stopWait = 30;
  const r2 = await t.solo.manage('delete', [k2]);
  assert.deepEqual([r2.ok, r2.skipped.busy], [0, 1]);
  assert.equal(t.calls.length, 1);
});

test('폰이 확인 시트로 이미 물은 삭제(confirmed)는 Mac 확인 창을 다시 띄우지 않고, 보통 삭제는 여전히 확인 창을 거침', async () => {
  let t;
  const C1 = '77777777-0000-4000-8000-000000000003';
  const C2 = '77777777-0000-4000-8000-000000000004';
  t = await startSolo({ sessions: { get claude() { return [{ sessionId: C1, summary: '폰에서 지움', cwd: t.work, lastModified: 1 }, { sessionId: C2, summary: 'Mac 에서 지움', cwd: t.work, lastModified: 2 }]; } }, confirm: async () => ({ ok: false }) });
  await t.solo.list();
  const asked = [];
  const confirm = t.solo.confirm;
  t.solo.confirm = (q) => { asked.push(q.message); return confirm(q); };
  const r = await t.solo.manage('delete', [soloKey('claude', C1)], { confirmed: true });
  assert.equal(r.ok, 1);
  assert.equal(asked.length, 0, 'Mac 확인 창 없음');
  const r2 = await t.solo.manage('delete', [soloKey('claude', C2)]);
  assert.equal(r2.cancelled, true, '보통 삭제는 Mac 확인 창에서 거절하면 지우지 않음');
  assert.equal(asked.length, 1);
});

test('열어 둔 Claude 에 백그라운드 작업이 남은 홈 세션은 목록에서 일하는 중으로 보임', async () => {
  let t;
  const C1 = '77777777-0000-4000-8000-000000000002';
  t = await startSolo({ sessions: { get claude() { return [{ sessionId: C1, summary: '뒤에서 도는 중', cwd: t.work, lastModified: 1 }]; } } });
  await t.solo.list();
  const k = soloKey('claude', C1);
  t.orch.claudeLive.busyScopes = () => [k, 12];
  assert.ok(t.solo.busyKeys().has(k));
  assert.ok(!t.solo.busyKeys().has(12), '채널 범위는 넣지 않음');
});

test('홈 폴더 세션: 처음 이어 갈 때 확인 창을 거치고 그 세션에만 기억, 실행에는 막을 폴더를 싣지 않고, 새 세션은 여전히 홈 폴더를 고를 수 없음', async () => {
  let t;
  const H1 = '88888888-0000-4000-8000-000000000001';
  const H2 = '88888888-0000-4000-8000-000000000002';
  const answers = [false, true];
  t = await startSolo({ sessions: { get claude() { return [H1, H2].map((id, i) => ({ sessionId: id, summary: '홈에서', cwd: t.home, lastModified: i })); } }, confirm: async () => ({ ok: answers.shift() ?? true }) });
  const rows = (await t.solo.list()).rows;
  assert.ok(rows.every((r) => r.home && !r.homeOk && !r.locked));
  await assert.rejects(t.solo.allowHome(soloKey('claude', H1)), (e) => e.code === 'cancelled');
  assert.deepEqual(t.asked, [homeAsk()]);
  await t.solo.allowHome(soloKey('claude', H1));
  assert.equal(t.store.get(soloKey('claude', H1)).homeOk, true);
  assert.equal(t.store.folderOk(t.home), false, '폴더 확인으로 넘기지 않음(다른 홈 세션은 따로 물음)');
  await t.solo.allowHome(soloKey('claude', H1));
  assert.equal(t.asked.length, 2, '승인한 세션은 다시 묻지 않음');
  await assert.rejects(t.solo.fileContext(soloKey('claude', H2)), (e) => e.code === 'unconfirmed', '확인 전의 다른 홈 세션은 파일 통로가 닫힘');
  // 같은 세션을 묻는 중에 또 누르면 확인 창은 하나
  await Promise.all([t.solo.allowHome(soloKey('claude', H2)), t.solo.allowHome(soloKey('claude', H2))]);
  assert.equal(t.asked.length, 3);
  assert.equal(t.store.get(soloKey('claude', H2)).homeOk, true);
  assert.equal((await t.solo.list()).rows.find((r) => r.id === H1).homeOk, true);
  const c = await t.solo.fileContext(soloKey('claude', H1));
  assert.ok(c.protect.includes(join(t.home, 'Library')) && c.protect.includes(join(t.home, '.ssh')) && c.protect.includes(join(t.home, 'Library', 'Application Support', 'ohabout')));
  // 실행: ohabout 이 막을 폴더를 싣거나 승인 방식을 바꾸지 않음(Codex 도 고른 승인 방식 그대로)
  assert.equal(homeAsk(), '홈 폴더 전체에서 에이전트를 쓸까요?');
  const got = [];
  t.orch.runners.claude = async (a) => { got.push(a); return { text: '답', sessionId: H1, parts: [] }; };
  const p = await t.solo.prepare(soloKey('claude', H1));
  await t.solo.run(soloKey('claude', H1), 'x', { streamId: 's1' });
  assert.deepEqual([got[0].protect, got[0].protectWrite, got[0].cwd], [undefined, undefined, t.home]);
  assert.equal(p.cwd, t.home);
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  await assert.rejects(t.solo.create('claude', t.home), /홈 폴더 전체는 선택할 수 없어요/);
  // /clear 로 만든 같은 폴더의 새 세션은 확인을 이어받음
  const next = await t.solo.newHere(soloKey('claude', H1));
  assert.equal(t.store.get(next).homeOk, true);
  // 디스크 전체 같은 폴더는 여전히 막고 목록에 까닭 한 문장
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.deepEqual(t.solo.folderFlag('/'), { locked: '디스크 전체는 선택할 수 없어요.' });
  assert.deepEqual(t.solo.folderFlag(t.home), { home: true });
  // 대소문자만 다르게 적힌 홈 폴더도 홈으로 봄(macOS)
  if (process.platform === 'darwin') assert.equal(t.solo.isHome(t.home.toUpperCase()), true);
});

test('삭제 확인을 거절하면 아무것도 지우지 않음, 확인 글은 메인 프로세스가 세션 이름에서 센 개수로', async () => {
  let t;
  const C = '99999999-0000-4000-8000-000000000001';
  t = await startSolo({ sessions: { get claude() { return [{ sessionId: C, summary: '세션', cwd: t.work, lastModified: 1 }]; }, get codex() { return [{ id: 'x9', name: 'x9', cwd: t.work, updatedAt: 1 }]; } }, confirm: async () => ({ ok: false }) });
  await t.solo.list();
  const r = await t.solo.manage('delete', [soloKey('claude', C), soloKey('codex', 'x9')]);
  assert.equal(r.cancelled, true);
  assert.deepEqual([r.done, r.ok], [0, 0]);
  assert.deepEqual(t.calls, []);
  assert.deepEqual(t.asked, ['작업 2개를 삭제할까요? 되돌릴 수 없어요.']);
  assert.equal(deleteAsk([soloKey('claude', C)]), '이 작업을 삭제할까요? 되돌릴 수 없어요.');
  assert.equal(deleteAsk([soloKey('claude', C)], { name: '결제 오류' }), '‘결제 오류’ 작업을 삭제할까요? 되돌릴 수 없어요.');
  assert.equal(deleteAsk([soloKey('claude', C), soloKey('codex', 'x9')], { name: '결제 오류' }), '작업 2개를 삭제할까요? 되돌릴 수 없어요.', '여럿이면 수만');
  assert.equal(deleteAsk(Array.from({ length: 2999 }, (_, i) => soloKey('claude', `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`))), '작업 2,999개를 삭제할까요? 되돌릴 수 없어요.');
  // 보관은 되돌릴 수 있어 메인 확인 없이
  await t.solo.manage('archive', [soloKey('claude', C)]);
  assert.equal(t.asked.length, 1);
  // 메인 통로: needUser 를 거침(멈춤 포함)
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /handle\('solo:manageStop', \(\) => \{ needUser\(\);/);
  assert.ok(!/<Confirm title=\{ask\.title\}[^\n]*delete/.test(readFileSync(new URL('../src/components/Home.jsx', import.meta.url), 'utf8')));
});

test('삭제 확인이 말하는 수: 도는 명령 · 뒤에서 도는 작업을 화면의 보관 확인과 같이 셈', async () => {
  let t;
  const C = '99999999-0000-4000-8000-000000000002';
  t = await startSolo({ sessions: { get claude() { return [{ sessionId: C, summary: '세션', cwd: t.work, lastModified: 1 }]; }, get codex() { return ['x1', 'x2'].map((id) => ({ id, name: id, cwd: t.work, updatedAt: 1 })); } }, confirm: async () => ({ ok: false }) });
  const keys = [soloKey('claude', C), soloKey('codex', 'x1'), soloKey('codex', 'x2')];
  t.orch.termBoards.set(keys[1], [{ id: 'p1', kind: 'terminal', state: 'running', title: 'sleep 140' }]);
  t.orch.claudeLive.board = (scope) => (scope === keys[0] ? [{ id: 'b1', kind: 'bash', state: 'running', title: 'sleep 300' }] : []); // 쉬는 듯 보여도 뒤에서 도는 것
  const { manageAsk, stopsWork } = await import('../src/lib/soloList.js');
  const { rows } = await t.solo.list();
  await t.solo.manage('delete', keys);
  assert.equal(rows.filter(stopsWork).length, 2);
  assert.match(t.asked[0], /되돌릴 수 없어요\. 백그라운드 작업 2개가 멈춰요\.$/);
  assert.match(manageAsk('archive', rows), /백그라운드 작업 2개가 멈춰요\.$/);
});

test('정리 중 잠금: 보관·삭제하는 동안 그 세션은 홈에서 보내기·실행을 시작하지 못하고, 끝나면 풀림. 다른 앱 열림은 Claude 세션마다 다시 읽음', async () => {
  let t;
  const A = 'aaaaaaaa-1111-4000-8000-000000000001';
  const B = 'aaaaaaaa-1111-4000-8000-000000000002';
  t = await startSolo({ sessions: { get claude() { return [A, B].map((id, i) => ({ sessionId: id, summary: 's', cwd: t.work, lastModified: i })); } } });
  await t.solo.list();
  await t.solo.prepare(soloKey('claude', A)); // 폴더 확인을 먼저 받아 둠
  let release;
  const gate = new Promise((r) => { release = r; });
  let reads = 0;
  // 1: A 를 지우기 전, 2: B 를 지우기 전(그 사이 B 가 열림)
  t.solo.source.api.claudeElsewhere = async () => { reads += 1; return reads === 2 ? [B] : []; };
  t.solo.source.api.claudeDelete = async (id) => { t.calls.push(['claudeDelete', id]); if (id === A) await gate; };
  const job = t.solo.manage('delete', [soloKey('claude', A), soloKey('claude', B)]);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(t.orch.managing.has(`claude:${A}`));
  await assert.rejects(t.solo.prepare(soloKey('claude', A)), /보관하거나 삭제하는 중이에요/);
  release();
  const r = await job;
  assert.deepEqual([r.ok, r.skipped.elsewhere], [1, 1], 'B 는 그 사이 다른 앱에서 열려 건너뜀');
  assert.equal(reads, 2);
  assert.equal(t.orch.managing.size, 0);
  // 채널 실행도 같은 표시를 봄
  const orch = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.match(orch, /this\.managing\?\.has\(`\$\{me\.ai\}:\$\{normSessionId\(known\)\}`\)\) throw friendly/);
});

test('Claude 삭제 뒤 곁자리: 세션 번호로만 정해지는 자리(file-history·session-env·todos·debug)도 지우고, 링크·다른 번호·공용 파일은 그대로', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-left-')));
  try {
    const cfg = join(base, 'cfg');
    const other = '77777777-2222-4333-8444-555555555555';
    for (const d of ['file-history', 'session-env', 'todos', 'debug']) mkdirSync(join(cfg, d), { recursive: true });
    mkdirSync(join(cfg, 'file-history', ID));
    writeFileSync(join(cfg, 'file-history', ID, 'a@v1'), 'x');
    mkdirSync(join(cfg, 'file-history', other));
    writeFileSync(join(cfg, 'todos', `${ID}-agent-${ID}.json`), '[]');
    writeFileSync(join(cfg, 'todos', `${ID}.json`), '[]');
    writeFileSync(join(cfg, 'todos', `${other}.json`), '[]');
    writeFileSync(join(cfg, 'debug', `${ID}.txt`), 'x');
    writeFileSync(join(cfg, 'history.jsonl'), `{"sessionId":"${ID}"}\n`);
    const outside = join(base, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep'), 'x');
    symlinkSync(outside, join(cfg, 'session-env', ID));
    const removed = await removeSessionLeftovers({ configDir: cfg, id: ID });
    assert.equal(removed.length, 4);
    assert.equal(existsSync(join(cfg, 'file-history', ID)), false);
    assert.equal(existsSync(join(cfg, 'todos', `${ID}.json`)), false);
    assert.ok(existsSync(join(cfg, 'file-history', other)) && existsSync(join(cfg, 'todos', `${other}.json`)) && existsSync(join(cfg, 'history.jsonl')));
    assert.ok(existsSync(join(outside, 'keep')), '링크로 된 자리는 따라가지 않음');
    await assert.rejects(removeSessionLeftovers({ configDir: cfg, id: '../x' }), /작업 번호가 맞지 않아요/);
    assert.deepEqual(await removeSessionLeftovers({ configDir: join(base, 'none'), id: ID }), []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('지금 작업 공간을 끝내야 가져올 수 있는 작업(다른 폴더·브랜치 작업 공간)은 막지 않고(고르면 메인이 물음), 없어진 폴더만 꺼져 있어요(S2A-19, 어색한 것 15)', async () => {
  const C = (n) => `77777777-0000-4000-8000-00000000000${n}`;
  let t;
  const sessions = { get claude() { return [{ sessionId: C(1), summary: '같은 폴더', cwd: t.work, lastModified: 3 }, { sessionId: C(2), summary: '다른 폴더', cwd: t.home, lastModified: 2 }, { sessionId: C(3), summary: '없어진 폴더', cwd: join(t.home, 'gone'), lastModified: 1 }]; } };
  t = await startSolo({ sessions });
  let ws = null;
  t.orch.workspaces = { get: () => ws, has: () => !!ws };
  const rows = async () => Object.fromEntries((await t.solo.adoptable('claude')).map((r) => [r.name, [r.why && '막힘', !r.why && t.orch.adoptEnds(1, r.cwd)]]));
  ws = { mode: 'direct', folder: t.work };
  assert.deepEqual(await rows(), { '같은 폴더': ['', false], '다른 폴더': ['', true], '없어진 폴더': ['막힘', false] });
  ws = { mode: 'worktree', folder: t.work };
  assert.deepEqual(await rows(), { '같은 폴더': ['', true], '다른 폴더': ['', true], '없어진 폴더': ['막힘', false] });
  ws = null; // 작업 공간이 없는 채널은 끝낼 것이 없음
  assert.deepEqual(await rows(), { '같은 폴더': ['', false], '다른 폴더': ['', false], '없어진 폴더': ['막힘', false] });
  // 끝내지 않고 붙이려는 것은 조정부가 끝까지 막아요
  ws = { mode: 'direct', folder: t.work };
  assert.throws(() => t.orch.adoptSession(1, { ai: 'claude', sessionId: C(2), name: '', entries: [], folder: t.home }), /이 작업 공간과 다른 폴더의 작업/);
  // 안내 글로 떠넘기지 않음
  for (const lang of ['ko', 'en']) assert.doesNotMatch(readFileSync(new URL(`../core/i18n/${lang}/notes.mjs`, import.meta.url), 'utf8'), /끝낸 뒤 가져와|then bring it in/);
});

test('홈 세션 이어 쓰기(#6): 고를 수 있는 세션과 막힌 까닭, 옮기면 채널의 내 대화 세션·이름·지난 대화가 되고 홈에서는 그 채널이 쓰는 세션', async () => {
  const C = (n) => `66666666-0000-4000-8000-00000000000${n}`;
  let t;
  const sessions = { get claude() { return [1, 2, 3, 4].map((n) => ({ sessionId: C(n), summary: `세션 ${n}`, cwd: t.work, lastModified: n })); }, get codex() { return [{ id: 'cx1', name: 'Codex 세션', cwd: t.work, updatedAt: 9 }]; } };
  t = await startSolo({ sessions, room: { claudeSessionId: C(2), folder: '' }, elsewhere: [C(3)] });
  t.orch.store.setRoom(1, { folder: t.work });
  await t.solo.list();
  t.orch.useSession(soloKey('claude', C(4)), 'claude', C(4)); // 홈에서 일하는 중
  const list = await t.solo.adoptable('claude');
  assert.deepEqual(list.map((r) => r.key), [4, 3, 2, 1].map((n) => soloKey('claude', C(n))), '같은 AI 의 세션만 최근순');
  const why = Object.fromEntries(list.map((r) => [r.key, r.why]));
  assert.equal(why[soloKey('claude', C(1))], '');
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.match(why[soloKey('claude', C(2))], /‘주문 취소 개선’ 채널의 작업 공간에서 사용 중이에요/);
  assert.match(why[soloKey('claude', C(3))], /다른 앱/);
  assert.match(why[soloKey('claude', C(4))], /일하는 중/);
  await assert.rejects(t.solo.adoptCheck(soloKey('claude', C(3)), 'claude'), /다른 앱에서 닫으면/);
  await assert.rejects(t.solo.adoptCheck(soloKey('claude', C(4)), 'claude'), /일하는 중/);
  // 말씨 기준(docs/glossary.md): 대화를 계속하는 것은 '이어 가기'('이어 쓰기' → '이어 갈 수 있어요')
  await assert.rejects(t.solo.adoptCheck(soloKey('codex', 'cx1'), 'claude'), /Claude Code 작업만 이어 갈 수 있어요/);
  // 옮기기: 지난 대화(플랫폼 기록 + 이번 실행의 줄)를 채널 기록으로, 첨부는 빼고
  const k = soloKey('claude', C(1));
  t.solo.history = async () => ({ entries: [{ id: 'h-1', type: 'me', text: '예전 질문', at: '2026-11-01T00:00:00.000Z', history: true }, { id: 'h-2', type: 'ai', text: '예전 답', history: true }], cursor: null });
  t.solo.logs.appendLog(k, { type: 'me', text: '홈에서 방금 한 말', files: [{ name: 'a.png' }], batch: 'b1' });
  t.solo.logs.appendLog(k, { type: 'session', text: '구분 줄은 옮기지 않음' });
  // 되풀이만 남은 세션은 미리 막지 않아요(옮길 때 물음). 백그라운드 작업이 있으면 막아요
  const live = t.orch.claudeLive;
  live.hosts.set(k, { sessionId: C(1), busy: true, left: [{ id: 'c1' }], close() {} });
  await assert.rejects(t.solo.adoptCheck(k, 'claude'), /일하는 중/);
  live.hosts.get(k).busy = false;
  await t.solo.adoptCheck(k, 'claude');
  live.hosts.delete(k);
  const c = await t.solo.adoptCheck(k, 'claude');
  const entries = await t.solo.adoptHistory(k);
  assert.deepEqual(entries.map((e) => e.text), ['예전 질문', '예전 답', '홈에서 방금 한 말']);
  assert.ok(!entries.some((e) => e.batch));
  assert.deepEqual(entries.flatMap((e) => e.files || []).map((f) => [f.name, f.imported]), [['a.png', true]], '채널에서는 열 수 없어 이름만');
  t.orch.adoptSession(1, { ai: 'claude', sessionId: c.sessionId, name: c.name, entries });
  const room = t.orch.store.room(1);
  assert.equal(room.claudeSessionId, C(1));
  assert.deepEqual(room.sessionNames.claude, { id: C(1), name: '세션 1', custom: true });
  const log = t.orch.logs.readLog(1);
  // 말씨 기준(docs/glossary.md): 화면 이름 '홈' → '에이전트', '쓰다' → '사용'
  // 문구 규칙: "지난" 대신 "이전"(G12)
  assert.deepEqual(log.map((e) => [e.type, e.text]).slice(-4), [['me', '예전 질문'], ['ai', '예전 답'], ['me', '홈에서 방금 한 말'], ['session', '에이전트 화면에서 사용하던 ‘세션 1’ 작업을 이 채널의 작업 공간에서 이어 가요.']]);
  assert.equal(log.at(-2).history, true);
  assert.notEqual(log.find((e) => e.text === '예전 질문').id, 'h-1', '번호는 새로');
  assert.equal(log.find((e) => e.text === '예전 질문').at, '2026-11-01T00:00:00.000Z', '시각은 그대로');
  // 홈에서는 이제 이 채널이 쓰는 세션(옛 채널 세션은 채널에서 풀려 홈에서 다시 쓸 수 있음)
  assert.ok(t.solo.channels().has(`claude:${C(1)}`));
  assert.ok(!t.solo.channels().has(`claude:${C(2)}`));
  // 채널이 일하는 중이면 옮기지 않음
  t.orch.running.set(1, { label: '답 쓰는 중' });
  assert.throws(() => t.orch.adoptSession(1, { ai: 'claude', sessionId: C(2), name: '' }), /일하는 중|끝난 뒤/);
  t.orch.running.delete(1);
});

test('홈 세션 이어 쓰기 통로: 폴더가 다르면 참고 폴더를 바꿀지 묻고(폴더 판정 거침), 다시 확인한 뒤 옮김', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const h = main.slice(main.indexOf("handle('ai:adoptSession'")).split('\nhandle(')[0];
  assert.match(h, /needUser\(\)/);
  assert.match(h, /soloNo\(rawKey\)/);
  assert.match(h, /folderRiskReal\(c\.cwd\)/);
  assert.match(h, /if \(risk\.level === 'block'\) throw/);
  assert.match(h, /await confirmBox\(/);
  const afterPrompt = h.slice(h.indexOf('await confirmBox('), h.indexOf('orchestrator.managing.add(sid)'));
  assert.match(afterPrompt, /const checked = await orchestrator\.solo\.adoptCheck\(key, ai, orchestrator\.roomDm\(roomId\)\);/);
  assert.match(afterPrompt, /if \(!current\(\) \|\| checked\.cwd !== c\.cwd \|\| checked\.sessionId !== c\.sessionId\) throw/);
  // 지난 대화를 읽는 동안 잠그고, 폴더 바꾸기와 붙이기는 조정부가 마지막 확인 뒤 한 번에(실패해도 폴더만 바뀌어 남지 않음)
  assert.match(h, /orchestrator\.managing\.add\(sid\);/);
  assert.match(h, /finally \{\n\s+orchestrator\.managing\.delete\(sid\);/);
  assert.match(h, /adoptSession\(roomId, \{ ai, sessionId: c\.sessionId, name: c\.name, entries, folder: c\.cwd, held: true, stopRepeats, own \}\)/);
  assert.match(h, /send\('ai:options', \{ ai, roomId \}\)/, '방식이 달라졌을 수 있어 칩을 다시 읽게');
  assert.ok(!/store\.setRoom\(roomId, \{ folder/.test(h), '메인이 먼저 폴더를 바꾸지 않음');
  // 남은 되풀이(옮겨 오는 작업과 이 채널이 쓰던 작업을 더한 수)는 다른 확인을 다 지난 뒤 한 번 묻고, 조정부가 마지막 확인을 지나 멈춤
  const steps = ['folderRiskReal(', 'await orchestrator.askAllRepeats(', 'managing.add(sid)', 'orchestrator.adoptSession('].map((x) => h.indexOf(x));
  assert.ok(steps.every((x, i) => x > 0 && (!i || x > steps[i - 1])), steps.join());
});

test('홈 세션 이어 쓰기: 마지막 확인에서 홈이 그 세션으로 일하는 중이면 아무것도 바꾸지 않고, 통과하면 폴더 바꾸기와 붙이기를 한 번에', async () => {
  const C = (n) => `55555555-0000-4000-8000-00000000000${n}`;
  let t;
  t = await startSolo({ sessions: { get claude() { return [{ sessionId: C(1), summary: '세션', cwd: t.work, lastModified: 1 }]; } }, room: { claudeSessionId: C(2), codexThreadId: 'T9' } });
  t.orch.store.setRoom(1, { folder: '/old/place' });
  t.orch.useSession(soloKey('claude', C(1)), 'claude', C(1));
  // 말씨 기준(docs/glossary.md): 화면 이름 '홈' → '에이전트'
  assert.throws(() => t.orch.adoptSession(1, { ai: 'claude', sessionId: C(1), folder: t.work }), /에이전트 화면에서 이 작업으로 일하는 중/);
  assert.deepEqual([t.orch.store.room(1).folder, t.orch.store.room(1).claudeSessionId, t.orch.store.room(1).codexThreadId], ['/old/place', C(2), 'T9'], '실패하면 그대로');
  t.orch.releaseSession(soloKey('claude', C(1)), 'claude', C(1));
  t.orch.managing.add(`claude:${C(1)}`);
  assert.throws(() => t.orch.adoptSession(1, { ai: 'claude', sessionId: C(1), folder: t.work }), /일하는 중/, '다른 곳이 정리 중');
  t.orch.adoptSession(1, { ai: 'claude', sessionId: C(1), folder: t.work, held: true });
  const room = t.orch.store.room(1);
  assert.deepEqual([room.folder, room.claudeSessionId, room.codexThreadId], [t.work, C(1), undefined], '옛 폴더의 다른 AI 세션 칸은 비움');
  assert.ok(!t.orch.logs.readLog(1).some((e) => /새 작업으로 시작/.test(e.text || '')), '폴더 바꿈 구분 줄 없이');
});

test('옮긴 작업의 승인 방식(S2A-54): 채널로 가져오든 채널이 떠나 에이전트 화면으로 돌아오든 둘 가운데 좁은 쪽으로 이어 가고, 모델은 받는 곳 것', async () => {
  const C = (n) => `66666666-0000-4000-8000-00000000000${n}`;
  let t;
  t = await startSolo({ sessions: { get claude() { return [1, 2].map((n) => ({ sessionId: C(n), summary: `세션 ${n}`, cwd: t.work, lastModified: n })); }, get codex() { return ['x1', 'x2'].map((id) => ({ id, name: id, cwd: t.work, updatedAt: 1 })); } } });
  t.orch.store.setRoom(1, { folder: t.work, aiOptions: { claude: { model: 'opus', permission: 'auto' }, codex: { approval: 'auto', collab: '' } } });
  t.orch.claudeUserMode = () => '';
  t.orch.codexOwn = async () => 'full-access';
  await t.solo.list();
  const room = (ai) => t.orch.store.room(1).aiOptions[ai], mode = (scope, ai) => t.orch.pickedOptions(scope, ai);
  const k1 = soloKey('claude', C(1)), k2 = soloKey('claude', C(2)), x1 = soloKey('codex', 'x1'), x2 = soloKey('codex', 'x2');
  await t.solo.keepOptions(k1, { model: 'haiku', permission: 'default' });
  await t.solo.keepOptions(k2, { permission: 'bypassPermissions' });
  t.orch.adoptSession(1, { ai: 'claude', sessionId: C(1), folder: t.work });
  assert.deepEqual(room('claude'), { model: 'opus', permission: 'default' }, '매번 묻기이던 작업은 매번 묻기 그대로');
  t.orch.pickRoomOptions(1, 'claude', { ...room('claude'), permission: 'plan' }); // 사람이 칩에서 고름
  t.orch.adoptSession(1, { ai: 'claude', sessionId: C(2), folder: t.work });
  assert.equal(room('claude').permission, 'plan', '채널이 더 좁으면 채널 것');
  await until(() => mode(k1, 'claude').permission === 'plan'); // 채널이 떠난 작업: 채널에서 좁혀 둔 대로
  assert.equal(mode(k1, 'claude').model, 'haiku');
  t.orch.newSession(1, 'claude');
  await until(() => mode(k2, 'claude').permission === 'plan');
  // Codex: 고르지 않은 쪽은 내 Codex 설정이 여는 방식으로 견줘요
  await t.solo.keepOptions(x1, { approval: 'read-only' });
  t.orch.adoptSession(1, { ai: 'codex', sessionId: 'x1', folder: t.work, own: await t.orch.ownModeOf('codex', t.work) });
  assert.equal(room('codex').approval, 'read-only');
  t.orch.newSession(1, 'codex');
  assert.equal(room('codex').approval, 'auto', '떠나면 채널은 원래 방식');
  t.orch.pickRoomOptions(1, 'codex', { approval: 'read-only', collab: '' });
  t.orch.adoptSession(1, { ai: 'codex', sessionId: 'x2', folder: t.work, own: await t.orch.ownModeOf('codex', t.work) });
  assert.equal(room('codex').approval, 'read-only');
  assert.equal(t.store.keyOf('codex', 'x2'), '', '이 앱에 기록이 없던 작업');
  t.orch.newSession(1, 'codex');
  await until(() => mode(x2, 'codex').approval === 'read-only');
  assert.equal(mode(x1, 'codex').approval, 'read-only');
});

test('옮긴 Codex 작업에 남은 승인 방식: 앞 자리에서 넘긴 값은 이어받지 않고 막 옮겨 온 작업(moved)으로 적어, 받는 곳이 새 작업으로 갈라지지 않고 자기 방식으로 좁혀 이어 감(codexMoved)', async () => {
  let t;
  t = await startSolo({ sessions: { get codex() { return ['x1', 'x2', 'x3'].map((id) => ({ id, name: id, cwd: t.work, updatedAt: 1 })); } }, room: {} });
  t.orch.store.setRoom(1, { folder: t.work });
  t.orch.codexOwn = async () => 'auto';
  await t.solo.list();
  const [x1, x2, x3] = ['x1', 'x2', 'x3'].map((id) => soloKey('codex', id)), slot = () => t.orch.store.room(1).codexThreadAccess;
  const adopt = async (id) => t.orch.adoptSession(1, { ai: 'codex', sessionId: id, folder: t.work, own: await t.orch.ownModeOf('codex', t.work) });
  const access = (approval, more = {}) => ({ approval, sandbox: '', approvalPolicy: '', ...more });
  // 둘 다 고르지 않아도: 옮긴 사이에 신뢰나 내 설정이 달라질 수 있어 홈에서 넘긴 값과 같다고 보지 않음
  await t.solo.keepOptions(x1, {});
  t.store.put(x1, { access: access('') });
  await adopt('x1');
  assert.deepEqual(slot(), { moved: true });
  // 채널에서 전체 접근을 골라 돌린 뒤 떠남: 홈에 적힌 옛 값으로 두면 남은 전체 접근을 모르고 이어 감
  t.orch.store.setRoom(1, { codexThreadAccess: access('full-access', { sandbox: 'danger-full-access', approvalPolicy: 'never' }) });
  t.orch.pickRoomOptions(1, 'codex', { approval: 'full-access', collab: '' });
  t.orch.newSession(1, 'codex');
  await until(() => t.store.get(x1).access?.moved);
  assert.deepEqual(t.store.get(x1).access, { moved: true });
  assert.equal(t.orch.pickedOptions(x1, 'codex').approval || '', '', '고른 방식은 넓어지지 않음');
  // 계획 모드로 두고 온 작업이면 그것만 이어받음
  t.orch.pickRoomOptions(1, 'codex', { approval: '', collab: '' });
  await t.solo.keepOptions(x2, { approval: 'auto' });
  t.store.put(x2, { access: access('auto', { collab: 'plan' }) });
  await adopt('x2');
  assert.deepEqual(slot(), { moved: true, collab: 'plan' });
  // 채널에서 한 번도 보내지 않고 떠나면 홈의 값은 그대로
  t.orch.newSession(1, 'codex');
  await sleep(20);
  assert.deepEqual(t.store.get(x2).access, access('auto', { collab: 'plan' }));
  // 다른 앱에서만 쓰던 작업
  await adopt('x3');
  assert.deepEqual(slot(), { moved: true });
  assert.equal(t.store.get(x3), null);
  // 채널이 홈보다 좁아 방식이 따라오면, 한 번도 보내지 않고 떠나도 홈은 그 방식으로 좁혀 이어 감
  t.orch.newSession(1, 'codex');
  t.orch.pickRoomOptions(1, 'codex', { approval: 'read-only', collab: '' });
  await adopt('x2');
  t.orch.newSession(1, 'codex');
  await until(() => t.store.get(x2).access?.moved);
  assert.equal(t.orch.pickedOptions(x2, 'codex').approval, 'read-only');
});

test('복사해서 이어 간 Codex 작업이 있는 원래 작업: 함께 지우면 순서와 상관없이 모두 지우고, 원래만 지우면 쉬운 까닭을 알림', async () => {
  let t;
  const from = { x2: 'x1', x3: 'x2' };
  t = await startSolo({ sessions: { get codex() { return ['x1', 'x2', 'x3', 'x4'].map((id) => ({ id, name: id, cwd: t.work, updatedAt: 1 })); } } });
  const gone = new Set();
  t.solo.source.api.codexDelete = async (id) => {
    await sleep(2);
    if (Object.entries(from).some(([k, v]) => v === id && !gone.has(k))) throw new Error(`cannot delete thread ${id}: forked history still references it`);
    gone.add(id);
  };
  await t.solo.list();
  const keys = (ids) => ids.map((id) => soloKey('codex', id)), progress = [];
  const one = await t.solo.manage('delete', keys(['x1']));
  assert.deepEqual([one.ok, one.failed, one.done, one.reason], [0, 1, 1, '복사해서 이어 간 작업을 먼저 삭제해 주세요.']);
  const some = await t.solo.manage('delete', keys(['x2', 'x4']), { onProgress: (p) => progress.push(p.done) });
  assert.deepEqual([some.ok, some.failed, [...gone], progress], [1, 1, ['x4'], [0, 1, 2]]);
  const all = await t.solo.manage('delete', keys(['x1', 'x2', 'x3']));
  assert.deepEqual([all.ok, all.failed, all.done, all.reason, all.skipped.busy, [...gone].sort()], [3, 0, 3, '', 0, ['x1', 'x2', 'x3', 'x4']]);
  assert.equal(t.orch.managing.size, 0);
});

test('일하던 새 세션(첫 차례)을 지우면 멈춘 뒤 다시 읽어 플랫폼에 생긴 세션까지 지움, 열어 둔 Claude 는 끝날 때까지 기다림', async () => {
  const C1 = '44444444-0000-4000-8000-000000000001';
  let t;
  let listed = [];
  t = await startSolo({ sessions: { get claude() { return listed; } } });
  await t.solo.list();
  const k = await t.solo.create('claude', t.work);
  const ac = new AbortController();
  t.orch.jobs.set(k, ac);
  t.orch.running.set(k, { label: '답 쓰는 중' });
  ac.signal.addEventListener('abort', () => {
    // 멈추는 사이 플랫폼에 세션이 생기고(번호를 받음) 실행이 끝남
    t.store.put(k, { sessionId: C1, fresh: undefined });
    listed = [{ sessionId: C1, summary: '새', cwd: t.work, lastModified: 1 }];
    t.orch.running.delete(k);
    t.orch.jobs.delete(k);
  });
  // 열어 둔 Claude: 닫은 뒤 조금 있다 끝남(끝나기 전에는 지우지 않아야 함)
  let ended = false;
  const order = [];
  t.orch.claudeLive.closeAndWait = () => new Promise((r) => setTimeout(() => { ended = true; order.push('ended'); r(1); }, 40));
  const del = t.calls.push.bind(t.calls);
  t.calls.push = (x) => { order.push(x[0]); return del(x); };
  const r = await t.solo.manage('delete', [k]);
  assert.equal(ac.signal.aborted, true);
  assert.deepEqual([r.ok, r.skipped.busy], [1, 0]);
  assert.ok(ended);
  assert.deepEqual(order.filter((x) => x === 'ended' || x === 'claudeDelete').slice(-2), ['ended', 'claudeDelete'], '끝난 뒤에 지움');
  assert.ok(t.calls.some((c) => c[0] === 'claudeDelete' && c[1] === C1), '플랫폼 세션도 지움');
});
