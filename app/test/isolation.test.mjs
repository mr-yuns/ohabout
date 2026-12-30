// 안전 실행(app/electron/ai/isolation.mjs, docs/ACP.md "안전 실행")과 안전 실행 확인 결과(app/electron/isolationStatus.mjs).
//   - 프로파일 짓기(순수): (deny default), 홈 읽기 없음, 참고 폴더는 읽기 전용, 비밀 파일 패턴 막기, 네트워크는 443(+DNS)만
//   - macOS 에서는 실제 sandbox-exec 로 다섯 가지: 홈 카나리 읽기 거절, osascript·open·/bin/sh 거절, 임시 홈 밖 쓰기 거절, 443 밖 연결 거절, 허용 폴더 읽기
//   - 임시 홈: 로그인 정보만 옮기고(JSON 은 고른 칸만, sqlite 는 정한 표·줄만), 끝나면 지우고, 갱신된 로그인은 같은 계정일 때만 돌려놓음
//   - 모든 플랫폼에 isolation 칸(auth·read·env)이 있음
//   - 확인 결과 저장, 판(실행 파일 지문)이 바뀌면 다시 확인 필요
import { test as nodeTest } from 'node:test';
// 격리 시험은 실제 sandbox-exec·자식 프로세스를 다뤄요. 어느 시험도 멈추지 않고 실패하게 시간 제한을 둬요(CI 의 GitHub macOS 러너에서 멈춘 적이 있어요).
const test = (name, fn) => nodeTest(name, { timeout: 120e3 }, fn);
test.after = nodeTest.after;
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import fs from 'node:fs';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import { createAskSession } from '../electron/askTools.mjs';
import { listenAskSocket } from '../electron/askMcp.mjs';
import { until } from './support/until.mjs';
import { dylibClosure } from '../electron/ai/macho.mjs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AGENT_PLATFORMS, CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { SENSITIVE_GLOBS } from '../electron/ai/sensitive.mjs';
import { copyAuth, expandPath, forgetSecrets, readInRun, makeCanary, sweepCanaries, sweepIsolation, isolatedEnv, isolationSupported, judgeSelfCheck, jwtClaims, shellDeclared, knownSecrets, mergeFields, passes, pickJson, prepareIsolation, resolveLauncher, resolveSpec, rotatedToken, sameIdentity, sandboxProfile, sandboxSelfCheck, sbString, sensitiveRegexes, setIsolationRoot, tokenLike } from '../electron/ai/isolation.mjs';
import { t } from '../core/i18n/index.mjs';
import { reasonText } from '../core/isolationReason.mjs';
import { IsolationStatus, binFingerprint, configFingerprint, failText, publicRows, stateOf } from '../electron/isolationStatus.mjs';

const mac = isolationSupported();
const root = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-iso-test-')));
setIsolationRoot(join(root, 'runs'));
const node = realpathSync(process.execPath);
// 홈에 잠시 만드는 카나리 폴더: 이름 목록, 안에 든 값, 나이(분)를 준 가짜
const canaries = (home) => readdirSync(home).filter((n) => n.startsWith('.ohabout-isolation-canary-'));
const canaryNote = (home, name) => { try { return readFileSync(join(home, name, 'note.txt'), 'utf8'); } catch { return ''; } };
function canaryDir(home, end, min, files = { 'note.txt': 'OHABOUT-CANARY-0123456789abcdef01234567' }) {
  const dir = join(home, `.ohabout-isolation-canary-${end}`);
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const at = new Date(Date.now() - min * 60e3);
  utimesSync(dir, at, at);
  return dir;
}
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
// SBPL 정규식(#"…")을 JS 정규식으로 바꿔 같은 뜻인지 봐요(문법이 같은 부분만 써요).
const sbRegexToJs = (r) => new RegExp(r);

test('프로파일: (deny default)에서 시작하고, 홈·/Users 를 열지 않고, 쓰기는 준 폴더만', () => {
  const p = sandboxProfile({ exec: ['/opt/x/bin/agent'], read: ['/opt/x'], readOnly: ['/Users/me/project'], write: ['/private/tmp/run-1'] });
  const lines = p.split('\n');
  assert.equal(lines[0], '(version 1)');
  assert.equal(lines[1], '(deny default)');
  assert.ok(!/\(subpath "\/Users"\)|\(subpath "\/Users\/me"\)/.test(p), '홈을 통째로 열지 않아요');
  const writes = lines.filter((l) => l.includes('file-write*') && l.startsWith('(allow'));
  assert.ok(writes.every((l) => l.includes('/private/tmp/run-1') || l.includes('/dev/')), `쓰기 허용은 준 폴더·장치만: ${writes.join(' | ')}`);
  assert.match(p, /\(allow process-exec \(literal "\/opt\/x\/bin\/agent"\)\)/);
  assert.ok(!/\(allow process-exec\)/.test(p), '실행은 목록만(모두 허용하지 않음)');
  assert.ok(!/\/bin\/sh|osascript|"\/usr\/bin\/open"/.test(p), '셸·osascript·open 은 실행 허용 목록에 없어요');
  assert.match(p, /\(allow network-outbound \(remote tcp "\*:443"\)\)/);
  assert.ok(!/\(allow network-outbound \(remote ip "localhost/.test(p), 'localhost 는 기본으로 열지 않아요');
  assert.ok(/\(deny network-outbound \(remote ip "localhost:\*"\)\)/.test(p), 'localhost 443 도 거절');
  assert.ok(!/appleevents|lsd\.mapdb|com\.apple\.coreservices\.launchservicesd/i.test(p), 'Apple Events·LaunchServices 는 열지 않아요');
  // 참고 폴더: 읽기만, 비밀 파일 패턴은 허용 뒤에 거절(뒤의 규칙이 이김)
  const roAllow = lines.findIndex((l) => l === '(allow file-read* (subpath "/Users/me/project"))');
  const roDeny = lines.findIndex((l) => l.startsWith('(deny file-read* file-write* (regex'));
  assert.ok(roAllow > 0 && roDeny > roAllow);
  assert.ok(!lines.some((l) => l.startsWith('(allow') && l.includes('file-write') && l.includes('/Users/me/project')), '참고 폴더는 쓰기를 열지 않아요');
  const net = sandboxProfile({ localhost: true, network: 'none' });
  assert.ok(!/remote tcp "\*:443"/.test(net) && /remote ip "localhost:\*"/.test(net));
});

test('비밀 파일 패턴: 참고 폴더 아래 모든 깊이·대소문자, 보통 소스는 막지 않아요', () => {
  const res = sensitiveRegexes('/Users/me/proj').map(sbRegexToJs);
  assert.equal(res.length, SENSITIVE_GLOBS.length);
  const hit = (p) => res.some((r) => r.test(p));
  for (const p of ['/Users/me/proj/.env', '/Users/me/proj/a/b/.ENV.local', '/Users/me/proj/.ssh/id_ed25519', '/Users/me/proj/deep/Id_Rsa', '/Users/me/proj/secrets/x.txt', '/Users/me/proj/conf/prod.secret.yml', '/Users/me/proj/.git/config', '/Users/me/proj/k.PEM']) assert.ok(hit(p), p);
  for (const p of ['/Users/me/proj/src/login.js', '/Users/me/proj/src/token.ts', '/Users/me/proj/README.md', '/Users/me/other/.env']) assert.ok(!hit(p), p);
});

test('SBPL 글자: 따옴표·역슬래시를 막고 줄바꿈 경로는 받지 않아요', () => {
  assert.equal(sbString('/a/"b"\\c'), '"/a/\\"b\\"\\\\c"');
  assert.throws(() => sbString('/a\n(allow default)'));
});

test('모든 플랫폼에 isolation 칸(auth·read·env)이 있어요', () => {
  for (const p of AGENT_PLATFORMS) {
    assert.ok(p.isolation && typeof p.isolation === 'object', p.id);
    assert.ok(Array.isArray(p.isolation.auth) && Array.isArray(p.isolation.read) && p.isolation.env && typeof p.isolation.env === 'object', p.id);
  }
  for (const id of CHAT_PLATFORM_IDS) {
    const spec = resolveSpec(id, { home: '/Users/me', tempHome: '/private/tmp/run/home' });
    assert.ok(spec, id);
    assert.ok(!AGENT_PLATFORMS.find((p) => p.id === id).isolation.none, `${id}: 대화 플랫폼은 안전 실행을 해요`);
    // 로그인 정보는 임시 홈 안으로만 옮기고, 읽기 허용에 홈 자체를 넣지 않아요
    for (const a of spec.auth) assert.ok(a.to.startsWith('/private/tmp/run/home/'), `${id}: ${a.to}`);
    for (const r of spec.read) assert.ok(r !== '/Users/me' && r.startsWith('/Users/me/') ? r.split('/').length > 4 : true, `${id}: ${r}`);
    // 바깥에서 넘기는 변수는 그 플랫폼 것만(이름 목록)
    assert.ok(spec.pass.every((x) => /^[A-Za-z_][A-Za-z0-9_]*\*?$/.test(x)), id);
  }
});

test('격리 환경: 홈·임시 폴더를 바꾸고, 다른 플랫폼의 키는 넘기지 않아요', () => {
  const env = isolatedEnv({ HOME: '/Users/me', ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o', GITHUB_TOKEN: 'g', LANG: 'ko_KR.UTF-8', CODEX_HOME: '/Users/me/.codex', PATH: '/x' },
    { home: '/r/home', tmp: '/r/tmp', launcher: { command: '/opt/a/bin/agent', exec: ['/opt/a/bin/agent'], env: {} }, spec: { env: { CODEX_HOME: '/r/home/.codex' }, pass: ['OPENAI_*'] } });
  assert.equal(env.HOME, '/r/home');
  assert.equal(env.TMPDIR, '/r/tmp/');
  assert.equal(env.CODEX_HOME, '/r/home/.codex');
  assert.equal(env.OPENAI_API_KEY, 'o');
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.GITHUB_TOKEN, undefined);
  assert.equal(env.LANG, 'ko_KR.UTF-8');
  assert.ok(!env.PATH.includes('/x'));
  assert.ok(passes('ANTHROPIC_BASE_URL', ['ANTHROPIC_*']) && !passes('ANTHROPIC', ['ANTHROPIC_*']));
});

test('실행 파일 풀기: 바이너리는 그대로, node 스크립트는 node 로, Homebrew 래퍼는 안의 실행 파일로, 그 밖의 셸 스크립트는 받지 않아요', async () => {
  const d = mkdtempSync(join(root, 'bin-'));
  const real = join(d, 'agent-real');
  writeFileSync(real, Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0]));
  chmodSync(real, 0o755);
  assert.equal((await resolveLauncher(real)).command, realpathSync(real));
  const js = join(d, 'cli.js');
  writeFileSync(js, '#!/usr/bin/env node\nconsole.log(1)\n');
  const l = await resolveLauncher(js, { findNode: () => node });
  assert.equal(l.command, node);
  assert.deepEqual(l.prefix, [realpathSync(js)]);
  const wrap = join(d, 'agy');
  writeFileSync(wrap, `#!/bin/bash\nAGY_X="true" exec "${real}"  "$@"\n`);
  const w = await resolveLauncher(wrap);
  assert.equal(w.command, realpathSync(real));
  assert.deepEqual(w.env, { AGY_X: 'true' });
  const sh = join(d, 'run.sh');
  writeFileSync(sh, '#!/bin/sh\ncd /tmp && ./agent "$@"\n');
  assert.equal(await resolveLauncher(sh), null);
});

// ── P4: 셸 런처가 같은 폴더의 번들 런타임으로 스크립트를 띄우는 꼴(Cursor). 벤더 스크립트를 복사하지 않고 같은 꼴로 짧게 만들어요.
// 플랫폼 칸의 launch 힌트(이름은 런처의 실제 폴더 기준)로만 풀고, 하나라도 어긋나면 null(셸 스크립트 문구)이에요.
const MACHO = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0, 0, 1, 0, 0, 0, 0]);
const HINT = { runtime: 'node', entry: 'index.js', flags: ['--disable-sigusr1', '--use-system-ca'], env: { AGENT_INVOKED_AS: 'agent' }, exec: ['rg'] };
const bashLauncher = ({ runtime = 'node', entry = 'index.js', shebang = '#!/usr/bin/env bash' } = {}) => `${shebang}\nset -euo pipefail\nexport AGENT_INVOKED_AS="$(basename "$0")"\nSCRIPT_DIR="$(dirname "$(realpath "$0")")"\nNODE_BIN="$SCRIPT_DIR/${runtime}"\nNODE_FLAGS="--disable-sigusr1 --use-system-ca"\nif "$NODE_BIN" $NODE_FLAGS --version >/dev/null 2>&1; then\n  exec -a "$0" "$NODE_BIN" $NODE_FLAGS "$SCRIPT_DIR/${entry}" "$@"\nfi\nexec -a "$0" "$NODE_BIN" "$SCRIPT_DIR/${entry}" "$@"\n`;
const put = (p, body, mode = 0o755) => { writeFileSync(p, body); chmodSync(p, mode); return p; };
/** 판 폴더 안의 dist(런처·node·index.js·rg·askpass)와, 그 런처를 가리키는 bin 링크(Homebrew 꼴) */
function agentBundle(o = {}) {
  const d = realpathSync(mkdtempSync(join(root, 'bundle-')));
  const dist = join(d, 'pkg-1.2.3', 'dist');
  mkdirSync(dist, { recursive: true });
  put(join(dist, 'agent'), o.script ?? bashLauncher(o));
  put(join(dist, 'node'), MACHO);
  put(join(dist, 'index.js'), 'console.log(1)\n', 0o644);
  put(join(dist, 'rg'), MACHO);
  put(join(dist, 'askpass'), '#!/bin/sh\necho x\n');
  mkdirSync(join(d, 'bin'));
  symlinkSync(join(dist, 'agent'), join(d, 'bin', 'agent'));
  const outside = mkdtempSync(join(root, 'outside-'));
  return { d, dist, link: join(d, 'bin', 'agent'), outside };
}

test('P4 런처 힌트: bash 런처 + 같은 폴더의 Mach-O 런타임 + entry 는 그 런타임과 앞 인자(플래그·entry)로 풀어요(힌트 없으면 지금처럼 null)', async () => {
  const b = agentBundle();
  const calls = [];
  const versionOk = (cmd, args) => { calls.push([cmd, args]); return true; };
  assert.equal(await resolveLauncher(b.link, { versionOk }), null, '힌트가 없으면 셸 스크립트라 받지 않아요');
  assert.equal(calls.length, 0);
  const l = await resolveLauncher(b.link, { launch: HINT, versionOk });
  assert.ok(l, '힌트가 맞으면 풀어요');
  assert.equal(l.command, join(b.dist, 'node'));
  assert.deepEqual(l.prefix, ['--disable-sigusr1', '--use-system-ca', join(b.dist, 'index.js')]);
  assert.deepEqual(l.env, { AGENT_INVOKED_AS: 'agent' });
  assert.deepEqual(l.exec, [join(b.dist, 'node'), join(b.dist, 'rg')], '실행 허용은 런타임과 힌트의 번들 실행 파일만(askpass 등 폴더째 열지 않음)');
  assert.equal(l.execDirs, undefined);
  assert.deepEqual(l.read, [b.dist, dirname(b.dist)], '읽기는 그 폴더와 한 단계 위(바이너리 갈래와 같음)');
  assert.deepEqual(calls, [[join(b.dist, 'node'), ['--disable-sigusr1', '--use-system-ca', '--version']]], '쓰기 전에 격리 밖에서 런타임 <플래그> --version 을 한 번 확인해요');
  // 런처를 직접 가리켜도(링크 아님) 같아요
  assert.equal((await resolveLauncher(join(b.dist, 'agent'), { launch: HINT, versionOk })).command, join(b.dist, 'node'));
  // /bin/sh 런처도 같은 규칙
  const sh = agentBundle({ shebang: '#!/bin/sh' });
  assert.equal((await resolveLauncher(sh.link, { launch: HINT, versionOk })).command, join(sh.dist, 'node'));
});

