// 세션 정보 칸: 구획별 자료 변환(순수 함수), git 결과 해석, 지원하지 않는 플랫폼 처리, 작업 상태 조각, 메인 통로의 경계
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { readKoSource as readFileSync } from './koSource.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changesOf, connectorsOf, contextOf, elapsed, envOf, filesOf, folderLines, infoPaneMode, outputsOf, readFolds, readInfoOpen, sectionSupport, shortPath, showsFiles, tasksOf, writeFolds, writeInfoOpen } from '../src/lib/sessionInfo.js';
import { changedOf, gitInfo, summarizeChanges, untrackedOf } from '../electron/gitInfo.mjs';
import { liveFeed } from '../electron/ai/feed.mjs';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

test('컨텍스트: 가장 최근 답의 usage(대화 길이 비율·토큰), 모르면 null', () => {
  assert.equal(contextOf([]), null);
  assert.equal(contextOf([{ type: 'ai', usage: { used: 5, window: 0 } }]), null);
  const c = contextOf([{ type: 'ai', usage: { used: 10000, window: 200000 } }, { type: 'me' }, { type: 'ai', usage: { used: 78400, window: 200000, input: 1200, output: 340, cost: 0.012 } }]);
  assert.deepEqual([c.pct, c.used, c.window, c.tone], [39, 78400, 200000, '']);
  assert.match(c.line, /입력 1,200 · 출력 340/);
  assert.equal(contextOf([{ type: 'ai', usage: { used: 185000, window: 200000 } }]).tone, 'danger');
});

test('커넥터: "/" 목록의 MCP 서버만, 연결이 안 된 것을 앞에', () => {
  const l = connectorsOf([{ kind: 'command', name: 'review' }, { kind: 'server', name: 'github', status: 'connected', desc: '연결됨' }, { kind: 'server', name: 'jira', status: 'needs-auth', desc: '로그인 필요' }]);
  assert.deepEqual(l.map((x) => [x.name, x.bad]), [['jira', true], ['github', false]]);
  assert.deepEqual(connectorsOf(null), []);
});

test('결과물: 고친 파일·만든 파일을 최근 것부터 한 번씩(보조 AI 의 것·숨긴 파일 빼고), 진행 중인 것도', () => {
  const entries = [
    { type: 'ai', parts: [{ kind: 'diff', file: 'a.js', path: '/w/src/a.js', added: 2, removed: 1 }, { kind: 'diff', file: 'x.js', path: '/w/x.js', sub: true }] },
    { type: 'ai', parts: [{ kind: 'diff', file: 'b.md', path: '/w/b.md', added: 1, removed: 0, created: true }], changed: [{ kind: 'diff', file: 'src/a.js', path: '/w/src/a.js', added: 0, removed: 0, scanned: true }, { kind: 'diff', file: '.env', path: '/w/.env', hidden: true }] },
  ];
  const live = { parts: [{ kind: 'diff', file: 'c.ts', path: '/w/c.ts', added: 5, removed: 0 }] };
  const o = outputsOf(entries, live);
  assert.deepEqual(o.map((f) => [f.file, f.dir, f.created, f.added]), [['c.ts', 'w', false, 5], ['a.js', 'src', false, 2], ['b.md', 'w', true, 1]]);
});

test('백그라운드 작업: 보조 AI·백그라운드 명령, 실행부가 알려 준 상태와 경과 시간, 끝난 것은 따로', () => {
  const now = 1_000_000;
  const parts = [
    { id: 'a1', kind: 'tool', group: 'agent', target: '원인 조사', status: 'running', startedAt: now - 42e3, task: { id: 't1', state: 'running' }, note: '테스트를 돌려요' },
    { id: 'b1', kind: 'tool', group: 'command', bg: true, target: '개발 서버', status: 'done', startedAt: now - 95e3, task: { id: 't2', state: 'running' } },
    { id: 'b2', kind: 'tool', group: 'command', bg: true, target: '빌드', status: 'done', startedAt: now - 10e3 }, // 상태를 모르는 백그라운드 명령은 도는 것으로 보지 않음
    { id: 'b3', kind: 'tool', group: 'command', bg: true, target: '감시', status: 'done', startedAt: now - 60e3, task: { id: 't3', state: 'stopped', endedAt: now - 30e3 } },
    { id: 'c1', kind: 'tool', group: 'command', target: '보통 명령', status: 'done' },
  ];
  const t = tasksOf([], { parts }, now);
  assert.deepEqual(t.running.map((x) => [x.id, x.kind, x.ms, x.taskId]), [['a1', 'agent', 42e3, 't1'], ['b1', 'shell', 95e3, 't2']]);
  assert.deepEqual(t.ended.map((x) => [x.id, x.state, x.ms]), [['b3', 'stopped', 30e3], ['b2', 'completed', 0]]);
  assert.equal(t.running[0].note, '테스트를 돌려요');
  assert.deepEqual(['12초', '3분 4초', '1시간 2분'], [elapsed(12e3), elapsed(184e3), elapsed(3720e3)]);
  // 지원하지 않는 플랫폼: Codex 는 보조 AI 만(백그라운드 명령은 알려 주지 않음)
  assert.equal(sectionSupport('claude').tasks, 'full');
  assert.equal(sectionSupport('codex').tasks, 'agents');
});

