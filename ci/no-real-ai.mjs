// 시험이 이 컴퓨터에 설치된 진짜 AI 프로그램(claude·codex 와 다른 에이전트)을 띄우지 못하게 막습니다.
// test-tmpdir.mjs 가 불러오므로 모든 node --test 실행이 거칩니다. 진짜를 띄우면 내 계정의 사용량을 쓰고 내 설정·기록에 닿고, 컴퓨터마다 결과가 달라집니다.
// 막히면 그 자리에서 던지고, 앱 코드가 그 오류를 삼켜도 도는 시험이 떨어지고 시험 파일도 실패(종료 코드 1)로 끝납니다.
// 고치는 법: 가짜를 넘깁니다(runners·codexApi·codexOwn·ownAccess·spawnAgent·setLocation 등). 임시 폴더에 만든 가짜 실행 파일은 이름이 codex 여도 됩니다.
import childProcess from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, delimiter, isAbsolute, join, resolve, sep } from 'node:path';

// 진짜 프로그램이 꼭 필요한 시험 파일(저장소 뿌리에서 본 경로)과 그때만 되는 첫 인자. 까닭을 함께 적습니다.
export const NEEDS_REAL = new Map([
  ['app/test/security.test.mjs', ['sandbox']], // M5: 앱이 만든 권한을 Codex 의 샌드박스가 실제로 막는지(`codex sandbox` 는 AI 에게 묻지 않고 로컬 명령만 돌림, 설정 폴더도 임시)
]);

// app/electron/agentPlatforms.mjs 의 cmd·aliases 전부와 같아야 합니다(app/test/noRealAi.test.mjs 가 견줌). 서버 시험도 거치는 파일이라 앱 코드를 읽지 않습니다.
export const AI_PROGRAMS = new Set(('claude codex cursor-agent copilot gemini agy grok opencode opencode2 qwen kimi kimi-code droid kiro-cli goose auggie cline kilo hermes devin '
  + 'codebuddy cbc mimo omp amp aider crush cn vibe mistral-vibe acli pi openclaude qodercli qoder qoderclicn qodercn traecli codebuff freebuff command-code autohand ante muse '
  + 'zcode dsh-tui dst prime-agent openclaw jcode').split(' '));
// 이름이 다른 실제 파일(버전 이름의 실행 파일, node 로 도는 시작 파일)
const AI_FILE = /\/(?:claude\/versions\/[^/]+|@anthropic-ai\/claude-[^/]+\/.+|@openai\/codex[^/]*\/.+)$/;
// 다른 프로그램을 대신 띄우는 것: 인자에 적힌 실행 파일도 봅니다.
const WRAPPERS = new Set(['sandbox-exec', 'env', 'script', 'nohup', 'arch', 'node', 'python3', 'sh', 'bash', 'zsh']);
const SHELLS = new Set(['sh', 'bash', 'zsh']);

const real = (p) => { try { return realpathSync(p); } catch { return p; } };
const temps = [...new Set([tmpdir(), real(tmpdir())])].map((d) => (d.endsWith(sep) ? d : d + sep));
const inTemp = (p) => temps.some((d) => p.startsWith(d));

/** 실행할 이름을 PATH 에서 찾은 경로. 없으면 ''(띄우면 어차피 ENOENT) */
function whereIs(file, { cwd, env } = {}) {
  const name = String(file || '');
  const list = name.includes('/') ? [isAbsolute(name) ? name : resolve(String(cwd || '.'), name)] : String((env || process.env).PATH || '').split(delimiter).map((d) => join(d || '.', name));
  return list.find((p) => { try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; } }) || '';
}

/** 진짜 AI 프로그램이면 그 경로, 아니면 '' */
function realAi(file, opts) {
  const name = String(file || '');
  if (!AI_PROGRAMS.has(basename(name)) && !name.includes('/')) return '';
  const path = whereIs(name, opts);
  return path ? [path, real(path)].find((p) => !inTemp(p) && (AI_PROGRAMS.has(basename(p)) || AI_FILE.test(p))) || '' : '';
}

/** 이 실행이 띄우는 진짜 AI 프로그램의 경로, 없으면 '' */
export function realAiIn(file, args = [], opts = {}) {
  const hit = realAi(file, opts);
  if (hit || !WRAPPERS.has(basename(String(file || '')))) return hit;
  for (const [i, a] of args.entries()) {
    const text = String(a);
    if (isAbsolute(text) && !/\s/.test(text)) { const p = realAi(text, opts); if (p) return p; }
    // 셸 글: 명령 자리(맨 앞, ; & | ( 뒤)에 적힌 것만. `command -v codex` 처럼 찾기만 하는 것은 띄우지 않음
    if (!SHELLS.has(basename(String(file))) || !/^-\w*c$/.test(String(args[i - 1]))) continue;
    for (const m of text.matchAll(/(?:^|[;&|(\n])\s*(?:exec\s+)?["']?([^\s"';&|()]+)/g)) { const p = realAi(m[1], opts); if (p) return p; }
  }
  return '';
}

const allowed = [...NEEDS_REAL].find(([f]) => String(process.argv[1] || '').endsWith(`/${f}`))?.[1] || [];
let caught = false;
function guard(file, args, opts) {
  const path = allowed.includes(args?.[0]) ? '' : realAiIn(file, args || [], opts || {});
  if (!path) return;
  const e = new Error(`시험이 진짜 AI 프로그램을 띄우려 했어요: ${path}\n가짜를 넘겨 주세요(ci/no-real-ai.mjs).`);
  e.code = 'ERR_REAL_AI';
  if (!caught) process.stderr.write(`${e.stack}\n`);
  caught = true;
  process.exitCode = 1;
  setImmediate(() => { throw e; }); // 앱 코드가 아래 오류를 삼켜도 도는 시험이 떨어지게
  throw e;
}
process.on('exit', () => { if (caught) process.exitCode = 1; });

// 시험이 `node --input-type=module -e` 로 따로 띄우는 확인용 프로세스에도 같은 장치를 넣습니다.
const withGuard = (file, args) => (Array.isArray(args) && file === process.execPath && args.includes('--input-type=module') && !args.includes(import.meta.url) ? ['--import', import.meta.url, ...args] : args);

// spawn·execFile·exec·fork 는 모두 이 한곳을 지나고, 기다리는 셋은 따로 지나요.
const start = childProcess.ChildProcess.prototype.spawn;
childProcess.ChildProcess.prototype.spawn = function spawn(o) {
  const env = o?.envPairs ? Object.fromEntries(o.envPairs.map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; })) : undefined;
  guard(o?.file, (o?.args || []).slice(1), { cwd: o?.cwd, env });
  return start.call(this, o);
};
for (const name of ['spawn', 'execFile', 'spawnSync', 'execFileSync']) {
  const run = childProcess[name];
  const wrapped = function (file, args, ...rest) {
    if (name.endsWith('Sync')) guard(file, Array.isArray(args) ? args : [], (Array.isArray(args) ? rest[0] : args) || {});
    return run.call(this, file, withGuard(file, args), ...rest);
  };
  Object.defineProperties(wrapped, Object.getOwnPropertyDescriptors(run)); // util.promisify 가 보는 표지까지 그대로
  childProcess[name] = wrapped;
}
const execSync = childProcess.execSync;
childProcess.execSync = function (command, opts) { guard('/bin/sh', ['-c', command], opts); return execSync.call(this, command, opts); };
syncBuiltinESMExports();
