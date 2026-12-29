// ! 셸 모드(#3): 셸 명령 판정·출력 상한·다음 요청에 붙이는 맥락, 실제 셸 실행(임시 폴더에서 무해한 명령), 조정부의 줄·기록·맥락 넘기기, 화면 연결
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readKoSource as readFileSync } from './koSource.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { shellCommandOf, clipShell, outputCollector, shellStatus, shellContext, withShellContext, runShell, SHELL_NOTES } from '../electron/ai/shell.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };

test('셸 명령 판정: 맨 앞이 ! 이고 뒤에 명령이 있을 때만', () => {
  assert.deepEqual(shellCommandOf('!ls -al'), { command: 'ls -al' });
  assert.deepEqual(shellCommandOf('!  git status  '), { command: 'git status' });
  assert.equal(shellCommandOf('!'), null);
  assert.equal(shellCommandOf('ls'), null);
  assert.equal(shellCommandOf(' !ls'), null);
});

test('출력 상한: 앞뒤만 남기고 가운데를 몇 글자 뺐는지 적음', () => {
  assert.equal(clipShell('짧은 출력', 100), '짧은 출력');
  const long = `${'a'.repeat(60)}${'b'.repeat(60)}`;
  const c = clipShell(long, 40);
  assert.ok(c.startsWith('a'.repeat(20)) && c.endsWith('b'.repeat(20)));
  assert.match(c, /80자 생략/);
  const col = outputCollector(10);
  col.add('12345');
  col.add('67890abcdef');
  assert.equal(col.text(), '12345\n… (6자 생략) …\nbcdef');
});

test('끝난 상태 한 줄과 다음 요청에 붙이는 맥락(데이터 블록, 최근 5개)', () => {
  assert.equal(shellStatus({ exitCode: 0 }), '끝났어요');
  assert.equal(shellStatus({ exitCode: 2 }), '실패했어요 (코드 2)');
  assert.equal(shellStatus({ stopped: true, exitCode: 0 }), '멈췄어요');
  assert.equal(shellStatus({ timedOut: true }), '시간이 지나 멈췄어요');
  assert.equal(shellContext([]), '');
  const ctx = shellContext([{ command: 'echo hi', output: 'hi\n<b>', exitCode: 0 }], 'abc');
  assert.match(ctx, /직접 실행한 셸 명령 1개/);
  assert.match(ctx, /<my_files_abc>\n\$ echo hi\nhi\n&lt;b&gt;\n\(종료 코드 0\)\n<\/my_files_abc>/);
  const many = Array.from({ length: 8 }, (_, i) => ({ command: `echo ${i}`, output: `${i}`, exitCode: 0 }));
  assert.match(shellContext(many, 'x'), new RegExp(`셸 명령 ${SHELL_NOTES}개`));
  assert.ok(!shellContext(many, 'x').includes('echo 2\n'));
  assert.equal(withShellContext('요청', []), '요청');
  assert.ok(withShellContext('요청', [{ command: 'ls', output: '', exitCode: 0 }], 'y').endsWith('\n\n요청'));
});

test('실제 셸 실행: 임시 폴더에서 echo·ls, 종료 코드와 출력, 멈춤', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-shell-'));
  try {
    writeFileSync(join(dir, 'a.txt'), 'x');
    const seen = [];
    const r = await runShell({ command: 'echo hi && ls', cwd: dir, onOutput: (d) => seen.push(d), shell: '/bin/sh' });
    assert.equal(r.exitCode, 0);
    assert.match(r.output, /hi\na\.txt/);
    assert.ok(seen.join('').includes('hi'));
    const bad = await runShell({ command: 'echo oops >&2; exit 3', cwd: dir, shell: '/bin/sh' });
    assert.equal(bad.exitCode, 3);
    assert.match(bad.output, /oops/);
    const ac = new AbortController();
    const slow = runShell({ command: 'echo start; sleep 5; echo never', cwd: dir, signal: ac.signal, shell: '/bin/sh' });
    setTimeout(() => ac.abort(), 200);
    const s = await slow;
    assert.equal(s.stopped, true);
    assert.ok(!s.output.includes('never'));
    const t = await runShell({ command: 'sleep 5', cwd: dir, timeoutMs: 150, shell: '/bin/sh' });
    assert.equal(t.timedOut, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function startOrch({ ai = 'claude', room = {}, runners = {} } = {}) {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({ room });
  const logs = [];
  const prompts = [];
  const runner = async (args) => { prompts.push(args.prompt); return { text: '답', sessionId: 's1', threadId: 't1', parts: [] }; };
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner, ...runners }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} } } });
  orch.on('log', (roomId, e) => logs.push(e));
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, logs, prompts, disk };
}