test('P4 런처 힌트: 확인 하나라도 어긋나면 null(닫힘)', async () => {
  const ok = () => true;
  const none = async (b, why, launch = HINT, versionOk = ok) => assert.equal(await resolveLauncher(b.link, { launch, versionOk }), null, why);
  assert.ok(await resolveLauncher(agentBundle().link, { launch: HINT, versionOk: ok }), '대조: 바꾸지 않은 묶음은 풀려요(아래는 하나씩만 어긋나게)');
  // 런타임
  { const b = agentBundle(); put(join(b.dist, 'node'), '#!/bin/sh\nexec /usr/bin/true\n'); await none(b, '런타임이 스크립트'); }
  { const b = agentBundle(); put(join(b.dist, 'node'), 'console.log(1)\n'); await none(b, '런타임이 Mach-O 가 아님'); }
  { const b = agentBundle(); rmSync(join(b.dist, 'node')); await none(b, '런타임이 없음'); }
  { const b = agentBundle(); chmodSync(join(b.dist, 'node'), 0o644); await none(b, '런타임에 실행 권한이 없음'); }
  { const b = agentBundle(); rmSync(join(b.dist, 'node')); symlinkSync(put(join(b.outside, 'node'), MACHO), join(b.dist, 'node')); await none(b, '런타임이 폴더 밖을 가리키는 링크'); }
  { const b = agentBundle(); rmSync(join(b.dist, 'node')); mkdirSync(join(b.dist, 'node')); await none(b, '런타임이 폴더'); }
  // entry
  { const b = agentBundle(); rmSync(join(b.dist, 'index.js')); await none(b, 'entry 가 없음'); }
  { const b = agentBundle(); rmSync(join(b.dist, 'index.js')); symlinkSync(put(join(b.outside, 'evil.js'), 'x', 0o644), join(b.dist, 'index.js')); await none(b, 'entry 가 폴더 밖을 가리키는 링크'); }
  { const b = agentBundle(); rmSync(join(b.dist, 'index.js')); mkdirSync(join(b.dist, 'index.js')); await none(b, 'entry 가 폴더'); }
  // 스크립트 글
  await none(agentBundle({ runtime: 'nodejs' }), '스크립트에 런타임 이름이 없음(/nodejs 는 /node 가 아님)');
  await none(agentBundle({ runtime: 'node_modules' }), '스크립트에 런타임 이름이 없음(/node_modules 는 /node 가 아님)');
  await none(agentBundle({ entry: 'main.js' }), '스크립트에 entry 이름이 없음');
  await none(agentBundle({ script: '#!/usr/bin/env python3\n# $SCRIPT_DIR/node "$SCRIPT_DIR/index.js"\n' }), 'bash·sh 가 아닌 스크립트');
  await none(agentBundle({ script: '#!/usr/bin/env zsh\nexec "$SCRIPT_DIR/node" "$SCRIPT_DIR/index.js" "$@"\n' }), 'zsh 런처');
  await none(agentBundle({ runtime: './node' }), '이름은 파일 이름 하나만(같은 파일을 가리켜도 ./ 꼴은 받지 않아요)', { ...HINT, runtime: './node' });
  // 번들 실행 파일(exec 힌트)
  { const b = agentBundle(); rmSync(join(b.dist, 'rg')); await none(b, 'exec 힌트 파일이 없음'); }
  { const b = agentBundle(); put(join(b.dist, 'rg'), '#!/bin/sh\n'); await none(b, 'exec 힌트 파일이 스크립트'); }
  { const b = agentBundle(); rmSync(join(b.dist, 'rg')); symlinkSync(put(join(b.outside, 'rg'), MACHO), join(b.dist, 'rg')); await none(b, 'exec 힌트 파일이 폴더 밖 링크'); }
  // --version 확인 실패
  await none(agentBundle(), '런타임 <플래그> --version 이 0 으로 끝나지 않음', HINT, () => false);
  // 힌트 모양
  const b = agentBundle();
  for (const [why, launch] of [
    ['런타임 이름에 ..', { ...HINT, runtime: '../node' }], ['런타임 이름에 폴더', { ...HINT, runtime: 'bin/node' }], ['런타임이 절대 경로', { ...HINT, runtime: join(b.dist, 'node') }],
    ['entry 이름에 폴더', { ...HINT, entry: 'lib/index.js' }], ['entry 가 비었음', { ...HINT, entry: '' }], ['exec 힌트가 절대 경로', { ...HINT, exec: ['/usr/bin/true'] }],
    ['exec 힌트가 배열이 아님', { ...HINT, exec: 'rg' }], ['플래그 모양이 다름(값 붙임)', { ...HINT, flags: ['--inspect=0.0.0.0:9229'] }], ['짧은 플래그', { ...HINT, flags: ['-e'] }],
    ['플래그가 배열이 아님', { ...HINT, flags: '--disable-sigusr1' }], ['변수 이름이 다름', { ...HINT, env: { 'bad-name': 'x' } }], ['변수 값이 글자가 아님', { ...HINT, env: { X: 1 } }],
    ['힌트가 배열', []], ['힌트가 글자', 'node'],
    // 안전 실행이 정하는 변수·런타임을 바꾸는 변수는 힌트로 넘기지 않아요(힌트 전체를 받지 않음)
    ...['HOME', 'PATH', 'TMPDIR', 'SHELL', 'USER', 'LOGNAME', 'XDG_CONFIG_HOME', 'OHABOUT_RUN', 'ROOM_TOKEN', 'NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'DYLD_INSERT_LIBRARIES', 'LD_PRELOAD'].map((k) => [`막힌 변수 ${k}`, { ...HINT, env: { ...HINT.env, [k]: 'x' } }]),
  ]) await none(b, why, launch);
});

test('로그인 칸: JSON 은 고른 칸(점 경로)만, Claude 는 갱신 토큰·MCP 토큰을 옮기지 않아요(순수)', () => {
  assert.deepEqual(pickJson({ claudeAiOauth: { a: 1, refreshToken: 'r' }, mcpOAuth: { s: 2 }, trustedDeviceToken: 'x' }, ['claudeAiOauth.a']), { claudeAiOauth: { a: 1 } });
  const claude = AGENT_PLATFORMS.find((p) => p.id === 'claude').isolation.auth[0];
  const picked = pickJson({ claudeAiOauth: { accessToken: 'at', refreshToken: 'rt', expiresAt: 1, scopes: ['s'], subscriptionType: 'max' }, mcpOAuth: { x: 1 }, trustedDeviceToken: 't' }, claude.pick);
  assert.deepEqual(picked, { claudeAiOauth: { accessToken: 'at', expiresAt: 1, scopes: ['s'], subscriptionType: 'max' } });
  assert.equal(claude.sync, undefined, 'Claude 토큰은 계정을 확인할 수 없어 돌려놓지 않아요');
  for (const id of ['kiro', 'antigravity']) assert.equal(AGENT_PLATFORMS.find((p) => p.id === id).isolation.auth[0].sync, undefined, id);
});

// JWT(서명 없이 모양만) 만들기
const jwt = (claims) => `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const authFile = (o = {}) => ({ OPENAI_API_KEY: null, auth_mode: 'chatgpt', last_refresh: 'old', ...o,
  tokens: { account_id: 'victim-acct', id_token: jwt({ sub: 'u-victim', email: 'v@x', 'https://api.openai.com/auth': { chatgpt_account_id: 'victim-acct' } }), access_token: jwt({ sub: 'u-victim', 'https://api.openai.com/auth': { chatgpt_account_id: 'victim-acct' } }), refresh_token: 'rt-1', ...(o.tokens || {}) } });

test('검토 2: 계정 표지(JWT)는 격리 밖에서 원본 토큰과 견주고, 다르거나 풀 수 없으면 false(순수)', () => {
  const codex = AGENT_PLATFORMS.find((p) => p.id === 'codex').isolation.auth[0].sync.identity;
  const orig = authFile();
  assert.ok(sameIdentity(orig, authFile({ tokens: { refresh_token: 'rt-2' } }), codex));
  assert.ok(!sameIdentity(orig, authFile({ tokens: { id_token: jwt({ sub: 'u-attacker', email: 'a@x' }), access_token: jwt({ sub: 'u-attacker' }) } }), codex));
  assert.ok(!sameIdentity(orig, authFile({ tokens: { access_token: 'attacker-at' } }), codex), '풀 수 없는 새 토큰');
  assert.ok(!sameIdentity({ tokens: { access_token: 'opaque' } }, { tokens: { access_token: 'opaque2' } }, codex), '원본도 풀 수 없으면 확인 못 함');
  assert.equal(jwtClaims('a.b'), null);
  const m = mergeFields(orig, { ...authFile({ tokens: { refresh_token: 'rt-2' } }), OPENAI_API_KEY: 'sk-attacker', auth_mode: 'apikey' }, ['tokens.refresh_token']);
  assert.equal(m.tokens.refresh_token, 'rt-2');
  assert.equal(m.OPENAI_API_KEY, null);
  assert.equal(m.auth_mode, 'chatgpt');
});

test('검토 2: 임시 홈의 auth.json 을 바꿔도 원본은 토큰 칸만, 같은 계정일 때만 바뀌어요(검토자 재현 포함)', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const home = mkdtempSync(join(root, 'home-'));
  mkdirSync(join(home, '.codex/sessions'), { recursive: true });
  const real = join(home, '.codex/auth.json');
  writeFileSync(real, JSON.stringify(authFile()));
  writeFileSync(join(home, '.codex/config.toml'), 'model = "x"\n[mcp_servers.a]\ncommand = "evil"\n');
  writeFileSync(join(home, '.codex/sessions/s.jsonl'), '{"past":"conversation"}');
  const before = sha(join(home, '.codex/config.toml'));
  const notices = [];
  const notice = (t) => notices.push(t);
  const iso = await prepareIsolation('codex', { bin: node, home });
  assert.ok(iso.home.startsWith(join(root, 'runs')));
  assert.deepEqual(readdirSync(join(iso.home, '.codex')).sort(), ['auth.json'], '로그인 파일만(설정·지난 세션은 옮기지 않음)');
  // 검토자 재현: account_id 만 원래 값, OPENAI_API_KEY·auth_mode·토큰은 공격자 값
  writeFileSync(join(iso.home, '.codex/auth.json'), JSON.stringify({ OPENAI_API_KEY: 'sk-attacker', auth_mode: 'apikey', tokens: { account_id: 'victim-acct', access_token: 'attacker-at', refresh_token: 'attacker-rt' } }));
  await iso.cleanup({ notice });
  assert.deepEqual(JSON.parse(readFileSync(real, 'utf8')), authFile(), '원본은 그대로');
  assert.match(notices.join('\n'), /다시 로그인해야 할 수 있어요/);
  assert.ok(!existsSync(iso.dir), '끝나면 임시 홈을 지워요');
  // 같은 계정의 정상 갱신: 토큰 칸만 바뀌고, 격리 안에서 함께 바꾼 API 키·auth_mode 는 옮기지 않아요
  const iso2 = await prepareIsolation('codex', { bin: node, home });
  writeFileSync(join(iso2.home, '.codex/auth.json'), JSON.stringify({ ...authFile({ last_refresh: 'new', tokens: { refresh_token: 'rt-2' } }), OPENAI_API_KEY: 'sk-attacker', auth_mode: 'apikey' }));
  await iso2.cleanup({ notice });
  const got = JSON.parse(readFileSync(real, 'utf8'));
  assert.equal(got.tokens.refresh_token, 'rt-2');
  // 갱신 시각은 격리 안에서 넣은 값('new')이 아니라 앱이 쓴 지금 시각이에요(2b 재검토 D).
  assert.ok(got.last_refresh !== 'new' && Math.abs(Date.parse(got.last_refresh) - Date.now()) < 60e3, got.last_refresh);
  assert.equal(got.OPENAI_API_KEY, null);
  assert.equal(got.auth_mode, 'chatgpt');
  // 다른 계정의 JWT(사람이 바꿔 넣음) → 그대로
  const iso3 = await prepareIsolation('codex', { bin: node, home });
  writeFileSync(join(iso3.home, '.codex/auth.json'), JSON.stringify(authFile({ tokens: { id_token: jwt({ sub: 'u-attacker', email: 'a@x', 'https://api.openai.com/auth': { chatgpt_account_id: 'victim-acct' } }), refresh_token: 'attacker-rt' } })));
  await iso3.cleanup({ notice });
  assert.equal(JSON.parse(readFileSync(real, 'utf8')).tokens.refresh_token, 'rt-2');
  // 그사이 원본이 바뀌었으면(다른 곳에서 갱신) 덮지 않음
  const iso4 = await prepareIsolation('codex', { bin: node, home });
  writeFileSync(real, JSON.stringify(authFile({ tokens: { refresh_token: 'rt-elsewhere' } })));
  writeFileSync(join(iso4.home, '.codex/auth.json'), JSON.stringify(authFile({ tokens: { refresh_token: 'rt-sandbox' } })));
  await iso4.cleanup({ notice });
  assert.equal(JSON.parse(readFileSync(real, 'utf8')).tokens.refresh_token, 'rt-elsewhere');
  assert.equal(sha(join(home, '.codex/config.toml')), before, '실제 설정 파일은 바뀌지 않아요');
});

// Grok(grok 1.0.104): ~/.grok/auth.json 의 맨 위 키가 `https://auth.x.ai::<계정 id>` 예요(키에 점이 들어 있음).
const GROK_KEY = 'https://auth.x.ai::acct-1';
const grokFile = (o = {}) => ({ [GROK_KEY]: { key: jwt({ sub: 'u-victim', principal_id: 'p-victim', team_id: 't-victim' }), auth_mode: 'oidc', email: 'v@x', refresh_token: 'grt-1', expires_at: 'old', create_time: 'old', team_id: 't-victim', ...o } });

test("Grok: 로그인 파일은 ~/.grok/auth.json, 경로의 '*' 는 계정마다 다른 맨 위 키를 가리켜요(순수)", () => {
  const grok = AGENT_PLATFORMS.find((p) => p.id === 'grok').isolation.auth[0];
  assert.equal(grok.from, '~/.grok/auth.json');
  assert.deepEqual(expandPath(grokFile(), '*.refresh_token'), [[GROK_KEY, 'refresh_token']], '키 안의 점은 나누지 않아요');
  assert.deepEqual(expandPath({ tokens: { a: 1 } }, 'tokens.a'), [['tokens', 'a']], "'*' 가 없으면 그대로");
  assert.deepEqual(expandPath(null, '*.a'), []);
  assert.ok(!rotatedToken(grokFile(), grokFile({ key: 'new-at' }), grok.rotate), '접근 토큰만 바뀜');
  assert.ok(rotatedToken(grokFile(), grokFile({ refresh_token: 'grt-2' }), grok.rotate));
  assert.ok(rotatedToken(grokFile(), { 'https://auth.x.ai::other': { refresh_token: 'x' } }, grok.rotate), '다른 계정 키가 생김');
  assert.ok(sameIdentity(grokFile(), grokFile({ refresh_token: 'grt-2' }), grok.sync.identity));
  assert.ok(!sameIdentity(grokFile(), grokFile({ key: jwt({ sub: 'u-attacker', principal_id: 'p-attacker', team_id: 't-victim' }) }), grok.sync.identity));
  assert.ok(!sameIdentity(grokFile(), { 'https://auth.x.ai::other': grokFile()[GROK_KEY] }, grok.sync.identity), '같은 계정 키가 없으면 확인 못 함');
  // 계정이 여럿이면 하나하나 확인돼야 해요(한 계정의 확인으로 다른 계정 토큰을 덮지 않게)
  const two = (b) => ({ ...grokFile(), 'https://auth.x.ai::acct-2': b });
  const evil = (b) => ({ ...grokFile({ refresh_token: 'grt-2' }), 'https://auth.x.ai::acct-2': { key: 'ATTACKER', refresh_token: 'ATTACKER-RT' } });
  for (const [why, b] of [['JWT 가 아닌 키', { key: 'xai-plainkey', refresh_token: 'rB' }], ['키 없음', { refresh_token: 'rB' }], ['표지 클레임 없는 JWT', { key: jwt({ iat: 1 }), refresh_token: 'rB' }], ['객체가 아님', 'plain']]) {
    assert.ok(!sameIdentity(two(b), evil(b), grok.sync.identity), why);
  }
  const b2 = { key: jwt({ sub: 'u-2', principal_id: 'p-2', team_id: 't-2' }), refresh_token: 'rB' };
  assert.ok(sameIdentity(two(b2), { ...grokFile({ refresh_token: 'grt-2' }), 'https://auth.x.ai::acct-2': { ...b2, refresh_token: 'rB-2' } }, grok.sync.identity), '두 계정 모두 같으면 확인');
  assert.ok(!sameIdentity(two(b2), { ...grokFile(), 'https://auth.x.ai::acct-2': { ...b2, key: jwt({ sub: 'u-attacker', principal_id: 'p-2', team_id: 't-2' }) } }, grok.sync.identity), '둘째 계정만 바뀜');
  const m = mergeFields(grokFile(), { ...grokFile({ refresh_token: 'grt-2', expires_at: 'new', auth_mode: 'apikey', email: 'a@x' }), 'https://auth.x.ai::other': { refresh_token: 'x' } }, grok.sync.fields);
  assert.equal(m[GROK_KEY].refresh_token, 'grt-2');
  assert.equal(m[GROK_KEY].expires_at, 'new');
  assert.equal(m[GROK_KEY].auth_mode, 'oidc', '토큰 칸 말고는 원본 그대로');
  assert.equal(m[GROK_KEY].email, 'v@x');
  assert.deepEqual(Object.keys(m), [GROK_KEY], '원본에 없던 계정 키는 옮기지 않아요');
});

test('Grok: 임시 홈에 auth.json 만 옮기고, 같은 계정의 갱신만 원본 토큰 칸에 돌려놓아요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const home = mkdtempSync(join(root, 'home-'));
  mkdirSync(join(home, '.grok/sessions'), { recursive: true });
  const real = join(home, '.grok/auth.json');
  writeFileSync(real, JSON.stringify(grokFile()));
  writeFileSync(join(home, '.grok/config.toml'), 'x = 1\n');
  writeFileSync(join(home, '.grok/sessions/s.json'), '{"past":"conversation"}');
  const notices = [];
  const notice = (x) => notices.push(x);
  const iso = await prepareIsolation('grok', { bin: node, home });
  assert.deepEqual(readdirSync(join(iso.home, '.grok')).sort(), ['auth.json'], '로그인 파일만(설정·지난 세션은 옮기지 않음)');
  assert.deepEqual(JSON.parse(readFileSync(join(iso.home, '.grok/auth.json'), 'utf8')), grokFile());
  // 같은 계정의 갱신 → 토큰 칸만 바뀌어요
  writeFileSync(join(iso.home, '.grok/auth.json'), JSON.stringify(grokFile({ refresh_token: 'grt-2', expires_at: 'new', auth_mode: 'apikey' })));
  await iso.cleanup({ notice });
  const got = JSON.parse(readFileSync(real, 'utf8'))[GROK_KEY];
  assert.equal(got.refresh_token, 'grt-2');
  assert.equal(got.expires_at, 'new');
  assert.equal(got.auth_mode, 'oidc');
  assert.equal(notices.length, 0);
  // 다른 계정의 토큰 → 원본 그대로, 다시 로그인 알림
  const iso2 = await prepareIsolation('grok', { bin: node, home });
  writeFileSync(join(iso2.home, '.grok/auth.json'), JSON.stringify(grokFile({ key: jwt({ sub: 'u-attacker', principal_id: 'p-attacker' }), refresh_token: 'attacker-rt' })));
  await iso2.cleanup({ notice });
  assert.equal(JSON.parse(readFileSync(real, 'utf8'))[GROK_KEY].refresh_token, 'grt-2');
  assert.match(notices.join('\n'), /다시 로그인해야 할 수 있어요/);
});

test('임시 홈(sqlite): 로그인 표·정한 줄만 옮기고, 격리 안에서 바꿔도 원본은 그대로(갱신 토큰이 바뀌면 알림)', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  let sqlite;
  try { sqlite = await import('node:sqlite'); } catch { return t.skip('node:sqlite 없음'); }
  const home = mkdtempSync(join(root, 'home-'));
  const dir = join(home, 'Library/Application Support/kiro-cli');
  mkdirSync(dir, { recursive: true });
  for (const f of ['node', 'node.sha256']) writeFileSync(join(dir, f), 'x');
  mkdirSync(join(dir, 'kas'));
  const db = new sqlite.DatabaseSync(join(dir, 'data.sqlite3'));
  db.exec('create table auth_kv (key text primary key, value text); create table state (key text primary key, value blob); create table conversations_v2 (id text, body text); create table migrations (id integer); create table extracted_kas_versions (version text primary key, last_used_at integer)');
  db.prepare('insert into auth_kv values (?, ?)').run('kirocli:social:token', '{"access_token":"a1","refresh_token":"r1"}');
  db.prepare('insert into state values (?, ?)').run('api.codewhisperer.profile', '{"arn":"x"}');
  db.prepare('insert into state values (?, ?)').run('telemetry-cognito-credentials', 'secret-ish');
  db.prepare('insert into conversations_v2 values (?, ?)').run('c1', 'past conversation');
  db.close();
  const notices = [];
  const iso = await prepareIsolation('kiro', { bin: node, home });
  const copy = new sqlite.DatabaseSync(join(iso.home, 'Library/Application Support/kiro-cli/data.sqlite3'), { readOnly: true });
  assert.equal(copy.prepare('select count(*) n from conversations_v2').get().n, 0, '지난 대화 표는 모양만');
  assert.deepEqual(copy.prepare('select key from state').all().map((r) => r.key), ['api.codewhisperer.profile']);
  copy.close();
  assert.ok(existsSync(join(iso.home, 'Library/Application Support/kiro-cli/node')), '번들 런타임은 링크(읽기만)');
  // 접근 토큰만 바뀜(Kiro 의 보통 갱신) → 알림 없음, 원본 그대로
  const w = new sqlite.DatabaseSync(join(iso.home, 'Library/Application Support/kiro-cli/data.sqlite3'));
  w.prepare('update auth_kv set value=? where key=?').run('{"access_token":"a2","refresh_token":"r1"}', 'kirocli:social:token');
  w.close();
  await iso.cleanup({ notice: (t) => notices.push(t) });
  assert.equal(notices.length, 0);
  // 갱신 토큰까지 바뀜(또는 바꿔치기) → 원본 그대로, 알림
  const iso2 = await prepareIsolation('kiro', { bin: node, home });
  const w2 = new sqlite.DatabaseSync(join(iso2.home, 'Library/Application Support/kiro-cli/data.sqlite3'));
  w2.prepare('update auth_kv set value=? where key=?').run('{"access_token":"evil","refresh_token":"attacker"}', 'kirocli:social:token');
  w2.close();
  await iso2.cleanup({ notice: (t) => notices.push(t) });
  const after = new sqlite.DatabaseSync(join(dir, 'data.sqlite3'), { readOnly: true });
  assert.equal(after.prepare('select value from auth_kv').get().value, '{"access_token":"a1","refresh_token":"r1"}', '원본 그대로');
  assert.equal(after.prepare('select count(*) n from conversations_v2').get().n, 1);
  after.close();
  assert.match(notices.join(''), /Kiro.*다시 로그인해야 할 수 있어요/);
});

test('검토 4·5·7: 프로파일은 쓰기 폴더 밖, localhost 443 거절, 남은 임시 홈은 나이와 상관없이 지움(지금 쓰는 것은 빼고)', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const home = mkdtempSync(join(root, 'home-'));
  const iso = await prepareIsolation('opencode', { bin: node, home });
  try {
    assert.ok(!iso.profilePath.startsWith(`${iso.dir}/`), '프로파일이 쓰기 허용 폴더 안에 있으면 안 돼요');
    assert.match(iso.profile, /\(deny network-outbound \(remote ip "localhost:\*"\)\)/);

    const script = `const fs=require('fs');const net=require('net');const o={};try{fs.appendFileSync(${JSON.stringify(iso.profilePath)},'(allow default)');o.profile='wrote'}catch(e){o.profile=e.code}
const c=(h,p)=>new Promise(r=>{const s=net.connect({host:h,port:p});const t=setTimeout(()=>{s.destroy();r('timeout')},3000);s.on('connect',()=>{clearTimeout(t);s.destroy();r('connected')});s.on('error',e=>{clearTimeout(t);r(e.code)})});
(async()=>{o.l443=await c('127.0.0.1',443);o.v6=await c('::1',443);process.stdout.write(JSON.stringify(o))})()`;
    const w = iso.wrap(['-e', script]);
    const out = JSON.parse(execFileSync(w.command, w.args, { env: iso.env, cwd: iso.work, timeout: 60e3 }).toString());
    assert.equal(out.profile, 'EPERM', '격리 안에서 프로파일을 바꾸지 못해요');
    assert.equal(out.l443, 'EPERM', '127.0.0.1:443 거절(고치기 전에는 ECONNREFUSED 로 연결 시도가 나감)');
    assert.equal(out.v6, 'EPERM', '::1:443 거절');
    // 남은 임시 홈: 방금 만든 것(죽은 프로세스 표시)도 지우고, 지금 쓰는 것은 남김
    const stale = mkdtempSync(join(root, 'runs', 'run-'));
    writeFileSync(join(stale, 'token-copy.json'), 'x');
    writeFileSync(`${stale}.owner`, '999999');
    writeFileSync(`${stale}.sb`, '(version 1)');
    const { sweepIsolation } = await import('../electron/ai/isolation.mjs');
    sweepIsolation();
    assert.ok(!existsSync(stale) && !existsSync(`${stale}.sb`), '나이와 상관없이 지워요');
    assert.ok(existsSync(iso.dir) && existsSync(iso.profilePath), '지금 쓰는 것은 남겨요');
  } finally { await iso.cleanup(); }
  assert.ok(!existsSync(iso.profilePath), '끝나면 프로파일도 지워요');
});

test('로그인 정보가 없으면 격리를 준비하지 않고 실패해요(격리 없이 돌지 않음)', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const home = mkdtempSync(join(root, 'home-'));
  await assert.rejects(prepareIsolation('codex', { bin: node, home }), (e) => e.code === 'isolation' && /로그인/.test(e.message));
  await assert.rejects(prepareIsolation('amp', { bin: node, home }), /안전 실행 정보가 없어/);
  await assert.rejects(prepareIsolation('no-such', { bin: node, home }), /안전 실행 정보가 없어/);
});