test('작업 상태 조각: Claude 실행부의 task_started·task_notification 을 그 도구 칸에 붙이고 백그라운드 명령에 bg 표시', () => {
  let t = 100;
  const got = [];
  const feed = liveFeed((p) => got.push(p), { now: () => t });
  feed.tool('u1', { tool: 'Bash', label: '명령 실행', target: 'npm run dev', group: 'command', bg: true });
  feed.task('u1', { id: 'task-1', state: 'running' });
  t = 900;
  feed.task('u1', { id: 'task-1', state: 'stopped' });
  const p = feed.parts().find((x) => x.id === 'u1');
  assert.deepEqual([p.bg, p.startedAt, p.task], [true, 100, { id: 'task-1', state: 'stopped', endedAt: 900 }]);
  feed.task('없음', { state: 'running' }); // 모르는 칸은 그대로
  const claude = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(claude, /bg: name === 'Bash' && input\.run_in_background === true/);
  assert.match(claude, /msg\.subtype === 'task_started' && msg\.tool_use_id\) feed\.task\(/);
  assert.match(claude, /stopTask: async \(taskId\) => \{ if \(!q\?\.stopTask\) return false; await q\.stopTask\(String\(taskId\)\); return true; \}/);
});

test('git 결과 해석: numstat(이름 바꾸기·바이너리), 새 파일, 합계와 상한', () => {
  const ns = changedOf('3\t0\tREADME.md\0' + '10\t2\t\0src/old/a.js\0src/new/a.js\0-\t-\tlogo.png\0' + '1\t1\t\0old.txt\0new.txt\0쓰레기 줄\0');
  assert.deepEqual(ns, [{ path: 'README.md', added: 3, removed: 0 }, { path: 'src/new/a.js', added: 10, removed: 2 }, { path: 'logo.png', added: 0, removed: 0, binary: true }, { path: 'new.txt', added: 1, removed: 1 }]);
  assert.deepEqual(untrackedOf(' M a\0?? notes.txt\0R  새.md\0?? 옛.md\0?? 한글 "파일".md\0'), ['notes.txt', '한글 "파일".md']);
  const s = summarizeChanges(ns, ['notes.txt', 'README.md'], 3);
  assert.deepEqual([s.added, s.removed, s.files.length, s.more], [14, 3, 3, 2]);
});

test('git 정보: 저장소가 아니면 null, 커밋이 없으면 스테이지·작업 트리로, 실제 임시 저장소에서 브랜치와 변경', async () => {
  assert.equal(await gitInfo('/x', { run: async () => null }), null);
  assert.equal(await gitInfo(''), null);
  const calls = [];
  // 필터 끄기는 보호 환경(세 번째 인자의 env)으로 가요(gitInfo.mjs·workspaceGit.mjs guardEnv). 하위 명령만 보고 답해요.
  const fake = async (dir, args) => { calls.push(args.join(' ')); if (args[0] === 'config') return 'filter.lfs.clean\0'; if (args[0] === 'rev-parse') return args[1] === '--is-inside-work-tree' ? 'true\n' : 'HEAD\n'; if (args.includes('HEAD')) return null; if (args.includes('--cached')) return '2\t0\ta.txt\0'; if (args[0] === 'status') return '?? b.txt\0'; return ''; };
  const r = await gitInfo('/repo', { run: fake });
  assert.deepEqual([r.branch, r.added, r.files.map((f) => f.path)], ['', 2, ['a.txt', 'b.txt']]);
  assert.ok(calls.every((c) => !/push|commit|checkout|reset|add /.test(c) && (!/^config /.test(c) || c === 'config --list -z --name-only')), '읽기 명령만(설정은 이름 목록 읽기만)');
  // 실제 git(설치돼 있을 때)
  let ok = true;
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); } catch { ok = false; }
  if (!ok) return;
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-git-'));
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
  g('init', '-q', '-b', 'feat/x');
  writeFileSync(join(dir, 'a.md'), 'one\n');
  g('add', '-A');
  g('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '-m', 'init');
  writeFileSync(join(dir, 'a.md'), 'one\ntwo\nthree\n');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'n.js'), 'x\n');
  const real = await gitInfo(dir);
  assert.deepEqual([real.branch, real.added, real.removed, real.files.map((f) => f.path)], ['feat/x', 2, 0, ['a.md', 'src/n.js']]);
});