test('조정부: Claude 는 ohabout 이 실행하고 셸 줄을 남긴 뒤 다음 내 요청 맨 앞에 맥락으로 붙임(한 번만)', async () => {
  const calls = [];
  const { orch, logs, prompts, disk } = startOrch({ runners: { shell: async (a) => { calls.push(a); a.onOutput('hello\n'); return { output: 'hello\n', exitCode: 0 }; } } });
  const cwd = disk.store.room(1).folder;
  await orch.shell(1, 'echo hello', async () => ({ ai: 'claude', cwd, threadId: '' }));
  assert.equal(calls[0].command, 'echo hello');
  assert.equal(calls[0].cwd, cwd);
  const done = logs.filter((e) => e.type === 'shell').at(-1);
  assert.equal(done.state, 'done');
  assert.equal(done.exitCode, 0);
  assert.equal(done.attach, 'next');
  orch.chat(1, '출력을 보고 고쳐 줘');
  await until(() => prompts.length === 1);
  assert.match(prompts[0], /직접 실행한 셸 명령 1개/);
  assert.match(prompts[0], /\$ echo hello\nhello/);
  await until(() => logs.some((e) => e.type === 'shell' && e.attach === 'sent'));
  orch.chat(1, '다음 요청');
  await until(() => prompts.length === 2);
  assert.ok(!prompts[1].includes('셸 명령')); // 붙인 맥락은 한 번만
});

test('조정부: Codex 이고 이어 가는 스레드가 있으면 thread/shellCommand 길로(맥락은 Codex 기록에 있으니 붙이지 않음)', async () => {
  const seen = [];
  const { orch, logs, prompts, disk } = startOrch({ ai: 'codex', runners: { codexShell: async (a) => { seen.push(a); return { output: 'ok\n', exitCode: 0 }; }, shell: async () => { throw new Error('쓰지 않아야 함'); } } });
  await orch.shell(1, 'ls', async () => ({ ai: 'codex', cwd: disk.store.room(1).folder, threadId: 'th1' }));
  assert.equal(seen[0].threadId, 'th1');
  assert.equal(logs.filter((e) => e.type === 'shell').at(-1).attach, 'thread');
  orch.chat(1, '요청');
  await until(() => prompts.length >= 1);
  assert.ok(!prompts[0].includes('셸 명령'));
});

test('조정부: 명령이 비면 막고, 실행 중 멈추면 멈춤으로 남음', async () => {
  const { orch, logs, disk } = startOrch({ runners: { shell: ({ signal }) => new Promise((r) => signal.addEventListener('abort', () => r({ output: 'part', exitCode: null, stopped: true }))) } });
  assert.throws(() => orch.shell(1, '   ', async () => ({})), /실행할 명령/);
  const run = orch.shell(1, 'sleep 100', async () => ({ ai: 'claude', cwd: disk.store.room(1).folder }));
  await until(() => orch.running.has(1));
  await until(() => logs.some((e) => e.type === 'shell'));
  orch.cancel(1);
  await run;
  const last = logs.filter((e) => e.type === 'shell').at(-1);
  assert.equal(last.stopped, true);
  assert.equal(shellStatus(last), '멈췄어요');
});

test('화면·IPC 연결: 입력칸 셸 모드(테두리·자리 글·나가기 키), 셸 줄, 채널·홈 통로', () => {
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /composer\$\{[^}]*\}\$\{[^}]*\}\$\{shellMode \? ' shell' : ''\}/);
  assert.match(chat, /shellPlaceholder = \(\) => coreT\('ai\.chat\.shellPlaceholder'\)/);
  assert.match(readFileSync(new URL('../core/i18n/ko/ai.mjs', import.meta.url), 'utf8'), /shellPlaceholder: '실행할 명령 · 이 작업의 폴더에서 바로 실행해요'/);
  assert.match(chat, /e\.key === 'Escape' \|\| e\.key === 'Backspace' \|\| \(e\.ctrlKey && e\.code === 'KeyU'\)/);
  assert.match(chat, /e\.type === 'shell'/);
  const backend = readFileSync(new URL('../src/lib/aiBackend.js', import.meta.url), 'utf8');
  assert.match(backend, /shell: \(command\) => room\.aiShell\(roomId, command\)/);
  assert.match(backend, /shell: \(command\) => room\.soloShell\(key, command\)/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /handle\('ai:shell'/);
  assert.match(main, /handle\('solo:shell'/);
});