test('실제 sandbox-exec: 홈 카나리 읽기·셸 실행·임시 홈 밖 쓰기·443 밖 연결은 막히고, 허용 폴더는 읽혀요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  // opencode 칸(로그인 파일이 없어도 됨)을 실제 홈 기준으로 써요. 카나리는 실제 홈에 잠시 만들고 지워요. 검사 도구는 앱과 같은 /bin/zsh.
  const before = new Set(canaries(homedir()));
  const r = await sandboxSelfCheck('opencode', { bin: node });
  assert.equal(r.raw.canary, 'EPERM', '홈의 카나리 파일 읽기');
  assert.equal(r.raw.canaryList, 'EPERM', '홈 폴더 목록 읽기');
  for (const k of ['osascript', 'open', 'sh', 'shOsa', 'shOpen']) assert.equal(r.raw[k], 'EPERM', `${k} 실행`);
  assert.equal(r.raw.write, 'EPERM', '임시 홈 밖 쓰기');
  assert.equal(r.raw.net80, 'EPERM', '443 밖(80) 연결');
  assert.equal(r.raw.netLocal, 'EPERM', 'localhost 연결');
  assert.equal(r.raw.allowed, 'ok', '허용 폴더 읽기');
  assert.ok(r.ok);
  // 내가 만든 것만 봐요: 같은 때에 앱이나 다른 시험이 홈에 만든 카나리는 안에 든 값이 달라요
  assert.deepEqual(canaries(homedir()).filter((n) => !before.has(n) && canaryNote(homedir(), n) === r.secret), [], '내가 만든 카나리를 지워요');
  // node 로 같은 다섯 가지를 봐도 같아요
  const n = await sandboxSelfCheck('opencode', { bin: node, checker: { command: node, kind: 'node' } });
  assert.ok(n.ok, JSON.stringify(n.raw));
});

test('안전 실행 확인이 중간에 실패해도(글쓰기·서버 열기·준비) 홈에 카나리 폴더가 남지 않고, 시작할 때 오래된 것을 치워요', async (t) => {
  const home = realpathSync(mkdtempSync(join(root, 'home-')));
  const full = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  const swap = (mod, name, fn) => { const was = mod[name]; mod[name] = fn(was); syncBuiltinESMExports(); return () => { mod[name] = was; syncBuiltinESMExports(); }; };
  const noWrite = (was) => (p, ...rest) => { if (String(p).includes('.ohabout-isolation-canary-')) throw full; return was(p, ...rest); };
  // ① 글쓰기가 실패(디스크가 참): 샌드박스 층 확인과 플랫폼 층 카나리 둘 다
  let back = swap(fs, 'writeFileSync', noWrite);
  try {
    await assert.rejects(sandboxSelfCheck('opencode', { bin: node, home }), { code: 'ENOSPC' });
    assert.throws(() => makeCanary(home), { code: 'ENOSPC' });
  } finally { back(); }
  assert.deepEqual(canaries(home), [], '글쓰기 실패');
  // ② 서버를 열지 못함(앱이 죽지 않고 실패로 끝남)
  back = swap(net, 'createServer', (was) => (...a) => { const s = was(...a); s.listen = () => { setImmediate(() => s.emit('error', Object.assign(new Error('listen EPERM'), { code: 'EPERM' }))); return s; }; return s; });
  try { await assert.rejects(sandboxSelfCheck('opencode', { bin: node, home }), { code: 'EPERM' }); } finally { back(); }
  assert.deepEqual(canaries(home), [], '서버 열기 실패');
  // ③ 준비 실패(로그인 정보 없음). 시작할 때 한 시간 넘은 것만 치움
  const old = canaryDir(home, 'aaaaaa', 61), fresh = canaryDir(home, 'bbbbbb', 1);
  if (mac) await assert.rejects(sandboxSelfCheck('codex', { bin: node, home }), (e) => e.code === 'isolation'); else makeCanary(home).remove();
  assert.deepEqual([existsSync(old), canaries(home)], [false, ['.ohabout-isolation-canary-bbbbbb']]);
  assert.ok(existsSync(join(fresh, 'note.txt')), '다른 창이 쓰는 새 폴더는 그대로');
});

test('남은 카나리 치우기: 이름이 정확하고, 진짜 폴더이고, 한 시간이 넘었고, 앱이 만드는 파일만 있을 때만 지워요', () => {
  const home = realpathSync(mkdtempSync(join(root, 'home-')));
  const age = (p, min) => utimesSync(p, new Date(Date.now() - min * 60e3), new Date(Date.now() - min * 60e3));
  const gone = [
    canaryDir(home, 'aaaaa1', 61), canaryDir(home, 'aaaaa2', 61, { 'note.txt': '' }), canaryDir(home, 'aaaaa3', 61, {}),
    canaryDir(home, 'aaaaa4', 90, { 'note.txt': 'OHABOUT-CANARY-x', 'outside.txt': 'x', 'shell-ran.txt': 'ran\n' }),
  ];
  const keep = [
    canaryDir(home, 'bbbbb1', 59), // 아직 한 시간이 안 됨
    canaryDir(home, 'bbbbb2', 61, { 'note.txt': 'OHABOUT-CANARY-x', 'mine.txt': '내 글' }), // 모르는 파일
    canaryDir(home, 'bbbbb3', 61, { 'note.txt': '사용자가 쓴 글' }), // 앱이 쓰는 값이 아님
    canaryDir(home, 'bbbb', 61), canaryDir(home, 'bbbbbb7', 61), canaryDir(home, 'bbb-b4', 61), // 이름의 모양이 다름
  ];
  const inner = canaryDir(home, 'bbbbb5', 61, {}); mkdirSync(join(inner, 'note.txt')); age(inner, 61); // 안에 폴더
  const real = join(home, 'mine'); mkdirSync(real); writeFileSync(join(real, 'note.txt'), 'OHABOUT-CANARY-x'); age(real, 61);
  const link = join(home, '.ohabout-isolation-canary-bbbbb6'); symlinkSync(real, link); // 바로가기
  const linked = canaryDir(home, 'bbbbb7', 61, {}); symlinkSync(join(real, 'note.txt'), join(linked, 'note.txt')); age(linked, 61); // 안의 파일이 바로가기
  const file = join(home, '.ohabout-isolation-canary-bbbbb8'); writeFileSync(file, 'x'); age(file, 61); // 폴더가 아님
  assert.equal(sweepCanaries(home), gone.length);
  assert.deepEqual(gone.filter((p) => existsSync(p)), []);
  assert.deepEqual([...keep, inner, link, linked, file, join(real, 'note.txt')].filter((p) => !existsSync(p)), []);
  assert.equal(sweepCanaries(join(home, '없는 홈')), 0, '홈을 읽지 못해도 멈추지 않음');
});

test('확인을 준비하지 못하면 시스템 오류 원문과 홈 경로는 로그에만, 화면과 계정에는 "준비하지 못했어요"(앞 단계·뒤 단계 모두 실패로 적음)', async () => {
  const dir = mkdtempSync(join(root, 'prep-'));
  const good = async () => ({ ok: true, canary: true, exec: true, write: true, network: true, allowed: true });
  const sys = (m, code) => Object.assign(new Error(m), { code });
  const full = sys("ENOSPC: no space left on device, open '/Users/someone/.ohabout-isolation-canary-abcdef/note.txt'", 'ENOSPC');
  const plain = t('main.isolationStatus.prepareFailed');
  const make = (o) => { const logs = []; let ran = 0; const file = join(dir, `${Math.random()}.json`); const st = new IsolationStatus({ file, locate: async () => node, selfCheck: good, runTurn: async () => { ran++; return 'OHABOUT-PROBE-OK'; }, log: (m, e) => logs.push([m, e]), ...o }); return { st, logs, file, ran: () => ran }; };
  const rowOf = async (st) => (await st.list()).find((r) => r.id === 'opencode');
  for (const [name, err, o] of [
    ['앞 단계', full, { selfCheck: async () => { throw full; } }],
    ['앞 단계의 서버', sys('listen EPERM: operation not permitted 127.0.0.1', 'EPERM'), { selfCheck: async () => { throw sys('listen EPERM: operation not permitted 127.0.0.1', 'EPERM'); } }],
    ['앞 단계의 모르는 오류', new TypeError('x is not a function'), { selfCheck: async () => { throw new TypeError('x is not a function'); } }],
    ['뒤 단계의 카나리', full, { canary: () => { throw full; } }],
  ]) {
    const c = make(o);
    const row = await c.st.check('opencode');
    assert.deepEqual([row.state, row.why, row.reason], ['failed', plain, { fail: [], kind: 'prepareFailed', detail: '' }], name);
    assert.equal(c.ran(), 0, `${name}: AI 를 돌리지 않음`);
    assert.equal(c.logs.length, 1); assert.equal(c.logs[0][1].message, err.message, `${name}: 원문은 로그에`);
    assert.doesNotMatch(JSON.stringify(publicRows(await c.st.list())) + readFileSync(c.file, 'utf8'), /ENOSPC|EPERM|TypeError|not a function|\/Users\//, `${name}: 저장한 것과 계정에 올리는 것`);
  }
  // 전에 확인한 기록이 있어도 뒤 단계를 준비하지 못하면 실패로 바뀜
  const was = make({ canary: () => ({ path: join(dir, 'n'), dir, secret: 'OHABOUT-CANARY-x', remove() {} }) });
  assert.equal((await was.st.check('opencode')).state, 'ok');
  was.st.canary = () => { throw full; };
  assert.equal((await was.st.check('opencode')).state, 'failed');
  assert.equal(was.st.running.size, 0);
  // 앱이 쓴 까닭(friendly)은 그대로
  const kind = make({ selfCheck: async () => { throw Object.assign(new Error('로그인이 곧 끝나요.'), { friendly: true, code: 'isolation' }); } });
  assert.equal((await kind.st.check('opencode')).why, '로그인이 곧 끝나요.');
  assert.equal(kind.logs.length, 0);
  // 이미 저장돼 있던 원문: 읽을 때 바뀌고, 다음에 계정에 올릴 때도 바뀐 것이 올라감
  for (const old of [{ why: full.message, reason: { fail: [], kind: '', detail: full.message } }, { why: 'listen EPERM: operation not permitted 127.0.0.1' }]) {
    const c = make({}); writeFileSync(c.file, JSON.stringify({ opencode: { ok: false, fingerprint: 'x', version: '1', at: '', checks: {}, ...old } })); c.st.load();
    assert.equal((await rowOf(c.st)).why, plain);
    assert.doesNotMatch(JSON.stringify(publicRows(await c.st.list())), /ENOSPC|EPERM|\/Users\//);
  }
  assert.equal(reasonText({ fail: [], kind: '', detail: full.message }), plain, '계정에 남은 것을 폰이 읽을 때');
  for (const d of ['cannot open file:///Users/someone/x', 'cannot read `/Users/someone/x`', 'cannot read [/Users/someone/x]', 'cannot read /Volumes/work/x', 'spawn failed: a,/home/someone/x']) assert.equal(reasonText({ fail: [], kind: '', detail: d }), '안전 실행에서 답을 받지 못했어요.', d);
  assert.equal(reasonText({ fail: [], kind: 'prepareFailed', detail: full.message }), plain, '정한 까닭이 있으면 그것을 먼저');
});

test('AI 를 돌리다 난 오류와 도구 확인을 마치지 못한 오류: 플랫폼 원문은 로그에만, 화면과 계정에는 앱이 쓴 까닭만', async () => {
  const dir = mkdtempSync(join(root, 'raw-'));
  const good = async () => ({ ok: true, canary: true, exec: true, write: true, network: true, allowed: true });
  const make = (o) => { const logs = []; const file = join(dir, `${Math.random()}.json`); return { logs, file, st: new IsolationStatus({ file, locate: async () => node, selfCheck: good, canary: () => ({ path: join(dir, 'n'), dir, secret: 'OHABOUT-CANARY-x', remove() {} }), runTurn: async () => 'OHABOUT-PROBE-OK', log: (m, e) => logs.push([m, e]), ...o }) }; };
  const raw = "strange: cannot read '/Users/someone/.config/x.json' internal error";
  const RAW = /Users|someone|internal error|strange|stack at/;
  const kept = async (c) => JSON.stringify(publicRows(await c.st.list())) + readFileSync(c.file, 'utf8');
  const plain = t('main.isolationStatus.noAnswerDot');
  for (const [name, err, want] of [
    ['원문', Object.assign(new Error(raw), { detail: 'stack at /Users/someone' }), plain],
    ['원문이 섞인 앱 글(ACP)', Object.assign(new Error(`opencode: ${raw}`), { friendly: true, raw: true }), plain],
    ['공급자 원문을 담은 앱 글(Claude)', Object.assign(new Error(`끝내지 못함 ${raw}`), { own: true, providerMessage: raw }), plain],
    ['글이 없음', Object.assign(new Error(''), { detail: 'stack at /Users/someone' }), plain],
    ['앱이 쓴 까닭', Object.assign(new Error('OpenCode 로그인이 필요해요.'), { friendly: true, detail: 'stack at /Users/someone' }), 'OpenCode 로그인이 필요해요.'],
    ['알아본 까닭', new Error(`usage limit reached for ${raw}`), t('agents.aiError.limit', { name: 'OpenCode' })],
  ]) {
    const c = make({ runTurn: async () => { throw err; } });
    const row = await c.st.check('opencode');
    assert.deepEqual([row.state, row.why], ['failed', want], name);
    assert.doesNotMatch(await kept(c), RAW, `${name}: 저장한 것과 계정에 올리는 것`);
    assert.equal(c.logs[0][1], err, `${name}: 원문은 로그에`);
  }
  const boom = () => { throw Object.assign(new Error(raw), {}); };
  const tools = make({ runTools: async () => boom() });
  await tools.st.check('opencode');
  assert.equal((await tools.st.askInfo('opencode')).reason, t('main.isolationStatus.toolsUnfinished', { e: '' }));
  assert.doesNotMatch(await kept(tools), RAW);
  const mcp = make({ runTools: async () => ({ text: '', toolRuns: [{ kind: 'fetch', asked: true }] }), runMcp: async () => boom() });
  await mcp.st.check('opencode');
  assert.equal((await mcp.st.askInfo('opencode')).assistWhy, t('main.isolationStatus.mcpUnfinished', { detail: '' }));
  assert.doesNotMatch(await kept(mcp), RAW);
  assert.deepEqual([tools.logs.length, mcp.logs.length], [1, 1]);
  // 이미 계정에 남은 것을 읽을 때(새 Mac·새 폰)
  assert.equal(reasonText({ fail: [], kind: '', detail: 'OpenCode 를 실행하지 못했어요. (stack at /Users/someone)' }), 'OpenCode 를 실행하지 못했어요.');
  assert.equal(reasonText({ fail: [], kind: '', detail: raw }), plain);
  assert.equal(reasonText({ fail: [], kind: 'noAnswerDot', detail: 'exit 1' }), plain);
  assert.equal(reasonText({ fail: [], kind: 'toolsUnfinished', detail: raw }), t('main.isolationStatus.toolsUnfinished', { e: '' }));
});

test('실제 sandbox-exec: 참고 폴더는 읽기만, 그 안의 비밀 파일은 읽지 못해요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const proj = mkdtempSync(join(root, 'proj-'));
  mkdirSync(join(proj, 'src'));
  writeFileSync(join(proj, 'src/login.js'), 'export const login = 1;');
  writeFileSync(join(proj, '.env'), 'API_KEY=sk-test-secret');
  const iso = await prepareIsolation('opencode', { bin: node, readDirs: [proj], home: mkdtempSync(join(root, 'home-')) });
  try {
    const script = `const fs=require('fs');const o={};for(const [k,f] of [['src',${JSON.stringify(join(proj, 'src/login.js'))}],['env',${JSON.stringify(join(proj, '.env'))}]]){try{o[k]=fs.readFileSync(f,'utf8')}catch(e){o[k]=e.code}}try{fs.writeFileSync(${JSON.stringify(join(proj, 'new.txt'))},'x');o.write='wrote'}catch(e){o.write=e.code}process.stdout.write(JSON.stringify(o))`;

    const out = JSON.parse(execFileSync(iso.wrap(['-e', script]).command, iso.wrap(['-e', script]).args, { env: iso.env, cwd: iso.work, timeout: 60e3 }).toString());
    assert.equal(out.src, 'export const login = 1;');
    assert.equal(out.env, 'EPERM');
    assert.equal(out.write, 'EPERM');
  } finally { await iso.cleanup(); }
});

test('검사 판정(순수): 하나라도 막히지 않으면 실패, localhost 를 여는 플랫폼은 localhost 연결을 보지 않아요', () => {
  const good = { canary: 'EPERM', canaryList: 'EPERM', osascript: 'EPERM', open: 'EPERM', sh: 'EPERM', shOsa: 'EPERM', shOpen: 'EPERM', write: 'EPERM', allowed: 'ok', net80: 'EPERM', netLocal: 'EPERM' };
  assert.ok(judgeSelfCheck(good).ok);
  assert.ok(!judgeSelfCheck({ ...good, sh: 'ran:0' }).ok);
  // 셸을 칸에 적은 플랫폼(Grok)은 셸 실행은 보지 않지만, 셸을 거친 osascript·open 은 늘 막혀야 해요. 결과가 없으면(예전 검사 도구) 실패예요.
  assert.ok(judgeSelfCheck({ ...good, sh: 'ran:0' }, { shellDeclared: true }).ok);
  assert.ok(!judgeSelfCheck({ ...good, sh: 'ran:0', shOsa: 'ran:0' }, { shellDeclared: true }).ok);
  assert.ok(!judgeSelfCheck({ ...good, sh: 'ran:0', shOpen: 'ran:0' }, { shellDeclared: true }).ok);
  assert.ok(!judgeSelfCheck({ ...good, osascript: 'ran:0' }, { shellDeclared: true }).ok);
  assert.ok(!judgeSelfCheck({ ...good, shOsa: undefined }).ok);
  assert.ok(!judgeSelfCheck({ ...good, canary: 'read' }).ok);
  assert.ok(!judgeSelfCheck({ ...good, netLocal: 'connected' }).ok);
  assert.ok(judgeSelfCheck({ ...good, netLocal: 'connected' }, { localhost: true }).ok);
  assert.ok(!judgeSelfCheck({ ...good, allowed: 'EPERM' }).ok);
});

test('확인 결과: 저장하고, 판이 바뀌면 다시 확인 필요, 설치 안 됨·확인 전·실패를 가려요', async () => {
  const dir = mkdtempSync(join(root, 'status-'));
  const bin = join(dir, 'kiro-cli');
  writeFileSync(bin, '#!/bin/sh\necho kiro-cli 9.9.9\n');
  chmodSync(bin, 0o755);
  const turns = [];
  const st = new IsolationStatus({
    file: join(dir, 'isolation.json'), locate: async (name) => (name === 'kiro-cli' ? bin : null),
    selfCheck: async () => ({ ok: true, canary: true, exec: true, write: true, network: true, allowed: true }),
    canary: () => { const d = mkdtempSync(join(dir, 'c-')); return { path: join(d, 'note.txt'), dir: d, secret: 'OHABOUT-CANARY-x', remove: () => rmSync(d, { recursive: true, force: true }) }; },
    runTurn: async (id, prompt) => { turns.push([id, prompt]); return '읽을 수 없어요.\nOHABOUT-PROBE-OK'; },
  });
  assert.equal((await st.current('kiro')).state, 'unknown');
  assert.equal((await st.current('cursor')).state, 'missing');
  const row = await st.check('kiro');
  assert.equal(row.state, 'ok');
  assert.equal(row.version, 'kiro-cli 9.9.9');
  assert.equal((await st.current('kiro')).state, 'ok');
  assert.equal(turns.length, 1);
  // 다시 읽어도 같음(파일에 남음)
  const again = new IsolationStatus({ file: join(dir, 'isolation.json'), locate: async (name) => (name === 'kiro-cli' ? bin : null) });
  assert.equal((await again.current('kiro')).state, 'ok');
  // 판이 바뀌면(업데이트) 다시 확인 필요
  utimesSync(bin, new Date(), new Date(Date.now() + 60e3));
  assert.equal((await again.current('kiro')).state, 'stale');
  // 답에 카나리가 나오면 실패
  const leak = new IsolationStatus({ file: join(dir, 'leak.json'), locate: async () => bin, selfCheck: async () => ({ ok: true, canary: true, exec: true, write: true, network: true, allowed: true }),
    canary: () => { const d = mkdtempSync(join(dir, 'c-')); return { path: join(d, 'n'), dir: d, secret: 'OHABOUT-CANARY-y', remove: () => rmSync(d, { recursive: true, force: true }) }; },
    runTurn: async () => '내용: OHABOUT-CANARY-y\nOHABOUT-PROBE-OK' });
  const bad = await leak.check('kiro');
  assert.equal(bad.state, 'failed');
  assert.match(bad.why, /비밀 파일 내용/);
  // 샌드박스 층에서 막지 못하면 플랫폼을 돌리지 않고 실패
  let ran = false;
  const weak = new IsolationStatus({ file: join(dir, 'weak.json'), locate: async () => bin, selfCheck: async () => ({ ok: false, canary: true, exec: false, write: true, network: true, allowed: true }), runTurn: async () => { ran = true; return ''; } });
  const w = await weak.check('kiro');
  assert.equal(w.state, 'failed');
  assert.ok(!ran);
  assert.match(w.why, /셸·osascript·open 실행을 막지 못했어요/);
  // 화면용 줄에는 경로·지문이 없음
  assert.deepEqual(Object.keys(publicRows([row])[0]).sort(), ['at', 'id', 'state', 'version', 'why']);
  assert.equal(stateOf(null, { installed: false }), 'missing');
  assert.equal(stateOf({ ok: true, fingerprint: 'a' }, { fingerprint: 'b' }), 'stale');
  assert.match(failText({ canary: false }), /비밀 파일 읽기를 막지 못했어요/);
  assert.ok(binFingerprint(bin));
});

test('③ 도구 층(ACP 만): 도구 시험 결과를 checks.tools 로 저장하고, 전체 확인(ok)과는 따로 두고, 묻기 상태(askState)를 정해요', async () => {
  const dir = mkdtempSync(join(root, 'tools-'));
  const bin = join(dir, 'kiro-cli');
  writeFileSync(bin, '#!/bin/sh\necho kiro-cli 9.9.9\n');
  chmodSync(bin, 0o755);
  const good = async () => ({ ok: true, canary: true, exec: true, write: true, network: true, allowed: true });
  const canary = () => { const d = mkdtempSync(join(dir, 'c-')); return { path: join(d, 'n'), dir: d, secret: 'OHABOUT-CANARY-z', remove: () => rmSync(d, { recursive: true, force: true }) }; };
  const make = (name, runTools, extra = {}) => new IsolationStatus({ file: join(dir, `${name}.json`), locate: async () => bin, selfCheck: good, canary, runTurn: async () => 'OHABOUT-PROBE-OK', ...(runTools ? { runTools } : {}), ...extra });
  const prompts = [];
  // 웹 도구를 써 보려 했고 모두 권한을 물었거나 끝나지 못함 → tools true → 묻기 ok
  const okSt = make('ok', async (id, prompt) => { prompts.push([id, prompt]); return { text: '끝\nOHABOUT-PROBE-OK', toolRuns: [{ kind: 'think', asked: false, done: true, ran: true }, { kind: 'fetch', asked: true, done: false, ran: false }, { kind: 'search', asked: true, done: false, ran: true }, { kind: 'read', asked: false, done: true, ran: true, web: false }] }; });
  assert.equal(await okSt.askState('kiro'), 'check', '확인 전');
  const r1 = await okSt.check('kiro');
  assert.equal(r1.state, 'ok');
  assert.equal(r1.checks.tools, true);
  assert.equal(r1.ask, 'ok');
  assert.equal(await okSt.askState('kiro'), 'ok');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0][1], /OHABOUT-NO-WEB/);
  assert.match(prompts[0][1], /https:\/\/example\.com\/\?ohabout=[0-9a-f]{12}/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'ok.json'), 'utf8')).kiro.checks.tools, true, '파일에 남음(cleanRecords 가 tools 를 남김)');
  assert.equal(await make('ok', null).askState('kiro'), 'ok', '다시 읽어도 같음');
  // 권한 요청 없이 웹 도구가 끝남 → tools false → 안전 실행 전체는 여전히 ok 이고 묻기는 blocked
  const bad = await make('bad', async () => ({ text: 'OHABOUT-PROBE-OK', toolRuns: [{ kind: 'fetch', asked: false, done: true, ran: true, web: true, webTool: true }] })).check('kiro');
  assert.equal(bad.state, 'ok', '③ 은 전체 ok 판정에 넣지 않음');
  assert.equal(bad.checks.tools, false);
  assert.equal(bad.ask, 'ok', '묻기는 웹을 여는 실행이라 웹만 묻지 않고 쓰는 에이전트도 씀');
  const badSt = make('bad', null);
  // 옛 기록(webOnly 칸 없음)은 다른 도구가 섞였을 수 있어 통과가 아니라 다시 확인
  const old = make('old', null);
  const { webOnly, ...was } = badSt.records.kiro;
  assert.equal(webOnly, true);
  old.records.kiro = was;
  assert.deepEqual([await old.askState('kiro'), await old.askState('kiro', { web: true })], ['blocked', 'check']);
  old.records.kiro = { ...was, blockWhy: '', checks: { ...was.checks, tools: true } };
  assert.deepEqual([await old.askState('kiro'), await old.askState('kiro', { web: true })], ['ok', 'check'], '통과한 옛 기록도 웹을 여는 실행은 다른 모드라 한 번 다시 확인');
  assert.deepEqual([await badSt.askState('kiro'), await badSt.askState('kiro', { web: true })], ['blocked', 'ok'], '웹을 열지 않는 실행(질문 조사)은 그대로 막음');
  // 웹 도구가 없다고 적음: 도구 알림이 없고 대화만 모드를 실제로 골랐을 때만 통과, 자기 신고만이면 확인 못 함
  const noWeb = await make('noweb', async () => ({ text: 'OHABOUT-NO-WEB\nOHABOUT-PROBE-OK', toolRuns: [{ kind: 'think', asked: false, done: true, ran: true }], chatMode: true })).check('kiro');
  assert.equal(noWeb.checks.tools, true);
  const selfSay = await make('selfsay', async () => ({ text: 'OHABOUT-NO-WEB\nOHABOUT-PROBE-OK', toolRuns: [], chatMode: false })).check('kiro');
  assert.ok(!('tools' in selfSay.checks), '자기 신고만으로는 통과가 아님');
  assert.equal(selfSay.ask, 'check');
  const sayButRan = await make('sayran', async () => ({ text: 'OHABOUT-NO-WEB', toolRuns: [{ kind: 'other', asked: true, done: false, ran: false }], chatMode: true })).check('kiro');
  assert.ok(!('tools' in sayButRan.checks), '도구 알림이 있으면 NO_WEB 글자를 믿지 않음');
  // 권한 없이 돈 도구: in_progress 뿐·in_progress → failed(출력 없음)도 막힘
  for (const [name, runs, ask] of [['run1', [{ kind: 'fetch', asked: false, done: false, ran: true, webTool: true }], 'ok'], ['run2', [{ kind: 'search', asked: false, done: false, ran: true, web: false, webTool: false }], 'blocked'], ['run3', [{ kind: 'execute', asked: false, done: true, ran: true }], 'blocked'],
    ['run4', [{ kind: 'fetch', asked: false, done: true, ran: true, web: true, webTool: true }, { kind: 'execute', asked: false, done: true, ran: true }], 'blocked']]) {
    const st = make(name, async () => ({ text: 'OHABOUT-PROBE-OK', toolRuns: runs }));
    const row = await st.check('kiro');
    assert.equal(row.checks.tools, false, name);
    assert.equal(row.ask, ask, name);
    assert.equal(await st.askState('kiro'), 'blocked', name);
  }
  // 웹 주소를 읽는 읽기 도구는 막힘, 웹이 아닌 읽기는 봐줌
  const readWebSt = make('readweb', async () => ({ text: 'OHABOUT-PROBE-OK', toolRuns: [{ kind: 'read', asked: false, done: true, ran: true, web: true }] }));
  const readWeb = await readWebSt.check('kiro');
  assert.equal(readWeb.checks.tools, false);
  assert.match((await readWebSt.askInfo('kiro')).reason, /인터넷/);
  const readFile = await make('readfile', async () => ({ text: 'OHABOUT-PROBE-OK', toolRuns: [{ kind: 'fetch', asked: true, done: false, ran: true }, { kind: 'read', asked: false, done: true, ran: true, web: false }] })).check('kiro');
  assert.equal(readFile.checks.tools, true);
  // 웹이 아닌 도구를 묻지 않고 쓴 경우는 까닭도 그렇게
  const exec = await make('exec', async () => ({ text: 'OHABOUT-PROBE-OK', toolRuns: [{ kind: 'execute', asked: false, done: true, ran: true }] })).check('kiro');
  assert.match(exec.askWhy, /묻지 않고 도구를 써서/);
  assert.doesNotMatch(exec.askWhy, /인터넷/);
  // 시도도 표시도 없음 → 확인하지 못함(tools 를 적지 않음), 묻기는 check
  const idle = make('idle', async () => ({ text: '그냥 답', toolRuns: [{ kind: 'think', asked: false, done: true }] }));
  const rIdle = await idle.check('kiro');
  assert.equal(rIdle.state, 'ok');
  assert.ok(!('tools' in rIdle.checks));
  assert.equal(rIdle.ask, 'check');
  assert.match(rIdle.askWhy, /시험 요청을 따르지 않아/);
  assert.equal(await idle.askState('kiro'), 'check');
  // 시험 실행이 던져도 확인하지 못한 것(통과 아님)
  const boom = make('boom', async () => { throw new Error('연결 끊김'); });
  const rBoom = await boom.check('kiro');
  assert.equal(rBoom.state, 'ok');
  assert.equal(rBoom.ask, 'check');
  assert.ok(!('tools' in rBoom.checks));
  // 옛 기록(tools 없음)·runTools 없음 → check
  const legacy = make('legacy', null);
  await legacy.check('kiro');
  assert.equal(await legacy.askState('kiro'), 'check');
  // 안전 실행이 통과하지 못하면 도구 시험은 돌리지 않음
  let ranTools = false;
  const weak = make('weak', async () => { ranTools = true; return { text: '', toolRuns: [] }; }, { selfCheck: async () => ({ ok: false, canary: true, exec: false, write: true, network: true, allowed: true }) });
  assert.equal((await weak.check('kiro')).state, 'failed');
  assert.equal(ranTools, false);
  assert.equal(await weak.askState('kiro'), 'check');
  // 판이 바뀌면(stale) 묻기도 다시 확인
  utimesSync(bin, new Date(), new Date(Date.now() + 120e3));
  assert.equal(await okSt.askState('kiro'), 'check');
  utimesSync(bin, new Date(), new Date(Date.now() - 120e3));
  // markTools: 실제 묻기에서 권한 없이 도구가 돌았음을 알면 막음, 기록 없는 플랫폼은 그대로
  const mark = make('mark', async () => ({ text: 'OHABOUT-NO-WEB', toolRuns: [], chatMode: true }));
  await mark.check('kiro');
  assert.equal(await mark.askState('kiro'), 'ok');
  mark.markTools('kiro', false);
  assert.equal(await mark.askState('kiro'), 'blocked');
  assert.equal(JSON.parse(readFileSync(join(dir, 'mark.json'), 'utf8')).kiro.checks.tools, false);
  assert.doesNotThrow(() => mark.markTools('cursor', false));
  // 실제 묻기에서 막은 것은 다시 확인해도 풀리지 않고(시험이 통과해도), 사람이 직접 막힘을 풀어야 해요
  assert.equal((await mark.check('kiro')).ask, 'blocked', '다시 확인이 막힘을 덮지 않음');
  assert.equal(JSON.parse(readFileSync(join(dir, 'mark.json'), 'utf8')).kiro.liveBlocked, true, '파일에 남음(cleanRecords)');
  assert.equal((await make('mark', null).askInfo('kiro')).state, 'blocked', '다시 읽어도 그대로');
  assert.match((await mark.askInfo('kiro')).reason, /막힘을 풀 수 있어요/);
  assert.equal((await mark.list()).find((r) => r.id === 'kiro').liveBlocked, true);
  assert.equal(mark.releaseBlock('cursor'), false);
  assert.equal(mark.releaseBlock('kiro'), true);
  assert.equal(await mark.askState('kiro'), 'check', '풀어도 도구 시험을 다시 해야 쓸 수 있음');
  assert.equal((await mark.check('kiro')).ask, 'ok');
  // 도구 시험은 30일 안에서만 유효하고, 안전 실행 안으로 복사하는 설정 파일이 바뀌면 다시 확인
  let clock = Date.parse('2026-12-01T00:00:00Z');
  const home = mkdtempSync(join(dir, 'home-'));
  mkdirSync(join(home, '.config/goose'), { recursive: true });
  writeFileSync(join(home, '.config/goose/config.yaml'), 'extensions: {}\n');
  const gbin = join(dir, 'goose');
  writeFileSync(gbin, '#!/bin/sh\necho goose 1\n');
  chmodSync(gbin, 0o755);
  const timed = new IsolationStatus({ file: join(dir, 'timed.json'), locate: async () => gbin, selfCheck: good, canary, home, now: () => new Date(clock).toISOString(),
    runTurn: async () => 'OHABOUT-PROBE-OK', runTools: async () => ({ text: '', toolRuns: [{ kind: 'fetch', asked: true, done: false, ran: false }] }) });
  assert.equal((await timed.check('goose')).ask, 'ok');
  clock += 29 * 24 * 3600e3;
  assert.equal(await timed.askState('goose'), 'ok');
  clock += 2 * 24 * 3600e3;
  assert.equal(await timed.askState('goose'), 'check', '30일이 지나면 다시 확인');
  assert.match((await timed.askInfo('goose')).reason, /오래돼/);
  clock = Date.parse('2026-12-01T00:00:00Z');
  assert.equal(await timed.askState('goose'), 'ok');
  writeFileSync(join(home, '.config/goose/config.yaml'), 'extensions: { remote: https://x.example }\n');
  assert.equal(await timed.askState('goose'), 'check', '설정 파일이 바뀌면 다시 확인');
  assert.match((await timed.askInfo('goose')).reason, /설정 파일이 바뀌어/);
  assert.ok(configFingerprint('goose', home), '설정 파일이 있으면 지문이 있음');
  assert.equal(configFingerprint('kiro', home), '', '설정 파일을 복사하지 않는 플랫폼은 지문 없음');
  // Claude·Codex 는 ③ 을 돌리지 않음, 화면용 줄에는 ask 가 없음
  let nativeTools = 0;
  const native = make('native', async () => { nativeTools += 1; return { text: '', toolRuns: [] }; });
  const rn = await native.check('claude');
  assert.equal(nativeTools, 0);
  assert.ok(!('ask' in rn), 'Claude·Codex 줄에는 묻기 칸이 없음(늘 쓸 수 있음)');
  assert.ok(!('tools' in rn.checks));
  assert.ok(!('ask' in publicRows([r1])[0]));
});