test('git 정보: 한글·빈칸·따옴표가 든 이름을 그대로 읽어요(실제 git, 커밋 전 저장소, MA5c-01)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-git-'));
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
  try { g('init', '-q'); } catch { return; } // git 이 없음
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', '새 이름.js'), 'x\ny\n');
  g('add', '-A');
  writeFileSync(join(dir, 'src', '새 이름.js'), 'x\ny\nz\n');
  writeFileSync(join(dir, 'src', '"따옴표" 메모.md'), 'x\n');
  const r = await gitInfo(dir);
  assert.deepEqual(r.files.map((f) => [f.path.normalize('NFC'), f.added, !!f.untracked]), [['src/새 이름.js', 3, false], ['src/"따옴표" 메모.md', 0, true]], '스테이지와 그 뒤의 변경은 한 줄로');
});

test('칸 열림·구획 접힘은 이 Mac 에 기억, 좁으면 겹쳐 뜸', () => {
  const s = mem();
  assert.equal(readInfoOpen(s), false);
  writeInfoOpen(s, true);
  assert.equal(readInfoOpen(s), true);
  writeFolds(s, new Set(['connectors', 'tasks', '이상한 값']));
  assert.deepEqual([...readFolds(s)], ['connectors', 'tasks']);
  assert.equal(infoPaneMode(1200, 300), 'dock');
  assert.equal(infoPaneMode(900, 300), 'overlay');
  assert.equal(infoPaneMode(800, 0), 'dock');
  assert.deepEqual(changesOf([{ name: 'a', path: '/a', git: null }, { name: 'b', path: '/b', git: { branch: 'main', added: 1, removed: 2, files: [], more: 0 } }]).map((c) => c.name), ['b']);
  assert.deepEqual(envOf([{ name: 'a', path: '/a', git: null }]), [{ name: 'a', path: '/a', branch: '', repo: false }]);
});

test('메인 통로·화면: git 정보는 메인이 그 세션·채널의 폴더로만, 작업 멈추기는 번호 모양만, 머리 줄의 ⋯ 대신 토글 단추', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const solo = main.slice(main.indexOf("handle('solo:gitInfo'")).split('\nhandle(')[0];
  assert.match(solo, /needUser\(\)/);
  assert.match(solo, /orchestrator\.solo\.fileContext\(soloNo\(rawKey\)\)/);
  const room = main.slice(main.indexOf("handle('ai:gitInfo'")).split('\nhandle(')[0];
  assert.match(room, /orchestrator\.folderState\(roomId\) !== 'ok'/);
  assert.match(main, /const taskNo = \(raw\) => \{ const s = String\(raw \?\? ''\); if \(!\/\^\[\\w\.-\]\{1,120\}\$\/\.test\(s\)\)/);
  assert.match(readFileSync(new URL('../electron/menuTemplate.mjs', import.meta.url), 'utf8'), /\{ label: '정보 칸 열기·닫기', accelerator: 'CmdOrCtrl\+I', click: command\('sessionInfo'\) \}/);
  const git = readFileSync(new URL('../electron/gitInfo.mjs', import.meta.url), 'utf8');
  for (const want of ['guardEnv', '--no-ext-diff', '--no-textconv', 'timeout']) assert.ok(git.includes(want), want);
  const home = readFileSync(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  const view = home.slice(home.indexOf('function SoloView('), home.indexOf('// ---------- 홈'));
  assert.ok(!/label="대화 메뉴"/.test(view), '대화 머리 줄의 ⋯ 메뉴는 없앰(세션 이름을 누르면 같은 메뉴)');
  assert.match(view, /\{!infoOpen && <InfoToggle open=\{false\} onToggle=\{toggleInfo\} \/>\}/);
  assert.match(view, /toggle=\{<InfoToggle open onToggle=\{closeInfo\} \/>\}/);
  const info = readFileSync(new URL('../src/components/SessionInfo.jsx', import.meta.url), 'utf8');
  assert.match(info, /aria-pressed=\{open\} active=\{open\}/);
  // 세션 정보 칸(SessionInfo) 안에는 닫기를 두지 않습니다. 같은 파일의 채널 /tasks 칸(TasksPanel)은 입력칸 위 칸이라 닫기가 있음.
  const pane = info.slice(info.indexOf('export default function SessionInfo('), info.indexOf('function useTasks('));
  assert.ok(pane.length > 100 && !/label="닫기"/.test(pane), '칸 안에 따로 닫기를 두지 않고 토글 단추로 접음');
});

test('작업 정보: 에이전트·모델·추론 강도가 맨 위 한 줄이고, 누르면 입력칸과 같은 메뉴가 열림(확정 시안 20)', () => {
  const src = readFileSync(new URL('../src/components/SessionInfo.jsx', import.meta.url), 'utf8');
  assert.match(src, /const modelLine = \[providerLabel, chips\?\.model \|\| model, chips\?\.effort\]\.filter\(Boolean\)\.join\(' · '\);/);
  assert.match(src, /onClick=\{chips \? \(\) => openChipMenu\(api\.key, 'model'\) : undefined\}>\{modelLine\}/);
  assert.match(src, /openChipMenu\(api\.key, 'mode'\)\}>\{chips\.mode\}/);
});