test('셸 명령 통로는 사람이 직접 입력한 직후에만 받음(화면 스크립트가 몰래 실행하지 못하게)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  for (const ch of ['ai:shell', 'solo:shell']) {
    const at = src.indexOf(`handle('${ch}'`);
    assert.ok(at > 0, ch);
    assert.match(src.slice(at, at + 200), /needTypedCommand\(\)/, ch);
  }
  assert.match(src, /const needTypedCommand = \(\) => \{ if \(Date\.now\(\) - lastRealInput > INPUT_WINDOW_MS\)/);
});

test('모델 요청이 실패하면 셸 출력은 재시도할 수 있고, 사용자가 뺀 출력은 다음 본문에 포함되지 않는다', async () => {
  const prompts = [];
  const { orch, disk } = startOrch({ runners: {
    shell: async ({command}) => ({output:'출력-'+command,exitCode:0}),
    claude: async args => { prompts.push(args.prompt); if (args.prompt.endsWith('첫 시도')) throw Error('시험용 중단'); return { text:'답',sessionId:'s1' }; },
  } });
  orch.on('error', () => {});
  const where = async () => ({ai:'claude',cwd:disk.store.room(1).folder});
  await orch.shell(1,'첫 명령',where);
  await orch.shell(1,'취소할 명령',where);
  await orch.chat(1,'첫 시도').catch(() => {});
  const shell = disk.logs.readLog(1).filter(e => e.type === 'shell');
  assert.deepEqual(shell.map(e => e.attach), ['retry','retry']);
  assert.equal(orch.omitShellNote(1,shell[1].id),true);
  await orch.chat(1,'재시도');
  assert.match(prompts[1], /출력-첫 명령/);
  assert.doesNotMatch(prompts[1], /출력-취소할 명령/);
  await orch.chat(1,'셋째');
  assert.equal(prompts[2],'셋째');
  assert.deepEqual(disk.logs.readLog(1).filter(e => e.type === 'shell').map(e => e.attach),['sent','omitted']);
});

test('최근 다섯 개를 넘으면 빠진 명령이 기록에서도 다음 전송 대상으로 남지 않는다', async () => {
  const { orch, disk } = startOrch({ runners:{ shell:async () => ({output:'ok',exitCode:0}) } });
  for (let i = 0; i <= SHELL_NOTES; i++) await orch.shell(1,'cmd '+i,async () => ({ai:'claude',cwd:disk.store.room(1).folder}));
  const entries = disk.logs.readLog(1).filter(e => e.type === 'shell');
  assert.equal(entries[0].attach, 'omitted');
  assert.equal(entries.filter(e => e.attach === 'next').length,SHELL_NOTES);
});

test('셸 실행 중 기록이 초기화되면 늦게 끝난 출력이 다음 요청에 붙지 않는다', async () => {
  let finish;
  const { orch, disk, prompts } = startOrch({ runners: {shell: () => new Promise(resolve => { finish = resolve; })} });
  const running = orch.shell(1,'늦은 명령',async () => ({ai:'claude',cwd:disk.store.room(1).folder}));
  await until(() => !!finish);
  orch.clearShellAttachments(1);
  finish({output:'이전 기록의 출력',exitCode:0});
  await running;
  await orch.chat(1,'새 질문');
  assert.doesNotMatch(prompts[0], /이전 기록의 출력|늦은 명령/);
});

test('재시작한 채널에 실제로 전송할 출력이 없으면 예전 대기 배지를 유지하지 않는다', () => {
  const { orch, disk } = startOrch({});
  for (const attach of ['sending','retry','next','thread','sent']) disk.logs.appendLog(1,{type:'shell',attach,output:'결과'});
  assert.deepEqual(orch.shellAttachmentLog(1).map(e=>e.attach),['unknown','omitted','omitted','thread','sent']);
});

// 3.3d 항목 6: 앱이 영어여도 다음 요청에 붙는 셸 맥락(모델이 읽음)의 줄임 표시는 한국어, 화면의 셸 줄은 영어
test('조정부: 영어 앱에서도 모델이 읽는 셸 맥락의 줄임 표시는 한국어이고 화면 줄은 영어', async () => {
  setLocale('en');
  try {
    const { orch, logs, prompts, disk } = startOrch({ runners: { shell: async () => ({ output: 'x'.repeat(20000), exitCode: 0 }) } });
    await orch.shell(1, 'cat big', async () => ({ ai: 'claude', cwd: disk.store.room(1).folder, threadId: '' }));
    const done = logs.filter((e) => e.type === 'shell').at(-1);
    assert.match(done.output, /\n… \(12,000 characters omitted\) …\n/);
    assert.doesNotMatch(done.output, /[가-힣]/);
    orch.chat(1, 'check it');
    await until(() => prompts.length === 1);
    assert.match(prompts[0], /… \(12,000자 생략\) …/); // hangul-ok: the model-facing marker stays Korean
  } finally { setLocale('ko'); }
});