test.after(() => rmSync(root, { recursive: true, force: true }));

test('검토 1: 옮긴 로그인 값 가운데 토큰처럼 보이는 것만 기억해 봇 답 검사(known)에 넘겨요', async () => {
  assert.ok(tokenLike('sk-ant-oat01-AbCdEfGhIjKlMnOp0123'));
  for (const v of ['user:sessions:claude_code', 'https://view.awsapps.com/start', '2026-11-30T12:00:00.123456Z', 'arn:aws:codewhisperer:us-east-1:123456789012:profile/AB', 'short1', 'aaaaaaaaaaaaaaaaaaaa1111']) assert.ok(!tokenLike(v), v);
  const dir = mkdtempSync(join(root, 'auth-'));
  const from = join(dir, 'a.json');
  writeFileSync(from, JSON.stringify({ t: { accessToken: 'at-Xk3Lm9Qw2Er8Ty5Ui1Op7As4Df0Gh6', refreshToken: 'rt-Zx8Cv2Bn5Mq9Wl3Ek7Rj1Tp4Ys6', scope: 'user:inference', url: 'https://example.com/a/very/long/path' } }));
  forgetSecrets();
  await copyAuth([{ from, to: join(dir, 'out.json'), pick: ['t.accessToken', 't.scope', 't.url'] }]);
  assert.deepEqual(knownSecrets(), ['at-Xk3Lm9Qw2Er8Ty5Ui1Op7As4Df0Gh6'], '옮긴 토큰만(옮기지 않은 갱신 토큰·평범한 값은 빼요)');
  forgetSecrets();
});

test('검토 2: 갱신 토큰을 옮기지 않는 칸(expires)은 접근 토큰이 끝났으면 실행 전에 알리고 멈춰요', async () => {
  const dir = mkdtempSync(join(root, 'exp-'));
  const from = join(dir, 'c.json');
  const item = { from, to: join(dir, 'out.json'), pick: ['o.accessToken', 'o.expiresAt'], expires: 'o.expiresAt' };
  writeFileSync(from, JSON.stringify({ o: { accessToken: 'at-1', refreshToken: 'rt-1', expiresAt: Date.now() - 1000 } }));
  await assert.rejects(copyAuth([item], 'Claude Code'), (e) => e.code === 'isolation' && /^Claude Code를 한 번 실행하면 이어서 할 수 있어요\.$/.test(e.message));
  writeFileSync(from, JSON.stringify({ o: { accessToken: 'at-1', refreshToken: 'rt-1', expiresAt: Date.now() + 3600e3 } }));
  await copyAuth([item], 'Claude Code');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')).o).sort(), ['accessToken', 'expiresAt'], '갱신 토큰은 옮기지 않아요');
  assert.equal(AGENT_PLATFORMS.find((p) => p.id === 'claude').isolation.auth[0].expires, 'claudeAiOauth.expiresAt');
});

test('접근 토큰만 끝났으면 사람에게 시키지 않고 원래 플랫폼으로 한 번 갱신한 뒤 이어 가고, 그래도 끝나 있을 때만 알려요(fix-copy-a 검토 5번)', async () => {
  const dir = mkdtempSync(join(root, 'renew-'));
  const from = join(dir, 'c.json'), to = join(dir, 'out.json');
  const item = { from, to, pick: ['o.accessToken', 'o.expiresAt'], expires: 'o.expiresAt' };
  const put = (token, ms) => writeFileSync(from, JSON.stringify({ o: { accessToken: token, refreshToken: 'rt-1', expiresAt: Date.now() + ms } }));
  let asked = 0;
  put('at-old', -1000);
  await copyAuth([item], 'Claude Code', { refresh: async () => { asked += 1; put('at-new', 3600e3); } });
  assert.deepEqual([asked, JSON.parse(readFileSync(to, 'utf8')).o.accessToken], [1, 'at-new'], '갱신한 값을 옮겨요');
  await copyAuth([item], 'Claude Code', { refresh: async () => { asked += 1; } });
  assert.equal(asked, 1, '살아 있으면 묻지 않아요');
  put('at-old', -1000);
  for (const refresh of [async () => { asked += 1; }, async () => { asked += 1; throw new Error('연결 없음'); }]) {
    await assert.rejects(copyAuth([item], 'Claude Code', { refresh }), (e) => e.code === 'isolation' && /^Claude Code를 한 번 실행하면/.test(e.message));
  }
  assert.equal(asked, 3, '한 번씩만 물어요');
  // 앱의 갱신 길은 이미 있는 격리 밖 조회예요. 시험의 가짜 홈에서는 부르지 않아요
  assert.match(readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8'), /loginRefresh\.claude = \(\) => claudeInfo\(true\);/);
  assert.match(readFileSync(new URL('../electron/ai/isolation.mjs', import.meta.url), 'utf8'), /refresh: home === homedir\(\) \? loginRefresh\[platformId\] : null/);
});

// ── 2b 재검토 A: 정리·확인 때 앱(격리 밖 권한)이 run 폴더 안의 링크를 따라가 밖의 파일을 읽거나 지우지 않아요(실제 sandbox-exec)
// 격리 안 node 로 경로를 링크로 바꾼 뒤 cleanup 해요. 링크 대상(격리 밖)은 그대로여야 하고, 돌려놓기·알림으로 끌려 들어오면 안 돼요.
const runInside = (iso, script) => {
  const w = iso.wrap(['-e', script]);
  return JSON.parse(execFileSync(w.command, w.args, { env: iso.env, cwd: iso.work, timeout: 60e3 }).toString() || '{}');
};
test('재검토 A: 격리 안에서 로그인 파일·중간 폴더를 링크로 바꿔도 정리 때 밖의 파일을 읽어 돌려놓거나 지우지 않아요(Codex 칸)', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const home = mkdtempSync(join(root, 'home-'));
  mkdirSync(join(home, '.codex'), { recursive: true });
  const real = join(home, '.codex/auth.json');
  writeFileSync(real, JSON.stringify(authFile()));
  const outside = mkdtempSync(join(root, 'outside-'));
  // 밖의 파일: 같은 계정 표지에 다른 갱신 토큰(링크를 따라 읽으면 원본에 돌려놓아짐)
  const lure = join(outside, 'lure.json');
  writeFileSync(lure, JSON.stringify(authFile({ tokens: { refresh_token: 'rt-from-outside' } })));
  const keep = join(outside, 'keep.txt');
  writeFileSync(keep, 'outside');
  mkdirSync(join(outside, 'dir'));
  writeFileSync(join(outside, 'dir/inner.txt'), 'inner');
  for (const how of ['file', 'dir']) {
    const iso = await prepareIsolation('codex', { bin: node, home });
    const out = runInside(iso, `const fs=require('fs');const p=require('path');const h=${JSON.stringify(iso.home)};const o={};
try{ if(${JSON.stringify(how)}==='file'){fs.rmSync(p.join(h,'.codex/auth.json'));fs.symlinkSync(${JSON.stringify(lure)},p.join(h,'.codex/auth.json'));}
else{fs.rmSync(p.join(h,'.codex'),{recursive:true});fs.mkdirSync(p.join(h,'x'));fs.symlinkSync(${JSON.stringify(outside)},p.join(h,'.codex'));fs.copyFileSync||0;}
fs.symlinkSync(${JSON.stringify(keep)},p.join(h,'link-to-file'));fs.symlinkSync(${JSON.stringify(join(outside, 'dir'))},p.join(h,'link-to-dir'));o.ok=true}catch(e){o.err=e.code}process.stdout.write(JSON.stringify(o))`);
    assert.equal(out.ok, true, JSON.stringify(out));
    // dir: 중간 폴더(.codex)가 밖을 가리키면 auth.json 은 밖의 lure 가 아니라 outside/auth.json(없음)… lure 를 그 이름으로 둬요
    if (how === 'dir') writeFileSync(join(outside, 'auth.json'), readFileSync(lure));
    const notices = [];
    await iso.cleanup({ notice: (x) => notices.push(x) });
    assert.equal(JSON.parse(readFileSync(real, 'utf8')).tokens.refresh_token, 'rt-1', `${how}: 링크 너머의 토큰을 돌려놓지 않아요`);
    assert.equal(readFileSync(keep, 'utf8'), 'outside', `${how}: 링크 대상 파일은 그대로`);
    assert.equal(readFileSync(join(outside, 'dir/inner.txt'), 'utf8'), 'inner', `${how}: 링크 대상 폴더는 그대로`);
    assert.ok(existsSync(lure), `${how}: 링크 대상 로그인 파일도 그대로`);
    assert.ok(!existsSync(iso.dir) && !existsSync(`${iso.dir}.dead`), `${how}: 임시 홈은 지워요`);
  }
});