test('작업 정보의 바뀐 파일: 이 대화가 고친 것과 git 이 아는 것을 합쳐 같은 파일은 한 번만, 줄 수는 git 것', () => {
  const outputs = [{ path: '/w/shop/src/cart.js', file: 'cart.js', dir: 'src', added: 2, removed: 1, created: false }, { path: '/tmp/report.md', file: 'report.md', dir: 'tmp', added: 9, removed: 0, created: true }];
  const folders = [{ name: 'shop', path: '/w/shop/', git: { branch: 'main', more: 4, files: [{ path: 'src/cart.js', added: 6, removed: 2 }, { path: 'new.txt', added: 3, removed: 0, untracked: true }] } }, { name: 'plain', path: '/w/plain', git: null }];
  const f = filesOf(outputs, folders);
  assert.deepEqual(f.list.map((x) => [x.file, x.dir, x.added, x.removed, x.created, x.open]), [['cart.js', 'src', 6, 2, false, '/w/shop/src/cart.js'], ['report.md', 'tmp', 9, 0, true, '/tmp/report.md'], ['new.txt', '', 3, 0, true, '']]);
  assert.deepEqual([f.added, f.removed, f.more, f.git], [18, 2, 4, true]);
  assert.deepEqual(filesOf([], null), { list: [], added: 0, removed: 0, more: 0, git: false });
  // 목록에 담지 못한 파일의 줄 수도 합계에 들어가요(개수와 같은 기준, 변경 보기의 제목과 같은 값)
  const cut = filesOf([], [{ name: 'shop', path: '/w/shop', git: { branch: 'main', more: 4, added: 49, removed: 12, files: [{ path: 'a.js', added: 6, removed: 2 }] } }]);
  assert.deepEqual([cut.list.length + cut.more, cut.added, cut.removed], [5, 49, 12]);
  assert.equal(shortPath('/Users/me/work/shop'), '~/work/shop');
});

test('다른 앱에서 만들고 여기서 아직 보내지 않은 작업: 폴더는 이름과 주소를 그대로 보이고, 바뀐 파일은 모르는 동안 묶음째 보이지 않아요(D-24)', () => {
  const cwd = '/Users/me/work/shop';
  assert.equal(folderLines(null, cwd), null, '읽는 중');
  assert.deepEqual(folderLines([], cwd).map((f) => [f.name, f.path, f.branch]), [['shop', cwd, '']], '읽은 작업과 같은 모양(이름 아래 주소)');
  assert.deepEqual(folderLines([], ''), []);
  assert.deepEqual(folderLines([{ name: 'shop', path: cwd, git: { branch: 'main' } }], cwd).map((f) => f.branch), ['main']);
  assert.deepEqual([showsFiles(null, []), showsFiles([], []), showsFiles([], [{ file: 'a.js' }]), showsFiles([{ name: 'shop', path: cwd, git: null }], [])], [true, false, true, true]);
  const home = readFileSync(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.match(home, /gitSeen\?\.skey === skey && gitSeen\.folders\.length \? gitBranchOf/, '폴더를 읽지 못했으면 머리 줄의 가지 이름을 지우지 않음');
});
