// 연결된 도구 목록(S2A-16): Codex 의 목록은 물을 때마다 내 도구 서버가 모두 떠서, 한 번 읽은 것을 기억하고 바뀌었을 때만 다시 읽습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexConfigStamp, toolList } from '../electron/ai/toolList.mjs';
import { workspaceToolDiff } from '../src/lib/workspaceToolDiff.js';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('한 번 읽은 목록을 다시 쓰고, 설정이 바뀌거나 잊거나 [다시]를 누르면 새로 읽는다', async () => {
  let asked = 0;
  let stamp = 'a';
  const list = toolList({ read: async () => ({ plugins: [], mcpServers: [{ name: `m${++asked}` }], failed: false }), stamp: () => stamp });
  const name = async (o) => (await list.get(o)).mcpServers[0].name;
  assert.deepEqual(await Promise.all([name(), name()]), ['m1', 'm1'], '함께 물으면 한 번만 띄움');
  assert.equal(await name(), 'm1');
  stamp = 'b';
  assert.equal(await name(), 'm2', '설정 파일이 바뀜');
  list.forget();
  assert.equal(await name(), 'm3', '연결·도구 서버를 바꿈');
  assert.equal(await name({ refresh: true }), 'm4');
  assert.equal(await name(), 'm4');
});

test('읽지 못한 답은 기억하지 않고, 읽는 사이 바뀐 답도 다음에는 다시 읽는다', async () => {
  const answers = [];
  let asked = 0;
  const list = toolList({ read: () => { asked += 1; return new Promise((r) => answers.push(r)); }, stamp: () => '' });
  const first = list.get();
  answers[0]({ mcpServers: [], failed: true });
  assert.equal((await first).failed, true);
  const second = list.get();
  assert.equal(asked, 2);
  list.forget();
  answers[1]({ mcpServers: [], failed: false });
  await second;
  const third = list.get();
  assert.equal(asked, 3, '읽는 사이 도구를 바꿨으면 그 답은 옛것');
  answers[2]({ mcpServers: [{ name: 'wiki' }], failed: false });
  assert.equal((await third).mcpServers[0].name, 'wiki');
  assert.equal((await list.get()).mcpServers[0].name, 'wiki');
  assert.equal(asked, 3);
});

test('쓰지 않는 플랫폼의 도구는 묻지 않는다: 작업 공간은 그 플랫폼만, 바꾸기 미리 보기는 그 둘만', async () => {
  const asked = [];
  await workspaceToolDiff({ aiTools: async (room, o) => { asked.push([room, o]); return {}; }, aiCommands: async () => [] }, 7, [{ id: 'claude', connected: true }, { id: 'kiro', connected: true }], 'claude', 'kiro');
  assert.deepEqual(asked, [[7, { ais: ['claude'] }]]);
  assert.match(read('src/components/WorkspacePanel.jsx'), /aiTools\(roomId, \{ ais: \[ai\], refresh \}\)/);
  assert.match(read('electron/preload.cjs'), /aiTools: \(roomId, opts\) => call\('ai:tools', roomId, opts\)/);
  const main = read('electron/main.mjs');
  const handler = main.slice(main.indexOf("handle('ai:tools'"), main.indexOf("handle('ai:tools'") + 900);
  assert.match(handler, /wants\('codex'\) \? codexToolList\.get\(/);
  assert.doesNotMatch(handler, /codexTools\(\)/);
  // 연결을 바꾸거나 도구 서버를 다시 연결·켜고 끄면 기억한 목록을 버림
  assert.equal(main.match(/codexToolList\.forget\(\)/g).length, 5);
  // 로그인 창을 열 때와 그 뒤 앱으로 돌아올 때(MCP 로그인은 키체인에만 남아 파일이 그대로일 수 있음)
  const part = (from) => main.slice(main.indexOf(from), main.indexOf(from) + 900);
  for (const from of ['async function mcpLogin(', "handle('ai:login'"]) assert.match(part(from), /await openTerminal\([\s\S]*?\n  loginOpened\(ai\);/, from);
});

test('[새로 고침]은 이미 도는 옛 읽기를 다시 쓰지 않고, 읽는 사이 설정이 바뀌어도 새로 읽는다', async () => {
  const answers = [];
  let stamp = 'a';
  const list = toolList({ read: () => new Promise((r) => answers.push(r)), stamp: () => stamp });
  const value = (name) => ({ mcpServers: [{ name }], failed: false });
  const name = (r) => r.mcpServers[0].name;
  const old = list.get();
  const again = list.get({ refresh: true });
  assert.equal(answers.length, 2, '새로 읽음');
  answers[1](value('new'));
  assert.equal(name(await again), 'new');
  answers[0](value('old'));
  await old;
  assert.equal(name(await list.get()), 'new', '늦게 온 옛 답이 새 답을 덮지 않음');
  stamp = 'b';
  const third = list.get();
  stamp = 'c';
  const fourth = list.get();
  assert.equal(answers.length, 4, '읽기 시작한 뒤 바뀌었으면 그 읽기를 함께 기다리지 않음');
  answers[2](value('b'));
  answers[3](value('c'));
  assert.deepEqual([name(await third), name(await fourth), name(await list.get())], ['b', 'c', 'c']);
});

test('Codex 로그인이 바뀌면 다시 읽는다: 로그인 파일은 시각만 보고 내용은 읽지 않는다', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'codex-stamp-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const at = (file, sec) => utimesSync(join(home, file), sec, sec);
  const seen = new Set([codexConfigStamp(home)]);
  const changed = (what) => { const now = codexConfigStamp(home); assert.ok(!seen.has(now), what); assert.equal(codexConfigStamp(home), now); seen.add(now); };
  writeFileSync(join(home, 'config.toml'), 'a'); at('config.toml', 1000); changed('설정');
  writeFileSync(join(home, 'auth.json'), 'a'); at('auth.json', 2000); changed('로그인');
  at('auth.json', 3000); changed('다시 로그인');
  writeFileSync(join(home, '.credentials.json'), 'a'); at('.credentials.json', 2000); changed('도구 서버 로그인');
  rmSync(join(home, 'auth.json')); changed('로그아웃');
  const last = codexConfigStamp(home);
  writeFileSync(join(home, '.credentials.json'), '길이가 달라도'); at('.credentials.json', 2000);
  assert.equal(codexConfigStamp(home), last, '시각이 같으면 같은 값');
  assert.doesNotMatch(read('electron/ai/toolList.mjs'), /readFile|createReadStream|openSync/);
});