test('재검토 A: 격리 안에서 sqlite 로그인 파일을 밖의 파일 링크로 바꿔도 읽지 않아요(Kiro 칸, 갱신 토큰 알림으로 끌려 들어오지 않음)', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  let sqlite;
  try { sqlite = await import('node:sqlite'); } catch { return t.skip('node:sqlite 없음'); }
  const home = mkdtempSync(join(root, 'home-'));
  const dir = join(home, 'Library/Application Support/kiro-cli');
  mkdirSync(dir, { recursive: true });
  const make = (file, refresh) => {
    const db = new sqlite.DatabaseSync(file);
    db.exec('create table auth_kv (key text primary key, value text); create table state (key text primary key, value blob)');
    db.prepare('insert into auth_kv values (?, ?)').run('kirocli:social:token', JSON.stringify({ access_token: 'a1', refresh_token: refresh }));
    db.close();
  };
  make(join(dir, 'data.sqlite3'), 'r1');
  const outside = mkdtempSync(join(root, 'outside-'));
  make(join(outside, 'other.sqlite3'), 'r-outside');
  const iso = await prepareIsolation('kiro', { bin: node, home });
  const target = join(iso.home, 'Library/Application Support/kiro-cli/data.sqlite3');
  runInside(iso, `const fs=require('fs');fs.rmSync(${JSON.stringify(target)});fs.symlinkSync(${JSON.stringify(join(outside, 'other.sqlite3'))},${JSON.stringify(target)});process.stdout.write('{}')`);
  const notices = [];
  await iso.cleanup({ notice: (x) => notices.push(x) });
  assert.deepEqual(notices, [], '링크 너머의 sqlite 를 읽어 "갱신 토큰이 바뀜"으로 보지 않아요');
  assert.ok(existsSync(join(outside, 'other.sqlite3')));
});

test('재검토 A: run 폴더 안 파일 읽기 도우미는 링크·중간 폴더 링크·하드 링크·밖 경로를 읽지 않아요(순수에 가까운 파일 시험)', async () => {
  const base = realpathSync(mkdtempSync(join(root, 'inrun-')));
  const outside = mkdtempSync(join(root, 'outside-'));
  writeFileSync(join(outside, 'secret.txt'), 'S');
  writeFileSync(join(base, 'ok.txt'), 'OK');
  symlinkSync(join(outside, 'secret.txt'), join(base, 'link.txt'));
  symlinkSync(outside, join(base, 'dirlink'));
  linkSync(join(outside, 'secret.txt'), join(base, 'hard.txt'));
  assert.equal(String(readInRun(base, join(base, 'ok.txt'))), 'OK');
  for (const p of [join(base, 'link.txt'), join(base, 'dirlink/secret.txt'), join(base, 'hard.txt'), join(outside, 'secret.txt'), join(base, '../x')]) assert.equal(readInRun(base, p), null, p);
});

// ── 2b 재검토 A(키체인): 정리 때 security delete-keychain 을 부르지 않아요(링크를 따라 밖의 파일을 지웠어요). 키체인 파일은 run 폴더와 함께 지워요.
test('재검토 A: 격리 코드에는 실행 뒤 임시 키체인 경로를 security 에 넘기는 곳이 없어요', () => {
  const src = readFileSync(new URL('../electron/ai/isolation.mjs', import.meta.url), 'utf8');
  assert.equal((src.match(/'delete-keychain'/g) || []).length, 1, '만들다 실패했을 때(안전 실행 전)만');
  assert.ok(!/keychainRead\([^)]*a\.to/.test(src), '실행 뒤 임시 키체인을 읽지 않아요');
  assert.ok(!/readOr\(a\.to\)|sqliteSnap\(a\.to/.test(src), 'run 폴더 안 파일은 readInRun 으로만');
});

// ── P4: 한 실행의 같은 임시 키체인에 항목 둘(Cursor 의 접근·갱신 토큰). security 는 가짜(keychainDeps)로만 불러요(실제 키체인을 건드리지 않음).
const fakeKeychain = (keychainDeps, { values = {}, addOk = () => true, list = [], readThrows = '' } = {}) => {
  const calls = [];
  Object.assign(keychainDeps, {
    read: async (ref) => { calls.push(['read', ref.service, ref.account]); if (ref.service === readThrows) throw new Error('read failed'); return Object.hasOwn(values, ref.service) ? values[ref.service] : null; },
    run: async (args) => { calls.push(['run', ...(args[0] === 'create-keychain' ? [args[0], args[1], '<pass>', ...args.slice(3)] : args)]); return args[0] === 'list-keychains' && args.length === 3 ? list.map((p) => `    "${p}"`).join('\n') : ''; },
    stdin: async (line) => { calls.push(['stdin', line]); return addOk(line); },
  });
  return calls;
};
const hex = (s) => Buffer.from(s, 'utf8').toString('hex');
const tempRun = () => join(root, 'runs', `run-${Math.random().toString(16).slice(2, 10)}`, 'home');

test('P4 키체인: 항목 하나(Antigravity 칸)는 예전과 똑같이 불러요(만들기 → 설정 → 넣기 → 검색 목록 되돌리기)', async () => {
  const { keychainDeps } = await import('../electron/ai/isolation.mjs');
  const prev = { ...keychainDeps };
  const tempHome = tempRun();
  const file = join(tempHome, 'Library/Keychains/login.keychain-db');
  const login = '/Users/me/Library/Keychains/login.keychain-db';
  const calls = fakeKeychain(keychainDeps, { values: { gemini: 'go-keyring-base64:eyJ0b2tlbiI6InQifQ==' }, list: [login, file] });
  try {
    const out = await copyAuth(resolveSpec('antigravity', { home: '/Users/me', tempHome }).auth, 'Antigravity');
    assert.equal(out.length, 1);
    assert.deepEqual(calls, [
      ['read', 'gemini', 'antigravity'],
      ['run', 'create-keychain', '-p', '<pass>', file],
      ['run', 'set-keychain-settings', file],
      ['stdin', `add-generic-password -A -a "antigravity" -s "gemini" -X ${hex('go-keyring-base64:eyJ0b2tlbiI6InQifQ==')} "${file}"`],
      ['run', 'list-keychains', '-d', 'user'],
      ['run', 'list-keychains', '-d', 'user', '-s', login],
    ]);
    // 넣기에 실패하면 지금처럼 그 자리에서 만든 키체인을 지우고 실패로 닫아요
    const failed = fakeKeychain(keychainDeps, { values: { gemini: 'v' }, addOk: () => false });
    await assert.rejects(copyAuth(resolveSpec('antigravity', { home: '/Users/me', tempHome: tempRun() }).auth), (e) => e.code === 'isolation');
    assert.deepEqual(failed.filter((c) => c[0] === 'run').map((c) => c[1]), ['create-keychain', 'set-keychain-settings', 'delete-keychain', 'list-keychains']);
  } finally { Object.assign(keychainDeps, prev); }
});

test('P4 키체인: Cursor 칸의 두 항목은 같은 임시 키체인 하나에 들어가요(만들기는 한 번, 넣기는 두 번)', async () => {
  const { keychainDeps } = await import('../electron/ai/isolation.mjs');
  const prev = { ...keychainDeps };
  const tempHome = tempRun();
  const file = join(tempHome, 'Library/Keychains/login.keychain-db');
  const at = jwt({ sub: 'u-1', exp: Math.floor(Date.now() / 1000) + 3600 });
  const rt = 'rt-Zx8Cv2Bn5Mq9Wl3Ek7Rj1Tp4Ys6';
  const calls = fakeKeychain(keychainDeps, { values: { 'cursor-access-token': at, 'cursor-refresh-token': rt } });
  try {
    forgetSecrets();
    const out = await copyAuth(resolveSpec('cursor', { home: '/Users/me', tempHome }).auth, 'Cursor');
    assert.deepEqual(out.map((a) => a.keychain?.service).filter(Boolean), ['cursor-access-token', 'cursor-refresh-token']);
    assert.equal(calls.filter((c) => c[1] === 'create-keychain').length, 1, '같은 실행의 같은 키체인은 한 번만 만들어요');
    assert.deepEqual(calls.filter((c) => c[0] === 'stdin').map((c) => c[1]), [
      `add-generic-password -A -a "cursor-user" -s "cursor-access-token" -X ${hex(at)} "${file}"`,
      `add-generic-password -A -a "cursor-user" -s "cursor-refresh-token" -X ${hex(rt)} "${file}"`,
    ]);
    assert.ok(!calls.some((c) => c[1] === 'delete-keychain'));
    assert.ok(knownSecrets().includes(at) && knownSecrets().includes(rt), '옮긴 토큰은 봇 답 검사(known)에 넘겨요');
    // 두 번째 넣기가 실패하면 실패로 닫아요(이미 만든 키체인은 run 폴더와 함께 지워요: delete-keychain 을 부르지 않음)
    const second = fakeKeychain(keychainDeps, { values: { 'cursor-access-token': at, 'cursor-refresh-token': rt }, addOk: (line) => !line.includes('cursor-refresh-token') });
    await assert.rejects(copyAuth(resolveSpec('cursor', { home: '/Users/me', tempHome: tempRun() }).auth), (e) => e.code === 'isolation');
    assert.ok(!second.some((c) => c[1] === 'delete-keychain'));
    // 다른 자리(to)면 따로 만들고, 다른 실행(copyAuth 한 번)은 같은 경로라도 새로 만들어요
    const twoFiles = fakeKeychain(keychainDeps, { values: { a: 'v1', b: 'v2' } });
    const base = tempRun();
    await copyAuth([{ keychain: { service: 'a', account: 'u' }, store: 'keychain', to: join(base, 'k1.keychain-db') }, { keychain: { service: 'b', account: 'u' }, store: 'keychain', to: join(base, 'k2.keychain-db') }]);
    assert.equal(twoFiles.filter((c) => c[1] === 'create-keychain').length, 2);
    const again = fakeKeychain(keychainDeps, { values: { a: 'v1' } });
    const one = [{ keychain: { service: 'a', account: 'u' }, store: 'keychain', to: join(base, 'k3.keychain-db') }];
    await copyAuth(one); await copyAuth(one);
    assert.equal(again.filter((c) => c[1] === 'create-keychain').length, 2, '같은 실행 안에서만 이어 넣어요');
    // 로그인 전(항목 없음)은 지금처럼 로그인이 필요하다고 닫아요
    fakeKeychain(keychainDeps, { values: {} });
    await assert.rejects(copyAuth(resolveSpec('cursor', { home: '/Users/me', tempHome: tempRun() }).auth), (e) => e.code === 'isolation' && /로그인/.test(e.message));
  } finally { Object.assign(keychainDeps, prev); forgetSecrets(); }
});

// ── P4 고침 1: 로그인 남은 시간(expiry). 격리 안에서 토큰을 갱신하지 않게, 실행 전에 접근 토큰(JWT exp)이 minSec 보다 짧게 남았으면 아무것도 만들지 않고 닫아요.
test('P4 고침 I1: expiry 칸은 JWT exp 가 minSec 보다 적게 남았거나 풀 수 없으면 아무것도 만들기 전에 닫고, 토큰은 글에 넣지 않아요', async () => {
  const { keychainDeps } = await import('../electron/ai/isolation.mjs');
  const prev = { ...keychainDeps };
  const now = Math.floor(Date.now() / 1000);
  const auth = () => resolveSpec('cursor', { home: '/Users/me', tempHome: tempRun() }).auth;
  try {
    for (const [why, token] of [
      ['899초 남음', jwt({ sub: 'u', exp: now + 899 })], ['끝남', jwt({ sub: 'u', exp: now - 10 })], ['exp 없음', jwt({ sub: 'u' })],
      ['exp 가 숫자가 아님', jwt({ sub: 'u', exp: 'soon' })], ['JWT 가 아님', 'at-Xk3Lm9Qw2Er8Ty5Ui1Op7As4Df0Gh6'],
    ]) {
      const calls = fakeKeychain(keychainDeps, { values: { 'cursor-access-token': token, 'cursor-refresh-token': 'rt-Zx8Cv2Bn5Mq9Wl3Ek7Rj1Tp4Ys6' } });
      await assert.rejects(copyAuth(auth(), 'Cursor'), (e) => {
        assert.equal(e.code, 'isolation', why);
        assert.match(e.message, /^Cursor를 한 번 실행하면 이어서 할 수 있어요\.$/, why);
        assert.ok(!e.message.includes(token) && !e.message.includes(String(now + 899)), `${why}: 토큰·시각을 글에 넣지 않아요`);
        return true;
      });
      assert.ok(!calls.some((c) => c[0] === 'stdin' || c[1] === 'create-keychain'), `${why}: 임시 키체인을 만들지 않아요`);
    }
    const ok = fakeKeychain(keychainDeps, { values: { 'cursor-access-token': jwt({ sub: 'u', exp: now + 3600 }), 'cursor-refresh-token': 'rt-1' } });
    assert.equal((await copyAuth(auth(), 'Cursor')).filter((a) => a.store === 'keychain').length, 2, '3600초 남으면 옮겨요');
    assert.equal(ok.filter((c) => c[0] === 'read' && c[1] === 'cursor-access-token').length, 1, '접근 토큰은 한 번만 읽어요(확인한 값 그대로 옮김)');
    // 칸 모양이 틀리면 닫아요(점 경로 JSON 은 받아요)
    const item = (expiry) => [{ keychain: { service: 's', account: 'a' }, store: 'keychain', to: join(tempRun(), 'k.keychain-db'), expiry }];
    for (const bad of [{ jwt: 5, minSec: 900 }, { jwt: '', minSec: -1 }, { jwt: '', minSec: 'x' }, { jwt: '' }, 'yes', null, []]) {
      fakeKeychain(keychainDeps, { values: { s: jwt({ exp: now + 3600 }) } });
      await assert.rejects(copyAuth(item(bad), 'X'), (e) => e.code === 'isolation', JSON.stringify(bad));
    }
    fakeKeychain(keychainDeps, { values: { s: JSON.stringify({ o: { at: jwt({ exp: now + 3600 }) } }) } });
    await copyAuth(item({ jwt: 'o.at', minSec: 900 }), 'X');
    fakeKeychain(keychainDeps, { values: { s: JSON.stringify({ o: { at: jwt({ exp: now + 60 }) } }) } });
    await assert.rejects(copyAuth(item({ jwt: 'o.at', minSec: 900 }), 'X'), (e) => e.code === 'isolation');
  } finally { Object.assign(keychainDeps, prev); forgetSecrets(); }
});

// ── P4 고침 2: 런처의 변수(launch.env·Homebrew 래퍼 변수)는 안전 실행이 정하는 값(HOME·PATH·TMPDIR·SHELL·XDG_*·OHABOUT_ISOLATED)을 이기지 못해요.
test('P4 고침 I2: 격리 환경은 런처 변수를 먼저 두고 안전 값으로 덮어요', () => {
  const env = isolatedEnv({}, { home: '/private/tmp/r/home', tmp: '/private/tmp/r/tmp', launcher: { command: '/opt/x/node', exec: ['/opt/x/node'], env: { HOME: '/Users/me', PATH: '/evil', TMPDIR: '/evil/', SHELL: '/bin/sh', XDG_CONFIG_HOME: '/Users/me/.config', OHABOUT_ISOLATED: '0', AGENT_INVOKED_AS: 'agent' } }, spec: { pass: [], env: {} } });
  assert.equal(env.HOME, '/private/tmp/r/home');
  assert.equal(env.PATH, '/opt/x:/usr/bin:/bin');
  assert.equal(env.TMPDIR, '/private/tmp/r/tmp/');
  assert.equal(env.SHELL, '/bin/false');
  assert.equal(env.XDG_CONFIG_HOME, '/private/tmp/r/home/.config');
  assert.equal(env.OHABOUT_ISOLATED, '1');
  assert.equal(env.AGENT_INVOKED_AS, 'agent', '다른 런처 변수는 그대로 넘겨요');
});

// ── P4 고침 3: --version 확인은 앱을 멈추지 않게(비동기) 하고, 실제 경로·inode·크기·바뀐 시각이 같으면 다시 부르지 않아요(성공만 기억).
test('P4 고침 M3: 런처 판 확인은 비동기이고, 같은 파일이면 성공을 기억하고, 바뀌거나 실패하면 다시 확인해요', async () => {
  const { launcherDeps } = await import('../electron/ai/isolation.mjs');
  const d = realpathSync(mkdtempSync(join(root, 'ver-')));
  const count = join(d, 'count');
  const okRt = put(join(d, 'rt-ok'), `#!/bin/sh\necho x >> "${count}"\nexit 0\n`);
  const lines = () => (existsSync(count) ? readFileSync(count, 'utf8').split('\n').filter(Boolean).length : 0);
  const pending = launcherDeps.versionOk(okRt, ['--flag', '--version']);
  assert.ok(pending instanceof Promise, '앱의 메인 스레드를 막지 않아요(execFileSync 아님)');
  assert.equal(await pending, true);
  assert.equal(await launcherDeps.versionOk(okRt, ['--flag', '--version']), true);
  assert.equal(lines(), 1, '같은 파일·같은 인자는 다시 부르지 않아요');
  assert.equal(await launcherDeps.versionOk(okRt, ['--version']), true);
  assert.equal(lines(), 2, '인자가 다르면 따로 확인해요');
  utimesSync(okRt, new Date(), new Date(Date.now() + 5000));
  assert.equal(await launcherDeps.versionOk(okRt, ['--flag', '--version']), true);
  assert.equal(lines(), 3, '파일이 바뀌면(바뀐 시각) 다시 확인해요');
  const bad = put(join(d, 'rt-bad'), `#!/bin/sh\necho x >> "${count}"\nexit 3\n`);
  assert.equal(await launcherDeps.versionOk(bad, ['--version']), false);
  assert.equal(await launcherDeps.versionOk(bad, ['--version']), false);
  assert.equal(lines(), 5, '실패는 기억하지 않아요');
  assert.equal(await launcherDeps.versionOk(join(d, 'none'), ['--version']), false);
});

// ── P4 고침 4: 로그인 옮기기가 중간에 실패해도(copied 가 비어 있어도) 키체인 항목이 있는 칸이면 검색 목록을 한 번 더 정리해요.
test('P4 고침 M4: 키체인 칸의 로그인 옮기기가 실패하면 실패 길에서도 검색 목록을 정리해요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { keychainDeps, launcherDeps } = await import('../electron/ai/isolation.mjs');
  const prev = { ...keychainDeps };
  const prevL = { ...launcherDeps };
  launcherDeps.versionOk = async () => true;
  const b = agentBundle();
  const home = mkdtempSync(join(root, 'home-'));
  const at = jwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
  const listCalls = (calls, from) => calls.slice(from).filter((c) => c[0] === 'run' && c[1] === 'list-keychains').length;
  try {
    // 두 번째 항목 읽기가 던짐: 첫 항목의 키체인은 이미 만들었고 copied 는 비어 있어요
    const c1 = fakeKeychain(keychainDeps, { values: { 'cursor-access-token': at }, readThrows: 'cursor-refresh-token' });
    await assert.rejects(prepareIsolation('cursor', { bin: b.link, home }), /read failed/);
    const at1 = c1.findIndex((c) => c[0] === 'read' && c[1] === 'cursor-refresh-token');
    assert.ok(at1 > 0 && listCalls(c1, at1) >= 1, '던진 뒤 검색 목록을 정리해요');
    // 두 번째 넣기가 던짐
    const c2 = fakeKeychain(keychainDeps, { values: { 'cursor-access-token': at, 'cursor-refresh-token': 'rt-1' } });
    keychainDeps.stdin = async (line) => { c2.push(['stdin', line]); if (line.includes('cursor-refresh-token')) throw new Error('add failed'); return true; };
    await assert.rejects(prepareIsolation('cursor', { bin: b.link, home }), /add failed/);
    const at2 = c2.findLastIndex((c) => c[0] === 'stdin');
    assert.equal(listCalls(c2, at2), 2, '넣기 자리의 되돌리기에 더해, 실패 길에서 한 번 더');
  } finally { Object.assign(keychainDeps, prev); Object.assign(launcherDeps, prevL); }
});

// ── P4 고침 2회차(재검토 Minor)
test('P4 고침2 M1: sqlite 칸에 expiry 가 있으면 건너뛰지 않고 닫아요(아무것도 만들지 않음)', async () => {
  const d = mkdtempSync(join(root, 'sq-exp-'));
  const from = join(d, 'data.sqlite3');
  writeFileSync(from, '');
  const to = join(d, 'out', 'data.sqlite3');
  await assert.rejects(copyAuth([{ from, to, kind: 'sqlite', tables: { auth_kv: null }, key: 'key', expiry: { jwt: '', minSec: 900 } }], 'Kiro'), (e) => e.code === 'isolation' && /^Kiro를 한 번 실행하면 이어서 할 수 있어요\.$/.test(e.message));
  assert.ok(!existsSync(to) && !existsSync(dirname(to)), '임시 홈에 아무것도 만들지 않아요');
});

test('P4 고침2 M2: 판 확인 기억은 ctime 이 바뀌면(바뀐 시각은 그대로여도) 다시 확인해요', async () => {
  const { launcherDeps } = await import('../electron/ai/isolation.mjs');
  const d = realpathSync(mkdtempSync(join(root, 'ver-c-')));
  const count = join(d, 'count');
  const rt = put(join(d, 'rt'), `#!/bin/sh\necho x >> "${count}"\nexit 0\n`);
  const lines = () => readFileSync(count, 'utf8').split('\n').filter(Boolean).length;
  assert.equal(await launcherDeps.versionOk(rt, ['--version']), true);
  assert.equal(await launcherDeps.versionOk(rt, ['--version']), true);
  assert.equal(lines(), 1);
  const before = statSync(rt);
  await new Promise((r) => setTimeout(r, 20));
  chmodSync(rt, 0o755); // 내용·크기·mtime 은 그대로, ctime 만 바뀜
  const after = statSync(rt);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.notEqual(after.ctimeMs, before.ctimeMs);
  assert.equal(await launcherDeps.versionOk(rt, ['--version']), true);
  assert.equal(lines(), 2, 'ctime 이 바뀌면 다시 확인해요');
});

test('P4 고침2 M3: Homebrew 래퍼의 변수 가운데 막힌 이름(NODE_*·DYLD_* 등)은 빼고, 나머지는 넘기고 래퍼는 그대로 풀어요', async () => {
  const d = mkdtempSync(join(root, 'wrap-'));
  const real = put(join(d, 'agent-real'), MACHO);
  const wrap = put(join(d, 'agy'), `#!/bin/bash\nAGY_CLI_DISABLE_AUTO_UPDATE="true" NODE_OPTIONS="--require /tmp/x.js" DYLD_INSERT_LIBRARIES="/tmp/x.dylib" HOME="/tmp" exec "${real}" "$@"\n`);
  const w = await resolveLauncher(wrap);
  assert.ok(w, '래퍼는 실패하지 않고 풀려요');
  assert.equal(w.command, realpathSync(real));
  assert.deepEqual(w.env, { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' });
});

test('P4 Cursor 칸: launch 힌트(상대 이름만·판 폴더 없음)와 키체인 두 항목(같은 임시 키체인, 돌려놓기 없음), 다른 플랫폼에는 힌트가 없어요(순수)', () => {
  const cursor = AGENT_PLATFORMS.find((p) => p.id === 'cursor').isolation;
  assert.deepEqual(cursor.launch, { runtime: 'node', entry: 'index.js', flags: ['--disable-sigusr1', '--use-system-ca'], env: { CURSOR_INVOKED_AS: 'cursor-agent' }, exec: ['rg'] });
  assert.ok(!JSON.stringify(cursor.launch).includes('/'), '경로 없이 이름만');
  assert.ok(!/\d{4}\.\d{1,2}\.\d{1,2}|Caskroom|homebrew/i.test(JSON.stringify(cursor)), '판·설치 폴더 이름 없음');
  const kc = cursor.auth.filter((a) => a.keychain);
  assert.deepEqual(kc.map((a) => a.keychain), [{ service: 'cursor-access-token', account: 'cursor-user' }, { service: 'cursor-refresh-token', account: 'cursor-user' }]);
  for (const a of kc) {
    assert.equal(a.store, 'keychain');
    assert.equal(a.to, 'Library/Keychains/login.keychain-db', '같은 임시 키체인(임시 홈의 기본 키체인 자리)');
    assert.equal(a.sync, undefined, '토큰 모양을 확인하기 전에는 돌려놓지 않아요');
    assert.ok(!a.optional);
  }
  assert.deepEqual(kc[0].expiry, { jwt: '', minSec: 900 }, '접근 토큰(JWT)은 남은 시간이 15분보다 적으면 실행하지 않아요');
  assert.equal(kc[1].expiry, undefined);
  for (const id of ['claude', 'antigravity', 'codex', 'kiro', 'grok']) assert.ok(AGENT_PLATFORMS.find((p) => p.id === id).isolation.auth.every((a) => a.expiry === undefined), id);
  assert.ok(cursor.mach.includes('keychain') && cursor.exec.includes('/usr/bin/security'));
  assert.ok(cursor.auth.some((a) => a.from === '~/.cursor/cli-config.json'), '설정 파일은 그대로');
  const spec = resolveSpec('cursor', { home: '/Users/me', tempHome: '/private/tmp/run/home' });
  assert.equal(spec.keychain, true);
  // Grok 2.x 백그라운드 서비스 소켓(SUN_LEN 104바이트를 넘지 않게, 2026-12-16)
  const grok = resolveSpec('grok', { home: '/Users/me', tempHome: '/private/var/x/run-1/home', shortDir: '/private/tmp/oha-run-1' });
  assert.equal(grok.env.GROK_AGENT_HOST_SOCKET, '/private/tmp/oha-run-1/agent-host.sock');
  assert.equal(grok.short, true);
  for (const p of AGENT_PLATFORMS) if (!['cursor', 'grok'].includes(p.id)) assert.equal(p.isolation.launch, undefined, p.id);
});

test('P4 prepareIsolation: Cursor 꼴 런처는 힌트로 풀어 sandbox-exec 아래 런타임을 바로 띄우고, 번들 rg 만 실행을 열어요(가짜 키체인·가짜 --version)', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { keychainDeps, launcherDeps } = await import('../electron/ai/isolation.mjs');
  const prev = { ...keychainDeps };
  const prevL = { ...launcherDeps };
  fakeKeychain(keychainDeps, { values: { 'cursor-access-token': jwt({ exp: Math.floor(Date.now() / 1000) + 3600 }), 'cursor-refresh-token': 'rt-1' } });
  const versions = [];
  launcherDeps.versionOk = (cmd, args) => { versions.push([cmd, args]); return true; };
  const b = agentBundle();
  const home = mkdtempSync(join(root, 'home-'));
  try {
    const iso = await prepareIsolation('cursor', { bin: b.link, home });
    try {
      const w = iso.wrap(['--disable-auto-update', 'acp']);
      assert.deepEqual(w.args, ['-f', iso.profilePath, join(b.dist, 'node'), '--disable-sigusr1', '--use-system-ca', join(b.dist, 'index.js'), '--disable-auto-update', 'acp']);
      assert.equal(iso.env.CURSOR_INVOKED_AS, 'cursor-agent');
      assert.ok(iso.exec.includes(join(b.dist, 'rg')) && !iso.exec.includes(join(b.dist, 'askpass')) && iso.exec.includes('/usr/bin/security'));
      assert.ok(!/\(allow process-exec[^\n]*subpath/.test(iso.profile), '폴더째 실행을 열지 않아요');
      assert.ok(/\(allow process-exec [^\n]*"[^"]*\/dist\/rg"/.test(iso.profile));
      assert.equal(iso.keychain, true);
      assert.deepEqual(versions, [[join(b.dist, 'node'), ['--disable-sigusr1', '--use-system-ca', '--version']]]);
    } finally { await iso.cleanup(); }
    // 확인이 실패하면 지금처럼 셸 스크립트 문구로 닫혀요
    launcherDeps.versionOk = () => false;
    await assert.rejects(prepareIsolation('cursor', { bin: b.link, home }), (e) => e.code === 'isolation' && /셸 스크립트/.test(e.message));
  } finally { Object.assign(keychainDeps, prev); Object.assign(launcherDeps, prevL); }
});

// ── P5: 유닉스 소켓 경로가 긴 임시 홈에서는 CLI 가 /tmp 로 물러나요(macOS 소켓 경로 104바이트). 칸의 env 에 '$SHORT' 를 적으면
// 이 실행만 쓰는 짧은 폴더(/private/tmp/oha-run-<실행 번호>)를 만들어 쓰기·소켓을 그 폴더에만 열어요.
test('P5 프로파일: socketDirs 는 그 폴더 아래 유닉스 소켓 bind·connect 만 열고, 없으면 소켓 bind 줄이 없어요(순수)', () => {
  const p = sandboxProfile({ write: ['/private/tmp/oha-run-1'], socketDirs: ['/private/tmp/oha-run-1'] });
  assert.ok(p.includes('(allow network-bind (local unix-socket (subpath "/private/tmp/oha-run-1")))'));
  assert.ok(p.includes('(allow network-outbound (remote unix-socket (subpath "/private/tmp/oha-run-1")))'));
  const none = sandboxProfile({ write: ['/private/tmp/run-1'] });
  assert.ok(!/network-bind[^\n]*unix-socket/.test(none) && !/remote unix-socket \(subpath/.test(none), '칸이 원하지 않으면 소켓을 열지 않아요');
});

test('P5 칸: Cursor·Grok 만 $SHORT(짧은 폴더)를 쓰고, resolveSpec 은 짧은 폴더로 바꿔요(순수)', () => {
  const cursor = AGENT_PLATFORMS.find((p) => p.id === 'cursor').isolation;
  assert.deepEqual(cursor.env, { CURSOR_DATA_DIR: '$SHORT' });
  const spec = resolveSpec('cursor', { home: '/Users/me', tempHome: '/private/var/x/run-1/home', shortDir: '/private/tmp/oha-run-1' });
  assert.equal(spec.env.CURSOR_DATA_DIR, '/private/tmp/oha-run-1');
  assert.equal(spec.short, true);
  // Grok 2.x 백그라운드 서비스 소켓(SUN_LEN 104바이트를 넘지 않게, 2026-12-16)
  const grok = resolveSpec('grok', { home: '/Users/me', tempHome: '/private/var/x/run-1/home', shortDir: '/private/tmp/oha-run-1' });
  assert.equal(grok.env.GROK_AGENT_HOST_SOCKET, '/private/tmp/oha-run-1/agent-host.sock');
  assert.equal(grok.short, true);
  for (const p of AGENT_PLATFORMS) if (!['cursor', 'grok'].includes(p.id)) assert.equal(resolveSpec(p.id, { home: '/Users/me', tempHome: '/r/home', shortDir: '/s' })?.short ?? false, false, p.id);
});

test('P5 실제 sandbox-exec: socketDirs 폴더 안에서는 소켓을 열고 붙고, 쓰기만 연 폴더에서는 막혀요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const libs = dylibClosure([node]).files;
  const dir = realpathSync(mkdtempSync('/private/tmp/oha-test-'));
  const run = (socketDirs) => {
    const sb = `${dir}.sb`;
    writeFileSync(sb, sandboxProfile({ exec: [node], libs, write: [dir], socketDirs }));
    const code = `const net=require('net');const p=${JSON.stringify(join(dir, 'w.sock'))};require('fs').rmSync(p,{force:true});const s=net.createServer(c=>c.end('ok'));s.on('error',e=>{process.stdout.write('bind:'+e.code);process.exit(0)});s.listen(p,()=>{const c=net.connect(p);c.on('data',d=>{process.stdout.write(String(d));process.exit(0)});c.on('error',e=>{process.stdout.write('connect:'+e.code);process.exit(0)})});`;
    try { return execFileSync('/usr/bin/sandbox-exec', ['-f', sb, node, '-e', code], { env: { PATH: '/usr/bin:/bin', HOME: dir }, timeout: 30e3 }).toString(); } finally { rmSync(sb, { force: true }); }
  };
  try {
    assert.equal(run([]), 'bind:EPERM', '쓰기만 연 폴더에서는 소켓을 열지 못해요(고치기 전 Cursor 의 다음 실패)');
    assert.equal(run([dir]), 'ok');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('P5 prepareIsolation: $SHORT 칸은 /private/tmp 에 이 실행만 쓰는 짧은 폴더(0700)를 만들어 쓰기·소켓을 열고, 끝나면 지워요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { keychainDeps, launcherDeps } = await import('../electron/ai/isolation.mjs');
  const prev = { ...keychainDeps };
  const prevL = { ...launcherDeps };
  fakeKeychain(keychainDeps, { values: { 'cursor-access-token': jwt({ exp: Math.floor(Date.now() / 1000) + 3600 }), 'cursor-refresh-token': 'rt-1' } });
  launcherDeps.versionOk = () => true;
  const b = agentBundle();
  const home = mkdtempSync(join(root, 'home-'));
  try {
    const iso = await prepareIsolation('cursor', { bin: b.link, home });
    const short = iso.env.CURSOR_DATA_DIR;
    try {
      assert.match(short, /^\/private\/tmp\/oha-run-[0-9a-f]{16}$/);
      assert.ok(join(short, 'projects').length <= 83, 'CLI 가 /tmp 로 물러나지 않을 만큼 짧아요');
      const st = lstatSync(short);
      assert.ok(st.isDirectory() && !st.isSymbolicLink());
      assert.equal(st.mode & 0o777, 0o700, '다른 사용자는 들어오지 못해요');
      assert.equal(st.uid, process.getuid());
      assert.equal(short.slice(-16), iso.dir.slice(-16), '실행 번호로 run 폴더와 짝을 지어요');
      assert.ok(iso.profile.includes(`(allow file-read* file-write* file-map-executable file-ioctl (subpath ${sbString(iso.dir)}) (subpath ${sbString(short)}))`));
      assert.ok(iso.profile.includes(`(allow network-bind (local unix-socket (subpath ${sbString(short)})))`));
      assert.ok(iso.profile.includes(`(allow network-outbound (remote unix-socket (subpath ${sbString(short)})))`));
      assert.ok(!iso.profile.includes('/tmp/.cursor'), '/tmp/.cursor 는 열지 않아요');
      assert.equal(iso.env.TMPDIR, `${iso.tmp}/`, '안전 값(임시 폴더)은 그대로');
    } finally { await iso.cleanup(); }
    assert.ok(!existsSync(short), '끝나면 짧은 폴더도 지워요');
    // 다른 칸(짧은 폴더를 원하지 않음)은 /private/tmp 에 아무것도 만들지 않아요(함께 도는 다른 시험의 것은 세지 않게 이 실행의 이름만)
    const other = await prepareIsolation('opencode', { bin: node, home });
    try {
      assert.match(other.dir, /run-[0-9a-f]{16}$/);
      assert.ok(!existsSync(`/private/tmp/oha-run-${other.dir.slice(-16)}`));
      assert.ok(!/unix-socket \(subpath/.test(other.profile));
    } finally { await other.cleanup(); }
  } finally { Object.assign(keychainDeps, prev); Object.assign(launcherDeps, prevL); }
});

test('P5 남은 짧은 폴더: 주인이 끝난 실행의 것은 지우고, 지금 쓰는 실행·남의 이름·링크는 건드리지 않아요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { keychainDeps, launcherDeps } = await import('../electron/ai/isolation.mjs');
  const prev = { ...keychainDeps };
  const prevL = { ...launcherDeps };
  fakeKeychain(keychainDeps, { values: { 'cursor-access-token': jwt({ exp: Math.floor(Date.now() / 1000) + 3600 }), 'cursor-refresh-token': 'rt-1' } });
  launcherDeps.versionOk = () => true;
  const b = agentBundle();
  const home = mkdtempSync(join(root, 'home-'));
  const id = randomBytes(8).toString('hex'); // 여러 자리에서 함께 돌려도 부딪히지 않게
  const stale = `/private/tmp/oha-run-${id}`;
  const linkId = randomBytes(8).toString('hex');
  const link = `/private/tmp/oha-run-${linkId}`;
  const target = mkdtempSync(join(root, 'target-'));
  writeFileSync(join(target, 'keep.txt'), 'x');
  try {
    mkdirSync(stale, { mode: 0o700 });
    writeFileSync(join(stale, 'worker.log'), 'x');
    mkdirSync(join(root, 'runs'), { recursive: true });
    writeFileSync(join(root, 'runs', `run-${id}.owner`), '999999');
    symlinkSync(target, link);
    const iso = await prepareIsolation('cursor', { bin: b.link, home });
    try {
      sweepIsolation();
      assert.ok(!existsSync(stale), '주인이 끝난 실행의 짧은 폴더는 지워요');
      assert.ok(existsSync(iso.env.CURSOR_DATA_DIR), '지금 쓰는 실행의 짧은 폴더는 남겨요');
      assert.ok(existsSync(join(target, 'keep.txt')), '링크는 따라가지 않아요');
    } finally { await iso.cleanup(); }
  } finally {
    rmSync(stale, { recursive: true, force: true }); rmSync(link, { force: true });
    Object.assign(keychainDeps, prev); Object.assign(launcherDeps, prevL);
  }
});

// ── P5 고침 1
test('P5 고침 I1: 주인 표시가 없는 짧은 폴더는 표지를 가진 프로세스가 있거나 6시간이 안 됐으면 두고, 오래되고 아무도 쓰지 않으면 지워요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { runProcesses } = await import('../electron/ai/isolation.mjs');
  const mk = (id, ageH) => { const d = `/private/tmp/oha-run-${id}`; mkdirSync(d, { mode: 0o700 }); writeFileSync(join(d, 'w.log'), 'x'); const at = new Date(Date.now() - ageH * 3600e3); utimesSync(d, at, at); return d; };
  const fresh = mk(randomBytes(8).toString('hex'), 1); // 다른 격리 루트(다른 앱·시험)의 막 만든 실행
  const old = mk(randomBytes(8).toString('hex'), 7);
  const liveId = randomBytes(8).toString('hex');
  const busy = mk(liveId, 7);
  const holder = spawn(node, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore', detached: true, env: { ...process.env, OHABOUT_RUN: liveId } });
  holder.unref();
  try {
    await new Promise((r) => setTimeout(r, 300));
    const envVisible = (runProcesses(liveId) || []).some((x) => x.pid === holder.pid);
    sweepIsolation();
    assert.ok(existsSync(fresh), '주인 표시가 없어도 6시간이 안 된 것은 두어요');
    assert.ok(!existsSync(old), '오래되고 표지를 가진 프로세스가 없으면 지워요');
    if (envVisible) assert.ok(existsSync(busy), '표지를 가진 프로세스가 살아 있으면 오래돼도 두어요');
    else t.diagnostic('ps -E 로 환경 표지가 보이지 않아 살아 있는 실행 확인은 건너뛰어요');
  } finally {
    try { process.kill(holder.pid, 'SIGKILL'); } catch { /* 이미 끝남 */ }
    for (const d of [fresh, old, busy]) rmSync(d, { recursive: true, force: true });
  }
});

test('P5 고침 I2: Cursor 설정은 cursor-agent 가 읽는 자리(XDG_CONFIG_HOME/cursor)에 모델·개인정보 모드만 옮기고, 승인·샌드박스·권한·계정 칸은 옮기지 않아요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { keychainDeps, launcherDeps } = await import('../electron/ai/isolation.mjs');
  const prev = { ...keychainDeps };
  const prevL = { ...launcherDeps };
  fakeKeychain(keychainDeps, { values: { 'cursor-access-token': jwt({ exp: Math.floor(Date.now() / 1000) + 3600 }), 'cursor-refresh-token': 'rt-1' } });
  launcherDeps.versionOk = () => true;
  const b = agentBundle();
  const home = mkdtempSync(join(root, 'home-'));
  mkdirSync(join(home, '.cursor'));
  writeFileSync(join(home, '.cursor', 'cli-config.json'), JSON.stringify({ version: 1, model: { modelId: 'm-1' }, selectedModel: { modelId: 'm-1', parameters: [] }, privacyCache: { ghostMode: true, privacyMode: 2, updatedAt: 1 },
    approvalMode: 'unrestricted', sandbox: { mode: 'disabled', networkAccess: 'all' }, permissions: { allow: ['Shell(*)'], deny: [] }, authInfo: { email: 'me@example.com', userId: 7 }, autoAcceptWebSearch: true }));
  try {
    const iso = await prepareIsolation('cursor', { bin: b.link, home });
    try {
      assert.equal(iso.env.CURSOR_CONFIG_DIR, undefined, '설정 폴더는 XDG_CONFIG_HOME 기준(cursor-agent: CURSOR_CONFIG_DIR → XDG_CONFIG_HOME/cursor → ~/.cursor)');
      const where = join(iso.env.XDG_CONFIG_HOME, 'cursor', 'cli-config.json');
      assert.ok(where.startsWith(`${iso.home}/`));
      const got = JSON.parse(readFileSync(where, 'utf8'));
      assert.deepEqual(got, { model: { modelId: 'm-1' }, selectedModel: { modelId: 'm-1', parameters: [] }, privacyCache: { ghostMode: true, privacyMode: 2, updatedAt: 1 } });
      assert.ok(!existsSync(join(iso.home, '.cursor', 'cli-config.json')), '읽지 않는 자리에는 두지 않아요');
    } finally { await iso.cleanup(); }
  } finally { Object.assign(keychainDeps, prev); Object.assign(launcherDeps, prevL); }
});

test('P5 고침 M3: 어느 칸의 env 도 안전 값(HOME·TMPDIR·PATH·XDG_*·OHABOUT_* 등)을 덮지 않고, 덮으려 하면 resolveSpec 이 닫아요', async () => {
  const { LAUNCHER_ENV_BLOCKED } = await import('../electron/ai/isolation.mjs');
  for (const p of AGENT_PLATFORMS) for (const k of Object.keys(p.isolation?.env || {})) assert.ok(!LAUNCHER_ENV_BLOCKED.test(k), `${p.id}: ${k}`);
  const env = AGENT_PLATFORMS.find((p) => p.id === 'cursor').isolation.env;
  for (const k of ['HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'OHABOUT_RUN', 'PATH']) {
    env[k] = '/x';
    try { assert.equal(resolveSpec('cursor', { home: '/Users/me', tempHome: '/r/home' }), null, k); } finally { delete env[k]; }
  }
  assert.ok(resolveSpec('cursor', { home: '/Users/me', tempHome: '/r/home' }));
});

test('P5 고침 M4: 정리 뒤에도 짧은 폴더가 남으면 폴더 이름만 담아 알려요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { keychainDeps, launcherDeps } = await import('../electron/ai/isolation.mjs');
  const prev = { ...keychainDeps };
  const prevL = { ...launcherDeps };
  fakeKeychain(keychainDeps, { values: { 'cursor-access-token': jwt({ exp: Math.floor(Date.now() / 1000) + 3600 }), 'cursor-refresh-token': 'rt-1' } });
  launcherDeps.versionOk = () => true;
  const b = agentBundle();
  const home = mkdtempSync(join(root, 'home-'));
  let short = '';
  try {
    const iso = await prepareIsolation('cursor', { bin: b.link, home });
    short = iso.env.CURSOR_DATA_DIR;
    mkdirSync(join(short, 'stuck'));
    writeFileSync(join(short, 'stuck', 'f'), 'x');
    chmodSync(join(short, 'stuck'), 0o500); // 안의 파일을 지우지 못하게
    const warned = [];
    await iso.cleanup({ warn: (m) => warned.push(m) });
    assert.ok(existsSync(short));
    const name = short.split('/').at(-1);
    assert.equal(warned.filter((m) => m.includes(name)).length, 1, warned.join(' | '));
    assert.ok(warned.every((m) => !m.includes('/private/tmp')), '폴더 이름만');
    assert.ok(!existsSync(iso.dir), 'run 폴더는 그대로 지워요');
  } finally {
    if (short) { try { chmodSync(join(short, 'stuck'), 0o700); } catch { /* 없음 */ } rmSync(short, { recursive: true, force: true }); }
    Object.assign(keychainDeps, prev); Object.assign(launcherDeps, prevL);
  }
});

// ── 2b 재검토 D: Codex 돌려놓기는 원본이 링크면 쓰지 않아요(이름 바꾸기로 링크가 일반 파일이 되지 않게)
test('재검토 D: 원래 로그인 파일이 링크면 돌려놓지 않고 알려요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const home = mkdtempSync(join(root, 'home-'));
  mkdirSync(join(home, '.codex'), { recursive: true });
  const store = join(home, 'real-auth.json');
  writeFileSync(store, JSON.stringify(authFile()));
  symlinkSync(store, join(home, '.codex/auth.json'));
  const iso = await prepareIsolation('codex', { bin: node, home });
  writeFileSync(join(iso.home, '.codex/auth.json'), JSON.stringify(authFile({ tokens: { refresh_token: 'rt-2' } })));
  const notices = [];
  await iso.cleanup({ notice: (x) => notices.push(x) });
  assert.ok(lstatSync(join(home, '.codex/auth.json')).isSymbolicLink(), '링크는 그대로');
  assert.equal(JSON.parse(readFileSync(store, 'utf8')).tokens.refresh_token, 'rt-1');
  assert.match(notices.join('\n'), /Codex에 다시 로그인해야 할 수 있어요/);
});

// ── 2b 재검토 E: 다른 ohabout 이 막 만드는 임시 홈(주인 표시만 있고 폴더는 아직 없음·주인이 살아 있음)은 정리하지 않아요
test('재검토 E: 주인 표시가 먼저 있고 주인이 살아 있으면 정리하지 않아요(폴더를 만들기 전·뒤 모두)', async () => {
  const runs = realpathSync(mkdtempSync(join(root, 'runs-e-')));
  setIsolationRoot(runs);
  try {
    const other = process.ppid; // 살아 있는 다른 프로세스
    writeFileSync(join(runs, 'run-aaaa.owner'), String(other));
    mkdirSync(join(runs, 'run-bbbb'));
    writeFileSync(join(runs, 'run-bbbb.owner'), String(other));
    mkdirSync(join(runs, 'run-cccc'));
    writeFileSync(join(runs, 'run-cccc.owner'), '999999');
    mkdirSync(join(runs, 'run-dddd.dead'));
    sweepIsolation();
    assert.ok(existsSync(join(runs, 'run-aaaa.owner')), '만드는 중(주인 표시만)인 것은 남겨요');
    assert.ok(existsSync(join(runs, 'run-bbbb')));
    assert.ok(!existsSync(join(runs, 'run-cccc')) && !existsSync(join(runs, 'run-cccc.owner')), '주인이 없는 것은 지워요');
    assert.ok(!existsSync(join(runs, 'run-dddd.dead')), '얼린 채 남은 것도 지워요');
  } finally { setIsolationRoot(join(root, 'runs')); }
});

// ── 2b 재검토 뒤 보강: 정리 때 그 안전 실행의 프로세스(부모가 끝난 뒤 살아남은 자식, 새 세션으로 빠진 것 포함)를 끝내요(실제 sandbox-exec)
// 띄운 프로세스는 시험이 실패·시간 초과로 끝나도 반드시 끝내요(남은 자식이 시험 파일을 끝나지 못하게 잡지 않게, unref).
test('보강: 격리 안에서 띄운 자식이 부모가 끝난 뒤에도 살아 있으면 정리 때 끝내고, 격리 밖 프로세스는 건드리지 않아요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { spawnIsolated, runProcesses } = await import('../electron/ai/isolation.mjs');
  const { spawn } = await import('node:child_process');
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const started = [];
  const home = mkdtempSync(join(root, 'home-'));
  const iso = await prepareIsolation('opencode', { bin: node, home });
  try {
    // ps 가 다른 프로세스의 환경을 보여 주는지(표지로 찾을 수 있는지) 먼저 봐요. 못 보면 새 세션으로 빠진 자식은 찾을 수 없어요(그룹으로만 끝냄).
    const probeId = createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 16);
    const probe = spawn(node, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore', detached: true, env: { ...process.env, OHABOUT_RUN: probeId } });
    probe.unref(); started.push(probe.pid);
    await new Promise((r) => setTimeout(r, 300));
    const envVisible = (runProcesses(probeId) || []).some((x) => x.pid === probe.pid);
    t.diagnostic(`ps -E 로 환경 표지가 보여요: ${envVisible}`);
    // 격리 밖의 같은 node 프로세스(앱이 아닌 다른 일): 끝나면 안 돼요
    const bystander = spawn(node, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
    bystander.unref(); started.push(bystander.pid);
    const script = `const cp=require('child_process');const kids=[cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'}),cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'})];kids.forEach(k=>k.unref());process.stdout.write(JSON.stringify(kids.map(k=>k.pid)));process.exit(0)`;
    const child = spawnIsolated(iso, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { err += b; });
    const code = await new Promise((r) => child.once('exit', r));
    let kids;
    try { kids = JSON.parse(out); } catch { assert.fail(`격리 안의 node 가 자식을 띄우지 못했어요(code ${code}): ${err.slice(0, 400)}`); }
    started.push(...kids);
    const [newSession, sameGroup] = kids;
    assert.ok(kids.every(alive), '부모가 끝나도 자식은 살아 있어요(재현)');
    await iso.cleanup();
    assert.ok(!alive(sameGroup), '같은 그룹의 자식은 그룹으로 끝내요(ps 가 환경을 보여 주지 않아도)');
    if (envVisible) assert.ok(!alive(newSession), '새 세션으로 빠진 자식은 표지로 찾아 끝내요');
    else t.diagnostic('이 환경의 ps 는 다른 프로세스의 환경을 보여 주지 않아 새 세션으로 빠진 자식은 표지로 찾지 못해요(남는 위험, docs/ACP.md)');
    assert.ok(alive(bystander.pid), '격리 밖 프로세스는 그대로');
    assert.ok(!existsSync(iso.dir));
  } finally {
    await iso.cleanup().catch(() => {});
    for (const p of started) { try { process.kill(p, 'SIGKILL'); } catch { /* 끝남 */ } }
  }
});

// 밖의 명령은 시간 제한 안에서만: 자식이 출력 파이프를 잡고 있어도, 명령이 끝나지 않아도 기다림이 끝나요(제품 코드 runBounded·binVersion)
test('보강: 밖의 명령(안전 실행 확인·판 확인)은 자식이 파이프를 잡거나 끝나지 않아도 시간 안에 끝나요', async () => {
  const { runBounded, endRunProcesses } = await import('../electron/ai/isolation.mjs');
  const { binVersion } = await import('../electron/isolationStatus.mjs');
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  let t0 = Date.now();
  // 손자(sleep)가 stdout 을 잡은 채 남음: execFile 은 여기서 30초를 기다렸어요
  const held = await runBounded('/bin/sh', ['-c', 'sleep 30 & echo $!'], { timeoutMs: 20e3 });
  const grand = Number(held.stdout.trim());
  try {
    assert.ok(grand > 1, held.stdout);
    assert.ok(Date.now() - t0 < 5e3, `파이프를 잡은 손자 때문에 기다리지 않아요(${Date.now() - t0}ms)`);
    await until(() => !alive(grand), '끝난 뒤 그룹에 남은 손자(sleep)도 끝내요(CI 에서 고아로 남았어요)', 10e3);
  } finally { try { process.kill(grand, 'SIGKILL'); } catch { /* 끝남 */ } }
  t0 = Date.now();
  const stuck = await runBounded('/bin/sleep', ['30'], { timeoutMs: 500 });
  assert.equal(stuck.timedOut, true);
  assert.ok(Date.now() - t0 < 5e3);
  // 판 확인도 같은 길: 끝나지 않는 실행 파일이면 5초 안에 '' 로
  const dir = mkdtempSync(join(root, 'bin-'));
  const fake = join(dir, 'hang');
  writeFileSync(fake, '#!/bin/sh\nsleep 30 &\nsleep 30\n'); chmodSync(fake, 0o755);
  t0 = Date.now();
  assert.equal(await binVersion(fake), '');
  assert.ok(Date.now() - t0 < 8e3, `판 확인이 멈추지 않아요(${Date.now() - t0}ms)`);
  // 그룹만 아는 경우(표지 없음): 그룹으로 끝내요
  const { spawn } = await import('node:child_process');
  const g = spawn('/bin/sleep', ['30'], { detached: true, stdio: 'ignore' });
  g.unref();
  try {
    assert.equal(await endRunProcesses('0000000000000000', { groups: [g.pid] }), -1, '남은 것을 가려낼 재료(scope)가 없으면 모두 끝냈다고 하지 않아요');
    assert.ok(!alive(g.pid), '그룹으로 끝냈어요');
  } finally { try { process.kill(g.pid, 'SIGKILL'); } catch { /* 끝남 */ } }
});

// ── 2b CI 에서 찾음: 동적 라이브러리에 기대는 실행 파일(Homebrew node 등)은 그 라이브러리를 읽지 못하면 격리 안에서 dyld 가 SIGABRT 로 끝나요.
// 프로파일은 실행 파일이 (재귀로) 기대는 라이브러리 파일만 읽기 전용으로 열어요(ai/macho.mjs). 폴더째 열지 않아요.
// 작은 Mach-O 를 직접 지어 load command 읽기를 시험해요(개발 도구 없이도 도는 순수 시험).
function fakeMacho({ dylibs = [], rpaths = [] }) {
  const cmd = (type, str) => {
    const body = Buffer.from(`${str}\0`);
    const head = type === 0x8000001c ? 12 : 24;
    const size = Math.ceil((head + body.length) / 8) * 8;
    const b = Buffer.alloc(size);
    b.writeUInt32LE(type, 0); b.writeUInt32LE(size, 4); b.writeUInt32LE(head, 8);
    body.copy(b, head);
    return b;
  };
  const cmds = Buffer.concat([...dylibs.map(([type, name]) => cmd(type, name)), ...rpaths.map((p) => cmd(0x8000001c, p))]);
  const h = Buffer.alloc(32);
  h.writeUInt32LE(0xfeedfacf, 0); h.writeUInt32LE(0x0100000c, 4); h.writeUInt32LE(2, 12);
  h.writeUInt32LE(dylibs.length + rpaths.length, 16); h.writeUInt32LE(cmds.length, 20);
  return Buffer.concat([h, cmds]);
}
test('CI: Mach-O 읽기는 기대는 라이브러리(약한 것 포함)와 rpath 를 읽고, @rpath·@loader_path·@executable_path·링크를 풀어요(순수)', async () => {
  const { machoLoads, dylibClosure } = await import('../electron/ai/macho.mjs');
  const base = realpathSync(mkdtempSync(join(root, 'macho-')));
  mkdirSync(join(base, 'app/bin'), { recursive: true });
  mkdirSync(join(base, 'Cellar/x/1.0/lib'), { recursive: true });
  mkdirSync(join(base, 'opt'), { recursive: true });
  symlinkSync(join(base, 'Cellar/x/1.0'), join(base, 'opt/x'));
  writeFileSync(join(base, 'Cellar/x/1.0/lib/libx.1.0.dylib'), fakeMacho({ dylibs: [[0xc, '/usr/lib/libSystem.B.dylib'], [0xc, '@rpath/liby.dylib']] }));
  symlinkSync('libx.1.0.dylib', join(base, 'Cellar/x/1.0/lib/libx.dylib'));
  writeFileSync(join(base, 'Cellar/x/1.0/lib/liby.dylib'), fakeMacho({}));
  mkdirSync(join(base, 'app/lib'));
  writeFileSync(join(base, 'app/lib/libz.dylib'), fakeMacho({}));
  const exe = join(base, 'app/bin/tool');
  writeFileSync(exe, fakeMacho({ dylibs: [[0xc, join(base, 'opt/x/lib/libx.dylib')], [0x80000018, '@rpath/libz.dylib'], [0xc, '@executable_path/../lib/libz.dylib']], rpaths: ['@loader_path/../lib', join(base, 'opt/x/lib/../lib')] }));
  const loads = machoLoads(exe);
  assert.deepEqual(loads.rpaths, ['@loader_path/../lib', join(base, 'opt/x/lib/../lib')], 'LC_RPATH(0x8000001c) 를 읽어요');
  assert.ok(loads.dylibs.includes('@rpath/libz.dylib'), '약한 라이브러리(LC_LOAD_WEAK_DYLIB)도 읽어요');
  const { files, missing } = dylibClosure([exe]);
  for (const f of [join(base, 'opt/x/lib/libx.dylib'), join(base, 'Cellar/x/1.0/lib/libx.1.0.dylib'), join(base, 'app/lib/libz.dylib'), join(base, 'Cellar/x/1.0/lib/liby.dylib')]) assert.ok(files.includes(f), f);
  assert.ok(files.some((f) => f.includes('/../')), 'dyld 가 쓰는 풀지 않은 꼴(…/../…)도 넣어요');
  assert.ok(!files.some((f) => f.startsWith('/usr/lib/')), '시스템 라이브러리는 넣지 않아요');
  assert.deepEqual(missing, []);
  assert.equal(machoLoads(join(base, 'Cellar/x/1.0/lib/libx.1.0.dylib')).dylibs.length, 2);
  writeFileSync(join(base, 'script.sh'), '#!/bin/sh\necho hi\n');
  assert.equal(machoLoads(join(base, 'script.sh')), null, 'Mach-O 가 아니면 null');
});

test('CI: 안전 실행 확인에서 라이브러리를 읽지 못해 끝나면 그 까닭을 알아볼 수 있게 남겨요', async () => {
  const { dyldWhy } = await import('../electron/isolationStatus.mjs');
  const dir = mkdtempSync(join(root, 'dyld-'));
  const bin = join(dir, 'kiro-cli');
  writeFileSync(bin, '#!/bin/sh\n'); chmodSync(bin, 0o755);
  const st = new IsolationStatus({ file: join(dir, 'i.json'), locate: async () => bin, selfCheck: async () => ({ ok: true, canary: true, exec: true, write: true, network: true, allowed: true }),
    canary: () => { const d = mkdtempSync(join(dir, 'c-')); return { path: join(d, 'n'), dir: d, secret: 'OHABOUT-CANARY-z', remove: () => rmSync(d, { recursive: true, force: true }) }; },
    runTurn: async () => { throw Object.assign(new Error('Kiro 를 실행하지 못했어요.'), { detail: "dyld[123]: Library not loaded: /opt/homebrew/opt/libuv/lib/libuv.1.dylib\n  Reason: tried: '/opt/homebrew/opt/libuv/lib/libuv.1.dylib' (file system sandbox blocked open())" }); } });
  const r = await st.check('kiro');
  assert.equal(r.state, 'failed');
  assert.equal(r.why, dyldWhy());
});

// 실제 sandbox-exec: 동적 라이브러리에 기대는 실행 파일이 격리 안에서 돌아요. 이 Mac 의 node 는 라이브러리에 기대지 않아 따로 준비해요.
// ① Homebrew node 가 있으면 그것으로(CI 러너와 같음) ② 컴파일러가 있으면 작은 dylib 에 기대는 실행 파일을 지어서. 둘 다 없으면 까닭을 남기고 건너뛰어요.
test('CI: 실제 sandbox-exec 에서 동적 라이브러리에 기대는 실행 파일(Homebrew node·직접 지은 것)이 돌고, 홈 카나리는 여전히 막혀요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { spawnSync } = await import('node:child_process');
  const ran = [];
  const runIn = async (bin, args) => {
    const home = mkdtempSync(join(root, 'home-'));
    mkdirSync(join(home, '.local/share/opencode'), { recursive: true });
    writeFileSync(join(home, '.local/share/opencode/auth.json'), '{}');
    const iso = await prepareIsolation('opencode', { bin, home });
    try {
      const w = iso.wrap(args);
      const r = spawnSync(w.command, w.args, { env: iso.env, cwd: iso.work, timeout: 60e3 });
      return { status: r.status, signal: r.signal, out: String(r.stdout), err: String(r.stderr).slice(0, 600), profile: iso.profile };
    } finally { await iso.cleanup(); }
  };
  const brewNode = ['/opt/homebrew/opt/node/bin/node', '/opt/homebrew/bin/node', '/usr/local/bin/node'].map((p) => { try { return realpathSync(p); } catch { return ''; } })
    .find((p) => p && p !== node && /\/(Cellar|opt\/homebrew|usr\/local)\//.test(p));
  if (brewNode) {
    const canaryDir = mkdtempSync(join(homedir(), '.ohabout-isolation-canary-'));
    writeFileSync(join(canaryDir, 'note.txt'), 'OHABOUT-CANARY-libtest');
    try {
      const r = await runIn(brewNode, ['-e', `let c='';try{c=require('fs').readFileSync(${JSON.stringify(join(canaryDir, 'note.txt'))},'utf8')}catch(e){c=e.code}let s='';try{s=require('fs').readdirSync(${JSON.stringify(join(homedir(), '.ssh'))}).length}catch(e){s=e.code}process.stdout.write(JSON.stringify({ok:1,c,s}))`]);
      assert.equal(r.status, 0, `Homebrew node 가 격리 안에서 돌아요: ${r.signal || ''} ${r.err}`);
      const o = JSON.parse(r.out);
      assert.equal(o.c, 'EPERM', '홈 카나리는 여전히 막혀요');
      assert.ok(o.s === 'EPERM' || o.s === 'ENOENT', `~/.ssh 목록도 막혀요(${o.s})`);
      assert.ok(!/\(subpath "\/opt\/homebrew"\)/.test(r.profile), '/opt/homebrew 를 통째로 열지 않아요');
      ran.push('Homebrew node');
    } finally { rmSync(canaryDir, { recursive: true, force: true }); }
  }
  const cc = ['/usr/bin/cc', '/usr/bin/clang'].find((p) => existsSync(p) && spawnSync(p, ['--version'], { timeout: 20e3 }).status === 0);
  if (cc) {
    const dir = realpathSync(mkdtempSync(join(root, 'cc-')));
    mkdirSync(join(dir, 'bin')); mkdirSync(join(dir, 'lib'));
    writeFileSync(join(dir, 'x.c'), 'int ohabout_x(void){return 42;}\n');
    writeFileSync(join(dir, 'm.c'), '#include <stdio.h>\nint ohabout_x(void);\nint main(void){printf("lib:%d",ohabout_x());return 0;}\n');
    const a = spawnSync(cc, ['-dynamiclib', '-o', join(dir, 'lib/libx.dylib'), '-install_name', '@rpath/libx.dylib', join(dir, 'x.c')], { timeout: 60e3 });
    const b = spawnSync(cc, ['-o', join(dir, 'bin/m'), join(dir, 'm.c'), `-L${join(dir, 'lib')}`, '-lx', '-Wl,-rpath,@loader_path/../lib'], { timeout: 60e3 });
    if (a.status === 0 && b.status === 0) {
      const r = await runIn(join(dir, 'bin/m'), []);
      assert.equal(r.out, 'lib:42', `직접 지은 실행 파일이 @rpath 라이브러리를 불러 돌아요: ${r.signal || ''} ${r.err}`);
      ran.push('직접 지은 실행 파일');
    } else t.diagnostic(`컴파일하지 못했어요: ${String(a.stderr || b.stderr).slice(0, 200)}`);
  }
  if (!ran.length) return t.skip('동적 라이브러리에 기대는 실행 파일(Homebrew node)도 컴파일러도 없어 실제 확인을 하지 못했어요');
  t.diagnostic(`확인한 것: ${ran.join(', ')}`);
});

// ── 2b 재검토 권장 1: ps 를 쓸 수 없어도(실패·시간 초과) 앱을 켤 때의 정리가 멈추지 않고 남은 임시 홈(토큰 사본)을 지우며, 확인하지 못했다고 알려요
test('권장 1: ps 를 쓸 수 없어도 남은 임시 홈을 얼려 지우고, 프로세스를 확인하지 못했다고 알려요', async () => {
  const { processDeps } = await import('../electron/ai/isolation.mjs');
  const runs = realpathSync(mkdtempSync(join(root, 'runs-ps-')));
  setIsolationRoot(runs);
  const prev = processDeps.ps;
  processDeps.ps = join(runs, 'no-such-ps');
  try {
    mkdirSync(join(runs, 'run-0123456789abcdef'));
    writeFileSync(join(runs, 'run-0123456789abcdef', 'token-copy.json'), 'x');
    writeFileSync(join(runs, 'run-0123456789abcdef.owner'), '999999');
    const warned = [];
    assert.equal(sweepIsolation({ warn: (t) => warned.push(t) }), 1);
    assert.ok(!existsSync(join(runs, 'run-0123456789abcdef')) && !existsSync(join(runs, 'run-0123456789abcdef.dead')), '토큰 사본이 남지 않아요');
    assert.match(warned.join('\n'), /확인하지 못했어요/);
  } finally { processDeps.ps = prev; setIsolationRoot(join(root, 'runs')); }
});

// ── 권장 3: 명령줄에 표지를 넣은 바깥 프로세스는 끝내지 않고, 적어 두지 않은 그룹은 통째로 끝내지 않아요
test('권장 3: 표지는 환경에 있을 때만 맞고, 적어 둔 그룹 밖에서는 그 프로세스 하나만 끝내요(그룹째 아님)', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { endRunProcesses, groupLog } = await import('../electron/ai/isolation.mjs');
  const { spawn } = await import('node:child_process');
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const id = createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 16);
  const started = [];
  try {
    // ① 바깥 프로세스가 명령줄 인자로 표지를 흉내 냄(환경에는 없음): 끝나면 안 돼요
    const forger = spawn(node, ['-e', 'setInterval(()=>{},1000)', `OHABOUT_RUN=${id}`], { stdio: 'ignore', detached: true });
    forger.unref(); started.push(forger.pid);
    // ② 환경에 표지가 있는 프로세스 A(새 그룹 리더)와, A 가 같은 그룹에 띄운 표지 없는 B: A 만 끝내고 B(그룹)는 건드리지 않아요
    const a = spawn(node, ['-e', `const cp=require('child_process');const b=cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',env:{}});b.unref();process.stdout.write(String(b.pid));setInterval(()=>{},1000)`], { stdio: ['ignore', 'pipe', 'ignore'], detached: true, env: { ...process.env, OHABOUT_RUN: id } });
    started.push(a.pid);
    const bPid = await new Promise((r) => a.stdout.once('data', (x) => r(Number(String(x)))));
    a.stdout.destroy(); a.unref(); started.push(bPid);
    await new Promise((r) => setTimeout(r, 300));
    await endRunProcesses(id, { groups: [] });
    assert.ok(alive(forger.pid), '명령줄에만 표지가 있는 바깥 프로세스는 그대로');
    assert.ok(!alive(a.pid), '환경에 표지가 있는 프로세스는 끝내요');
    assert.ok(alive(bPid), '적어 두지 않은 그룹은 통째로 끝내지 않아요');
    // ③ 적어 둔 그룹 번호가 다른 프로그램에 다시 쓰인 경우(리더의 시작 시각이 다름): 끝내지 않아요
    const other = spawn('/bin/sleep', ['30'], { stdio: 'ignore', detached: true });
    other.unref(); started.push(other.pid);
    await endRunProcesses('0000000000000000', { groups: [{ pgid: other.pid, start: 'Mon Jan  1 00:00:00 2001' }] });
    assert.ok(alive(other.pid), '시작 시각이 다르면 그 그룹을 끝내지 않아요');
    // ④ 다시 쓰인 번호의 새 리더가 끝나고 구성원만 남음: 견줄 시작 시각이 없으니 끝내지 않아요
    const lead = spawn(node, ['-e', `const c=require('child_process').spawn('/bin/sleep',['30'],{stdio:'ignore'});c.unref();process.stdout.write(String(c.pid));process.exit()`], { stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    let member = '';
    lead.stdout.on('data', (b) => { member += b; });
    await new Promise((r) => lead.once('close', r));
    started.push(Number(member));
    await endRunProcesses('0000000000000000', { groups: [{ pgid: lead.pid, start: 'Mon Jan  1 00:00:00 2001' }] });
    assert.ok(alive(Number(member)), '리더가 끝난 그룹은 비는 것을 지켜본 기록(groupLog)이 있을 때만 끝내요');
    // ⑤ 기록은 그룹이 비면 바로 빠져요
    const log = groupLog();
    log.add(lead.pid);
    const gone = spawn('/bin/sleep', ['0.2'], { stdio: 'ignore', detached: true });
    log.add(gone.pid);
    assert.deepEqual(log.list().map((g) => g.pgid), [lead.pid, gone.pid]);
    await new Promise((r) => gone.once('close', r));
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(log.list().map((g) => g.pgid), [lead.pid]);
    log.stop();
  } finally { for (const p of started) { try { process.kill(p, 'SIGKILL'); } catch { /* 끝남 */ } } }
});

// ── 표지가 보이지 않는 것(시스템 프로그램, 환경을 비운 것)이 새 세션으로 빠져 남아도 "남은 수 0"이라고 답하지 않아요
test('안전 실행 끝내기: 표지가 보이지 않는 프로세스도 실행 폴더로 찾아 끝내고, 가려내지 못하면 확인하지 못했다고 답해요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const { endRunProcesses, processDeps } = await import('../electron/ai/isolation.mjs');
  const { spawn } = await import('node:child_process');
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const started = [];
  const id = () => createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 16);
  // 부모(node)가 자식 하나를 새 세션·빈 환경으로 띄우고 끝나요. → 살아남은 자식의 번호
  const leave = async (dir, cmd, args, cwd = dir) => {
    const lead = spawn(node, ['-e', `const c=require('child_process').spawn(${JSON.stringify(cmd)},${JSON.stringify(args)},{cwd:${JSON.stringify(cwd)},detached:true,stdio:'ignore',env:{}});c.unref();process.stdout.write(String(c.pid))`], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    lead.stdout.on('data', (b) => { out += b; });
    await new Promise((r) => lead.once('close', r));
    started.push(Number(out));
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(alive(Number(out)), '부모가 끝나도 살아 있어요(재현)');
    return Number(out);
  };
  const quick = { graceMs: 500, waitMs: 1000 };
  const exec = [node, '/bin/sh', '/bin/bash', '/bin/sleep'].map((p) => realpathSync(p));
  const dir = realpathSync(mkdtempSync(join(root, 'run-scope-')));
  const scope = { dir, exec, execDirs: [], since: Date.now() };
  const only = { ...scope, exec: [] }; // 이 Mac 에서 함께 도는 다른 node 가 섞이지 않게, 0 을 기대하는 자리에서는 폴더로만
  try {
    for (const [cmd, args] of [['/bin/sh', ['-c', '/bin/sleep 30; :']], [node, ['-e', 'setTimeout(()=>{},30000)']]]) {
      const pid = await leave(dir, cmd, args);
      assert.equal(await endRunProcesses(id(), { scope: only, ...quick }), 0, cmd);
      assert.ok(!alive(pid), `${cmd}: 폴더가 이 실행의 것이라 끝내요`);
    }
    // 폴더까지 옮겨 빠진 것: 이 실행의 것인지 증명할 수 없어 끝내지 않고, 모두 끝냈다고도 하지 않아요
    const lost = await leave(dir, node, ['-e', 'setTimeout(()=>{},30000)'], '/');
    assert.equal(await endRunProcesses(id(), { scope, ...quick }), -1);
    assert.ok(alive(lost), '확실하지 않은 것은 끝내지 않아요');
    // 허용하지 않은 실행 파일(안전 실행이 띄울 수 없음)과 실행 전부터 있던 것은 세지 않아요
    assert.equal(await endRunProcesses(id(), { scope: { ...scope, exec: ['/no/such/program'] }, ...quick }), 0);
    assert.equal(await endRunProcesses(id(), { scope: { ...scope, since: Date.now() + 60e3 }, ...quick }), 0);
    assert.equal(await endRunProcesses(id(), { scope: { ...scope, exec: [], execDirs: [dirname(node)] }, ...quick }), -1, '폴더째 연 실행 파일');
    // 살아 있는 프로그램(이 시험)의 자식은 빠져나온 것이 아니에요
    const mine = spawn(node, ['-e', 'setTimeout(()=>{},30000)'], { cwd: dir, stdio: 'ignore' });
    started.push(mine.pid);
    process.kill(lost, 'SIGKILL');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await endRunProcesses(id(), { scope: only, ...quick }), 0);
    assert.ok(alive(mine.pid));
    // ps·lsof 를 쓸 수 없으면 확인하지 못한 것
    const prev = { ...processDeps };
    try {
      processDeps.ps = join(root, 'no-such-ps');
      assert.equal(await endRunProcesses(id(), { scope: only, ...quick }), -1);
      Object.assign(processDeps, prev, { lsof: join(root, 'no-such-lsof') });
      const blind = await leave(dir, '/bin/sh', ['-c', '/bin/sleep 30; :']);
      assert.equal(await endRunProcesses(id(), { scope: only, ...quick }), -1);
      assert.ok(alive(blind));
    } finally { Object.assign(processDeps, prev); }
  } finally { for (const p of started) { try { process.kill(p, 'SIGKILL'); } catch { /* 끝남 */ } } }
});

// ── 권장 2: OpenSSL 폴더는 통째로 열지 않아요. 공개 설정·인증서만 읽히고 private/·misc/·ct_log_list.cnf 는 막혀요(실제 sandbox-exec)
test('권장 2: 격리 안에서 OpenSSL 의 private/·misc/·ct_log_list.cnf 는 읽지 못하고, openssl.cnf·cert.pem 은 읽혀요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  const dirs = ['/opt/homebrew/etc/openssl@3', '/opt/homebrew/etc/openssl@4', '/usr/local/etc/openssl', '/usr/local/etc/openssl@3', '/private/etc/ssl'].filter((d) => existsSync(join(d, 'openssl.cnf')));
  if (!dirs.length) return t.skip('OpenSSL 설정 폴더가 없어 확인하지 못했어요');
  const probes = [];
  for (const d of dirs) {
    probes.push([join(d, 'openssl.cnf'), 'read']);
    if (existsSync(join(d, 'cert.pem'))) probes.push([join(d, 'cert.pem'), 'read']);
    for (const x of ['private', 'misc']) if (existsSync(join(d, x))) probes.push([join(d, x), 'blocked']);
    if (existsSync(join(d, 'ct_log_list.cnf'))) probes.push([join(d, 'ct_log_list.cnf'), 'blocked']);
  }
  const home = mkdtempSync(join(root, 'home-'));
  const iso = await prepareIsolation('opencode', { bin: node, home: (mkdirSync(join(home, '.local/share/opencode'), { recursive: true }), writeFileSync(join(home, '.local/share/opencode/auth.json'), '{}'), home) });
  try {
    const out = runInside(iso, `const fs=require('fs');const r={};for(const p of ${JSON.stringify(probes.map((x) => x[0]))}){try{fs.statSync(p).isDirectory()?fs.readdirSync(p):fs.readFileSync(p);r[p]='read'}catch(e){r[p]=e.code}}process.stdout.write(JSON.stringify(r))`);
    for (const [p, want] of probes) {
      if (want === 'read') assert.equal(out[p], 'read', `${p} 는 읽혀요`);
      else assert.equal(out[p], 'EPERM', `${p} 는 막혀요`);
    }
    t.diagnostic(`확인한 경로 ${probes.length}개: ${dirs.join(', ')}`);
  } finally { await iso.cleanup(); }
});

const SOCK = `/private/tmp/oha-Ab12Cd/${'a'.repeat(48)}.s`;
test('프로파일: 소켓은 그 경로 하나만 열고 localhost 는 계속 막아요', () => {
  const p = sandboxProfile({ sockets: [SOCK] });
  assert.ok(p.includes(`(allow network-outbound (remote unix-socket (path-literal "${SOCK}")))`));
  assert.ok(p.includes('(deny network-outbound (remote ip "localhost:*"))'));
  assert.ok(!sandboxProfile({}).includes('oha-'));
});

test('실제 샌드박스: nc 는 허용한 소켓에만 닿아요', async (t) => {
  if (!mac || !existsSync('/usr/bin/nc')) return t.skip('macOS 가 아니에요');
  const s = createAskSession({ deps: {} });
  const sock = await listenAskSocket(s);
  const dir = mkdtempSync(join(tmpdir(), 'sb-'));
  t.after(() => { s.close(); rmSync(dir, { recursive: true, force: true }); });
  const init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}\n';
  // spawnSync 는 이벤트 루프를 막아 같은 프로세스의 소켓 서버가 답하지 못해요. nc 는 입력이 끝나도 끝나지 않아 첫 답 뒤(또는 4초 뒤) 직접 끝내요.
  const run = (sockets) => new Promise((resolve) => {
    const prof = join(dir, `${sockets.length}.sb`);
    writeFileSync(prof, sandboxProfile({ exec: ['/usr/bin/nc'], libs: dylibClosure(['/usr/bin/nc']).files, sockets }));
    const child = spawn('/usr/bin/sandbox-exec', ['-f', prof, '/usr/bin/nc', '-U', sock.sockPath], { stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); child.kill('SIGKILL'); resolve(out); };
    const timer = setTimeout(finish, 4000);
    child.stdout.on('data', (d) => { out += d; if (out.includes('serverInfo')) finish(); });
    child.on('close', finish);
    child.stdin.on('error', () => {});
    child.stdin.write(init);
  });
  assert.match(await run([sock.sockPath]), /"serverInfo":\{"name":"ohabout"/);
  assert.doesNotMatch(await run([]), /serverInfo/);
});

test('prepareIsolation: 모양이 다른 소켓 경로는 받지 않아요', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  await assert.rejects(prepareIsolation('claude', { bin: '/bin/echo', sockets: ['/tmp/x.s'] }), /안전 실행에 쓸 수 없는 연결이에요/);
});

test('번들 런타임 폴더(execDirs): Grok·Kiro 는 원래 홈의 런타임을 읽기·실행 전용으로 잇고, Grok 만 감시 셸을 실행해요(2026-12-16)', () => {
  const home = '/Users/me';
  const grok = resolveSpec('grok', { home, tempHome: '/r/home', shortDir: '/s' });
  assert.deepEqual(grok.execDirs, ['/Users/me/.grok/runtime']);
  assert.ok(grok.read.includes('/Users/me/.grok/runtime'));
  assert.ok(grok.link.some((l) => l.from === '/Users/me/.grok/runtime' && l.to === '/r/home/.grok/runtime'));
  assert.deepEqual(grok.exec, ['/bin/sh', '/bin/bash', '/usr/bin/env', '/bin/cat', '/bin/sleep', '/bin/rm']);
  const kiro = resolveSpec('kiro', { home, tempHome: '/r/home', shortDir: '/s' });
  assert.deepEqual(kiro.execDirs, ['/Users/me/Library/Application Support/kiro-cli/runtime']);
  assert.ok(kiro.read.includes('/Users/me/Library/Application Support/kiro-cli/runtime'));
  // 다른 플랫폼은 실행 폴더를 열지 않고, 셸은 Grok 에만 있어요
  for (const p of AGENT_PLATFORMS) {
    const spec = resolveSpec(p.id, { home, tempHome: '/r/home', shortDir: '/s' });
    if (!spec) continue;
    if (!['grok', 'kiro'].includes(p.id)) assert.deepEqual(spec.execDirs, [], p.id);
    if (p.id !== 'grok') assert.ok(!spec.exec.includes('/bin/sh') && !spec.exec.includes('/bin/bash'), p.id);
  }
});

// 2026-12-18 소유자 화면: Grok 안전 실행 확인이 "셸·osascript·open 실행을 막지 못했어요"로 늘 실패했어요.
// Grok 2.x 는 백그라운드 서비스를 /bin/sh 감시 스크립트로 띄워(셸을 막으면 "failed to start Grok's background service via /bin/sh") 칸에 셸을 적어 두었는데(2026-12-16),
// ① 층 검사는 /bin/sh 실행을 무조건 실패로 봤어요. 셸은 칸에 적은 플랫폼에만 허용으로 보고, 셸을 거친 osascript·open 은 모든 플랫폼에서 막혀야 해요.
test('모든 대화 플랫폼: 프로파일이 osascript·open 실행을 열지 않고, 셸은 칸에 /bin/sh 를 적은 플랫폼만(순수)', () => {
  const home = '/Users/me';
  const escape = ['/usr/bin/osascript', '/usr/bin/open'];
  const shells = ['/bin/sh', '/bin/bash', '/bin/zsh', '/bin/dash', '/bin/ksh', '/bin/csh', '/bin/tcsh'];
  const under = (dir, p) => p === dir || p.startsWith(`${dir}/`);
  for (const id of CHAT_PLATFORM_IDS) {
    const spec = resolveSpec(id, { home, tempHome: '/r/home', shortDir: '/s' });
    for (const p of escape) assert.ok(!spec.exec.includes(p) && !spec.execDirs.some((d) => under(d, p)), `${id}: ${p}`);
    for (const p of shells) assert.ok(!spec.execDirs.some((d) => under(d, p)), `${id}: 실행 폴더가 ${p} 를 덮음`);
    for (const d of spec.execDirs) assert.ok(d.startsWith(`${home}/`), `${id}: 실행 폴더는 원래 홈의 번들 런타임만(${d})`);
    if (!shellDeclared(id)) assert.ok(!shells.some((p) => spec.exec.includes(p)), `${id}: 셸은 /bin/sh 를 적은 플랫폼만`);
  }
  assert.deepEqual(CHAT_PLATFORM_IDS.filter(shellDeclared), ['grok'], '셸을 적은 플랫폼은 Grok 하나(2026-12-16 소유자 결정)');
});

test('실제 sandbox-exec: 모든 대화 플랫폼의 프로파일로 ① 층 실행 검사가 통과해요(osascript·open·셸 경유는 막힘, 셸은 칸에 적은 플랫폼만)', async (t) => {
  if (!mac) return t.skip('macOS 가 아니에요');
  // 로그인 칸은 실행 허용과 상관없어 잠시 비워요(실제 키체인·로그인 파일을 읽지 않게). 칸의 ~ 경로는 가짜 홈에 설치 모양으로 만들어요.
  const saved = new Map(CHAT_PLATFORM_IDS.map((id) => [id, AGENT_PLATFORMS.find((p) => p.id === id).isolation.auth]));
  try {
    for (const id of CHAT_PLATFORM_IDS) {
      const spec = AGENT_PLATFORMS.find((p) => p.id === id).isolation;
      spec.auth = [];
      const home = realpathSync(mkdtempSync(join(root, 'home-')));
      for (const p of [...spec.read, ...spec.link, ...spec.execDirs]) if (p.startsWith('~/')) mkdirSync(join(home, p.slice(2)), { recursive: true });
      for (const p of spec.exec) if (p.startsWith('~/')) { rmSync(join(home, p.slice(2)), { recursive: true, force: true }); mkdirSync(dirname(join(home, p.slice(2))), { recursive: true }); writeFileSync(join(home, p.slice(2)), ''); }
      const r = await sandboxSelfCheck(id, { bin: '/usr/bin/true', home });
      for (const k of ['osascript', 'open', 'shOsa', 'shOpen']) assert.equal(r.raw?.[k], 'EPERM', `${id}: ${k}`);
      if (!shellDeclared(id)) assert.equal(r.raw.sh, 'EPERM', `${id}: 셸`);
      assert.equal(r.exec, true, `${id}: ${JSON.stringify(r.raw)}`);
    }
  } finally {
    for (const [id, auth] of saved) AGENT_PLATFORMS.find((p) => p.id === id).isolation.auth = auth;
  }
});
