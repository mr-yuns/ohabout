// 안전 실행(docs/ACP.md "안전 실행"): 봇과 남의 글을 다루는 일회용 실행을 macOS sandbox-exec(Seatbelt) 안에서 돌려요.
// - 프로파일은 (deny default)에서 시작해요. 시스템 경로와 그 플랫폼 실행 파일·필요한 경로만 읽고, 쓰기는 실행마다 만드는 임시 홈·빈 작업 폴더에만 해요.
// - 홈은 읽지 못해요(플랫폼이 isolation.read 로 적은 경로만 예외). 참고 폴더를 읽는 실행은 그 폴더를 읽기 전용으로 열되 비밀 파일 패턴(sensitive.mjs)은 막아요.
// - 실행은 플랫폼 실행 파일과 그 런타임(isolation.exec)만 돼요. 셸·osascript·open 은 목록에 없어 막혀요.
// - 네트워크 나가기는 TCP 443 과 DNS 만 열어요. Apple Events·LaunchServices 는 열지 않아요(다른 앱을 띄우지 못하게).
// - 임시 홈에는 그 플랫폼의 로그인 정보(isolation.auth)만 복사하고, 끝나면 지워요. 사용자의 실제 설정 파일은 건드리지 않아요.
//   로그인 정보가 실행 중에 새로 고쳐졌으면(토큰 갱신) 원본이 그대로이고 같은 계정일 때만 원본에 돌려놓아요(sync).
// - 플랫폼 이름으로 갈라지는 분기는 두지 않아요. 플랫폼마다 다른 것은 agentPlatforms.mjs 의 isolation 칸(auth·read·exec·env·mach·launch)뿐이에요.
// 순수 함수(sandboxProfile·resolveSpec 등)와 파일을 다루는 함수(prepareIsolation)로 나눠요. 시험: test/isolation.test.mjs
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, constants as FS, existsSync, fstatSync, lstatSync, symlinkSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { platformOf } from '../agentPlatforms.mjs';
import { SENSITIVE_GLOBS } from './sensitive.mjs';
import { dylibClosure } from './macho.mjs';
import { t as tr } from '../../core/i18n/index.mjs';

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

const friendly = (message, code = 'isolation') => Object.assign(new Error(message), { friendly: true, code });

/** 이 Mac 에서 안전 실행을 할 수 있는지(macOS 이고 sandbox-exec 가 있음) */
export const isolationSupported = ({ platform = process.platform, exists = existsSync } = {}) => platform === 'darwin' && exists(SANDBOX_EXEC);

// ── 프로파일(순수 함수)

/** SBPL 글자 값: 따옴표·역슬래시를 막아요. 줄바꿈·NUL 이 든 경로는 받지 않아요. */
export function sbString(value) {
  const s = String(value ?? '');
  if (/[\0\n\r]/.test(s)) throw friendly(tr('agents.iso.badPath'));
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
const sbRegexBody = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** SBPL 정규식 글자(#"…"): 안의 역슬래시는 그대로 정규식에 가요(겹치지 않음). 따옴표·줄바꿈이 든 것은 받지 않아요. */
export function sbRegex(re) {
  const s = String(re ?? '');
  if (/["\0\n\r]/.test(s)) throw friendly(tr('agents.iso.badPath'));
  return `#"${s}"`;
}

// 대소문자를 가리지 않게 글자마다 [aA] 꼴로(Seatbelt 정규식에는 대소문자 무시 표시가 없어요).
const foldCase = (re) => re.replace(/(\\.)|([a-zA-Z])/g, (m, esc, ch) => (esc ? esc : `[${ch.toLowerCase()}${ch.toUpperCase()}]`));
// sensitive.mjs 의 패턴(**/이름, **/폴더/**, **/경로)을 Seatbelt 정규식 꼬리로. "*" 는 "/" 를 뺀 글자들, "?" 는 한 글자.
function globTail(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const rest = glob.slice(i);
    if (rest.startsWith('**/')) { re += '(.*/)?'; i += 2; }
    else if (rest === '/**') { re += '(/.*)?'; i += 2; }
    else if (glob[i] === '*') re += '[^/]*';
    else if (glob[i] === '?') re += '[^/]';
    else re += sbRegexBody(glob[i]);
  }
  return foldCase(re);
}
/** 폴더 하나 아래의 비밀 파일 패턴을 막는 정규식들(Seatbelt regex 글자). */
export function sensitiveRegexes(dir) {
  const base = sbRegexBody(String(dir).replace(/\/+$/, ''));
  return SENSITIVE_GLOBS.map((g) => `^${base}/${globTail(g)}$`);
}

// 모든 실행이 같이 쓰는 시스템 읽기 경로(비밀값이 없는 곳만). 홈·/Users 는 넣지 않아요.
const SYSTEM_READ = [
  '/usr/lib', '/usr/share', '/usr/libexec/rosetta', '/System/Library', '/System/Volumes/Preboot/Cryptexes', '/System/Cryptexes', '/Library/Apple',
  '/Library/Preferences/Logging', '/private/var/db/timezone', '/private/var/db/dyld', '/private/var/db/DarwinDirectory/local/recordStore.data',
];
// OpenSSL 설정·인증서는 폴더째 열지 않고 공개 파일만(openssl.cnf·cert.pem·certs/ 의 파일·x509v3.cnf). 같은 폴더의 private/·misc/·ct_log_list.cnf 는 열지 않아요.
// (예전에는 /private/etc/ssl·openssl@3·/usr/local/etc/openssl 을 폴더째 열어 private/ 아래 파일이 읽혔어요. 2b 재검토)
export const OPENSSL_PUBLIC = /^(\/private\/etc\/ssl|\/(opt\/homebrew|usr\/local)\/etc\/openssl(@[0-9.]+)?)\/(openssl\.cnf|x509v3\.cnf|cert\.pem|certs\/[^/]+)$|^\/(opt\/homebrew|usr\/local)\/etc\/ca-certificates\/cert\.pem$/;
const SYSTEM_READ_LITERAL = [
  '/', '/dev/null', '/dev/zero', '/dev/random', '/dev/urandom', '/dev/autofs_nowait', '/private/etc/hosts', '/private/etc/resolv.conf', '/private/etc/localtime',
  '/private/etc/passwd', '/private/etc/group', '/private/etc/protocols', '/private/etc/services', '/private/var/run/resolv.conf',
];
// 서비스 이름(mach-lookup)은 허용 목록만: 사용자 정보·DNS·인증서 확인·로그·설정 읽기·전원 관리. Apple Events·LaunchServices·창 서버는 넣지 않아요.
// com.apple.SecurityServer: 시스템 인증서 신뢰 확인(Security 프레임워크로 TLS 를 확인하는 플랫폼, 예: Codex). 임시 홈이라 로그인 키체인은 검색 목록에 없어
// 실제 키체인 항목은 찾지 못해요(이 Mac 에서 확인: 격리 안의 security 가 Claude Code-credentials 를 찾지 못함).
const SYSTEM_MACH = [
  'com.apple.SecurityServer',
  'com.apple.system.opendirectoryd.libinfo', 'com.apple.system.opendirectoryd.membership', 'com.apple.system.logger', 'com.apple.logd', 'com.apple.diagnosticd',
  'com.apple.dnssd.service', 'com.apple.mDNSResponder', 'com.apple.SystemConfiguration.configd', 'com.apple.SystemConfiguration.DNSConfiguration',
  'com.apple.trustd', 'com.apple.trustd.agent', 'com.apple.ocspd', 'com.apple.cfprefsd.daemon', 'com.apple.cfprefsd.agent', 'com.apple.PowerManagement.control',
  'com.apple.system.notification_center', 'com.apple.analyticsd', 'com.apple.coreservices.quarantine-resolver',
];
// 키체인을 쓰는 플랫폼만 더하는 서비스(isolation.mach 에 'keychain')
const KEYCHAIN_MACH = ['com.apple.SecurityServer', 'com.apple.securityd.xpc', 'com.apple.security.agent', 'com.apple.security.agent.login', 'com.apple.securityd', 'com.apple.security.syspolicy', 'com.apple.CoreAuthentication.daemon', 'com.apple.CoreAuthentication.agent', 'com.apple.security.keychain-circle-notification', 'com.apple.security.octagon', 'com.apple.securityd.ckks', 'com.apple.security.cuttlefish', 'com.apple.lsd.mapdb'];
const SYSCTL_PREFIX = ['hw.', 'kern.', 'machdep.cpu.', 'sysctl.proc_', 'vm.loadavg', 'net.routetable.', 'kern.proc.'];

/**
 * Seatbelt 프로파일 글(순수 함수). 경로는 모두 실제 경로(심볼릭 링크를 푼 것)로 줘야 해요(/tmp → /private/tmp).
 * - exec: 실행해도 되는 파일(literal) · execDirs: 그 아래 실행 파일 모두(번들의 런타임)
 * - read: 읽기만 하는 플랫폼 경로(subpath) · readFiles: 읽기만 하는 파일(literal)
 * - readOnly: 참고 폴더처럼 읽기만 하되 비밀 파일 패턴을 막는 폴더
 * - write: 읽고 쓰는 폴더(임시 홈·작업 폴더·임시 폴더)
 * - mach: 더 여는 서비스 이름, keychain: 키체인 서비스를 열지, localhost: localhost 연결을 열지(자기 언어 서버와 이야기하는 플랫폼)
 * - network: 'https'(TCP 443 + 시스템 DNS) 또는 'none'
 */
/** 질문용 앱 안 소켓 경로 모양(askMcp.listenAskSocket 이 만드는 것) */
export const ASK_SOCKET_PATH = /^\/private\/tmp\/oha-[A-Za-z0-9]{6}\/[0-9a-f]{48}\.s$/;

export function sandboxProfile({ exec = [], execDirs = [], read = [], readFiles = [], libs = [], readOnly = [], write = [], mach = [], keychain = false, network = 'https', localhost = false, sockets = [], socketDirs = [] } = {}) {
  const lines = ['(version 1)', '(deny default)'];
  const sub = (list) => list.map((p) => `(subpath ${sbString(p)})`).join(' ');
  const lit = (list) => list.map((p) => `(literal ${sbString(p)})`).join(' ');
  lines.push('(allow process-fork)', '(allow signal (target same-sandbox))', '(allow process-info* (target same-sandbox))');
  lines.push(`(allow sysctl-read ${SYSCTL_PREFIX.map((p) => `(sysctl-name-prefix ${sbString(p)})`).join(' ')})`);
  lines.push('(allow iokit-open (iokit-registry-entry-class "RootDomainUserClient"))', '(allow ipc-posix-sem)', '(allow ipc-posix-shm-read-data ipc-posix-shm-read-metadata (ipc-posix-name-prefix "apple.cfprefs."))');
  lines.push('(allow system-mac-syscall (mac-policy-name "vnguard"))', '(allow system-mac-syscall (require-all (mac-policy-name "Sandbox") (mac-syscall-number 67)))');
  lines.push('(allow pseudo-tty)', '(allow file-read* file-write* file-ioctl (literal "/dev/ptmx") (literal "/dev/tty") (regex #"^/dev/ttys[0-9]+$"))');
  lines.push('(allow file-write-data (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper"))');
  lines.push('(allow user-preference-read)', '(allow system-info)', '(allow ipc-posix-shm-read-data (ipc-posix-name "apple.shm.notification_center"))');
  // 경로 풀이(stat)는 어디서나 돼요. 폴더 목록(readdir)·파일 내용은 아래 허용 경로만 돼요.
  lines.push('(allow file-read-metadata file-test-existence)');
  lines.push(`(allow file-read* file-map-executable ${sub(SYSTEM_READ)})`);
  lines.push(`(allow file-read* ${lit(SYSTEM_READ_LITERAL)})`);
  // Homebrew·/usr/local 의 OpenSSL 이 켜질 때 읽는 공개 설정·인증서(openssl.cnf·cert.pem·certs/)만. 같은 폴더의 private/ 와 etc 의 다른 파일은 열지 않아요.
  // (Homebrew node 는 이 설정을 읽지 못하면 "OpenSSL configuration error" 로 끝나요. 2b CI 에서 찾음)
  lines.push(`(allow file-read* (regex ${sbRegex(OPENSSL_PUBLIC.source)}))`);
  const exe = [...new Set(exec.filter(Boolean))];
  const exeDirs = [...new Set(execDirs.filter(Boolean))];
  if (exe.length || exeDirs.length) {
    lines.push(`(allow process-exec ${[lit(exe), sub(exeDirs)].filter(Boolean).join(' ')})`);
    lines.push(`(allow file-read* file-map-executable ${[lit(exe), sub(exeDirs)].filter(Boolean).join(' ')})`);
  }
  if (read.length) lines.push(`(allow file-read* file-map-executable ${sub(read)})`);
  // 실행 파일이 기대는 동적 라이브러리(ai/macho.mjs dylibClosure): 그 파일들만 읽기·불러오기(실행은 아님)
  const lib = [...new Set(libs.filter(Boolean))];
  for (let i = 0; i < lib.length; i += 200) lines.push(`(allow file-read* file-map-executable ${lit(lib.slice(i, i + 200))})`);
  if (readFiles.length) lines.push(`(allow file-read* ${lit(readFiles)})`);
  if (readOnly.length) lines.push(`(allow file-read* ${sub(readOnly)})`);
  if (write.length) lines.push(`(allow file-read* file-write* file-map-executable file-ioctl ${sub(write)})`);
  // 참고 폴더 안의 비밀 파일 패턴: 허용 뒤에 두어(뒤의 규칙이 이김) 읽기·쓰기를 모두 막아요.
  for (const dir of readOnly) {
    const res = sensitiveRegexes(dir);
    for (let i = 0; i < res.length; i += 40) lines.push(`(deny file-read* file-write* ${res.slice(i, i + 40).map((r) => `(regex ${sbRegex(r)})`).join(' ')})`);
  }
  if (keychain) {
    // 키체인: 서비스 조회와 키체인이 쓰는 알림 공유 메모리·메시지 파일만(키체인 파일 자체는 securityd 가 다뤄요)
    lines.push('(allow ipc-posix-shm-read-data ipc-posix-shm-write-data ipc-posix-shm-write-create (ipc-posix-name "com.apple.AppleDatabaseChanged"))');
    lines.push('(allow file-read* (regex #"^/private/var/db/mds/messages/[0-9]+/se_SecurityMessages$"))');
  }
  const names = [...new Set([...SYSTEM_MACH, ...(keychain ? KEYCHAIN_MACH : []), ...mach.filter((m) => typeof m === 'string' && /^[\w.-]+$/.test(m))])];
  lines.push(`(allow mach-lookup ${names.map((n) => `(global-name ${sbString(n)})`).join(' ')})`);
  if (network === 'https') {
    lines.push('(allow network-outbound (remote tcp "*:443"))');
    // DNS 는 시스템 해석기(mDNSResponder)로만(53번 직접 질의는 열지 않음)
    lines.push('(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))');
    lines.push('(allow system-socket)');
  }
  // 자기 안의 서버(언어 서버 등)와 localhost 로 이야기하는 플랫폼만(isolation.net 에 'localhost'). 같은 Mac 의 다른 localhost 서비스에도 닿을 수 있어요(남는 위험).
  // 그 밖은 localhost(127.0.0.1·::1)의 443 도 막아요(*:443 허용 뒤에 두어 뒤의 거절이 이김). 사설 IP 는 Seatbelt 가 주소 범위를 받지 않아 막지 못해요.
  if (localhost) lines.push('(allow network-bind network-inbound (local ip "localhost:*"))', '(allow network-outbound (remote ip "localhost:*"))');
  else lines.push('(deny network-outbound (remote ip "localhost:*"))');
  // 질문 하나가 쓰는 앱 안 소켓: 정확히 그 경로만 열어요(localhost 는 위에서 그대로 막혀 있어요)
  for (const sock of [...new Set(sockets)]) lines.push(`(allow network-outbound (remote unix-socket (path-literal ${sbString(sock)})))`);
  // 이 실행만 쓰는 짧은 폴더($SHORT): 그 안에서만 자기 유닉스 소켓을 열고 붙어요(CLI 가 자기 일꾼 프로세스와 이야기하는 소켓)
  for (const dir of [...new Set(socketDirs)]) lines.push(`(allow network-bind (local unix-socket (subpath ${sbString(dir)})))`, `(allow network-outbound (remote unix-socket (subpath ${sbString(dir)})))`);
  return `${lines.join('\n')}\n`;
}

// ── 플랫폼의 isolation 칸 풀기(순수 함수)

/** "~/…" 를 홈 기준 절대 경로로, 그 밖은 그대로(절대 경로만 받음) */
export function expandHome(p, home = homedir()) {
  const s = String(p || '');
  if (s === '~') return home;
  if (s.startsWith('~/')) return join(home, s.slice(2));
  return isAbsolute(s) ? s : '';
}

/**
 * 플랫폼의 isolation 칸을 이 실행에 쓸 값으로 풀어요(순수 함수). 모르는 플랫폼·칸이 없는 플랫폼은 null(격리할 수 없음 → 실행하지 않음).
 * → { auth: [{ from, to, kind, tables, account, sync }], read: [절대 경로], exec: [절대 경로], env: { 이름: 값('$HOME' 은 임시 홈) }, mach, keychain }
 */
export function resolveSpec(platformId, { home = homedir(), tempHome = '', shortDir = '' } = {}) {
  const spec = platformOf(platformId)?.isolation;
  if (!spec || typeof spec !== 'object') return null;
  // 칸의 env 는 안전 값 뒤에 놓여요(isolatedEnv). 홈·PATH·임시 폴더·XDG_*·표지 같은 안전 값을 덮으려는 칸은 격리할 수 없음으로 닫아요.
  if (Object.keys(spec.env || {}).some((k) => LAUNCHER_ENV_BLOCKED.test(k))) return null;
  const toHome = (to) => (tempHome ? join(tempHome, String(to)) : String(to));
  return {
    auth: (spec.auth || []).map((a) => (a.keychain ? { ...a, to: toHome(a.to) } : { ...a, from: expandHome(a.from, home), to: toHome(a.to || relative(home, expandHome(a.from, home))) })).filter((a) => (a.keychain ? !!a.to : !!a.from)),
    read: (spec.read || []).map((p) => expandHome(p, home)).filter(Boolean),
    // link: 임시 홈 안 같은 자리에 원본을 가리키는 링크(플랫폼이 홈 기준으로 찾는 번들 런타임 등, 읽기만). 링크 대상은 read 에도 있어야 읽혀요.
    link: (spec.link || []).map((p) => ({ from: expandHome(p, home), to: toHome(relative(home, expandHome(p, home))) })).filter((l) => l.from && !l.to.startsWith('..')),
    exec: (spec.exec || []).map((p) => expandHome(p, home)).filter(Boolean),
    // execDirs: 그 아래 실행 파일을 모두 실행해도 되는 폴더(플랫폼이 판마다 다른 해시 폴더에 풀어 둔 번들 런타임). 원래 홈의 읽기 전용 폴더만 적어요.
    execDirs: (spec.execDirs || []).map((p) => expandHome(p, home)).filter(Boolean),
    env: Object.fromEntries(Object.entries(spec.env || {}).map(([k, v]) => [k, String(v).replace(/\$HOME/g, tempHome || '$HOME').replace(/\$TMP/g, tempHome ? join(dirname(tempHome), 'tmp') : '$TMP').replace(/\$SHORT/g, shortDir || '$SHORT')])),
    // $SHORT: 이 실행만 쓰는 짧은 폴더가 필요한 칸(prepareIsolation 이 만들어요)
    short: Object.values(spec.env || {}).some((v) => String(v).includes('$SHORT')),
    mach: Array.isArray(spec.mach) ? spec.mach.filter((m) => m !== 'keychain') : [],
    localhost: Array.isArray(spec.net) && spec.net.includes('localhost'),
    pass: Array.isArray(spec.pass) ? spec.pass.filter((x) => typeof x === 'string' && /^[A-Za-z_][A-Za-z0-9_]*\*?$/.test(x)) : [],
    keychain: Array.isArray(spec.mach) && spec.mach.includes('keychain'),
  };
}

// ── 실행 파일 풀기: 셸 스크립트로 된 런처(Homebrew 래퍼·npm 의 #!/usr/bin/env node)는 실제 실행 파일과 런타임으로 바꿔 셸 없이 띄워요.

const realOf = (p) => { try { return realpathSync(p); } catch { return ''; } };
// 실행 파일의 폴더와, 홈 밖이면 한 단계 위(Homebrew Caskroom 의 판 폴더처럼 번들 정보가 있는 곳)까지 읽기 허용
function bundleRead(real) {
  const up = dirname(dirname(real));
  const homeReal = realOf(homedir()) || homedir();
  const parent = up !== '/' && !`${up}/`.startsWith(`${homeReal}/`) && !`${homeReal}/`.startsWith(`${up}/`) ? [up] : [];
  return [dirname(real), ...parent];
}
// 런처 힌트(isolation.launch)를 쓰기 전 확인: 격리 밖에서 런타임 <플래그> --version 이 0 으로 끝나는지. 시험에서 가짜로 바꿀 때만 바꿔요.
// 앱의 메인 스레드를 막지 않게 비동기로 부르고, 같은 파일(실제 경로·inode·크기·mtime·ctime)·같은 인자의 성공만 기억해요(실패는 다음에 다시 확인).
const versionSeen = new Set();
export const launcherDeps = {
  versionOk: async (command, args) => {
    let key;
    try { const st = statSync(command); key = JSON.stringify([realpathSync(command), st.ino, st.size, st.mtimeMs, st.ctimeMs, args]); } catch { return false; }
    if (versionSeen.has(key)) return true;
    const ok = await new Promise((res) => execFile(command, args, { timeout: 10000, env: { PATH: '/usr/bin:/bin' } }, (err) => res(!err)));
    if (ok) versionSeen.add(key);
    return ok;
  },
};
const HINT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/; // 런처의 실제 폴더 안 파일 이름 하나(폴더 구분·'..'·절대 경로 없음)
const HINT_FLAG = /^--[a-z0-9][a-z0-9-]*$/; // 값을 붙이지 않는 긴 플래그만
const HINT_ENV = /^[A-Z_][A-Z0-9_]*$/;
// 안전 실행이 정하는 변수와 런타임·로더를 바꾸는 변수는 런처에서 넘기지 않아요. NODE_OPTIONS 등은 플래그 허용 목록을 건너뛰게 해요.
// launch 힌트에 있으면 힌트 전체를 받지 않고(닫힘), Homebrew 래퍼의 VAR="값" 에 있으면 그 변수만 빼요(래퍼는 그대로 씀).
export const LAUNCHER_ENV_BLOCKED = /^(HOME|PATH|TMPDIR|SHELL|USER|LOGNAME|XDG_\w*|OHABOUT_\w*|ROOM_\w*|NODE_\w*|DYLD_\w*|LD_\w*)$/;
// Mach-O(64·32비트, 두 바이트 순서)와 유니버설(fat) 표지
const MACHO_MAGIC = new Set(['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca']);
function machoExecutable(p) {
  let fd;
  try {
    if (!(statSync(p).mode & 0o111)) return false;
    fd = openSync(p, 'r');
    const b = Buffer.alloc(4);
    return readSync(fd, b, 0, 4, 0) === 4 && MACHO_MAGIC.has(b.toString('hex'));
  } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}
/**
 * 셸 런처가 같은 폴더의 번들 런타임으로 스크립트를 띄우는 꼴(예: exec "$DIR/node" $FLAGS "$DIR/index.js" "$@")을 플랫폼 칸의 힌트로만 풀어요.
 * launch: { runtime, entry, flags, env, exec } — 이름은 런처의 실제 폴더(링크를 푼 것) 기준 파일 이름 하나.
 * 하나라도 어긋나면 null(셸 스크립트로 닫힘): 런타임이 그 폴더 안의 실행할 수 있는 Mach-O, entry 가 그 폴더 안의 일반 파일(둘 다 실제 경로가 폴더 밖이 아님),
 * 스크립트 글에 /런타임·/entry 이름이 그대로 나옴, exec 힌트(번들 도구)도 그 폴더 안의 Mach-O, 격리 밖에서 런타임 <플래그> --version 이 0.
 * 실행 허용은 런타임과 exec 힌트 파일만(폴더째 열지 않음). 플래그는 힌트에 적힌 것만 넘겨요.
 */
async function hintedLauncher(real, head, launch, versionOk) {
  if (!launch || typeof launch !== 'object' || Array.isArray(launch)) return null;
  const { runtime, entry, flags = [], env = {}, exec = [] } = launch;
  if (!Array.isArray(exec) || ![runtime, entry, ...exec].every((n) => typeof n === 'string' && HINT_NAME.test(n))) return null;
  if (!Array.isArray(flags) || !flags.every((f) => typeof f === 'string' && HINT_FLAG.test(f))) return null;
  if (!env || typeof env !== 'object' || Array.isArray(env) || !Object.entries(env).every(([k, v]) => HINT_ENV.test(k) && !LAUNCHER_ENV_BLOCKED.test(k) && typeof v === 'string')) return null;
  const dir = dirname(real);
  const inDir = (name) => { const p = realOf(join(dir, name)); try { return p && dirname(p) === dir && statSync(p).isFile() ? p : ''; } catch { return ''; } };
  const named = (name) => new RegExp(`/${name.replace(/\./g, '\\.')}(?=["'\\s]|$)`, 'm').test(head);
  const runtimeReal = inDir(runtime);
  const entryReal = inDir(entry);
  if (!runtimeReal || !entryReal || !machoExecutable(runtimeReal) || !named(runtime) || !named(entry)) return null;
  const tools = exec.map(inDir);
  if (!tools.every((p) => p && machoExecutable(p))) return null;
  if (!(await versionOk(runtimeReal, [...flags, '--version']))) return null;
  return { command: runtimeReal, prefix: [...flags, entryReal], env: { ...env }, exec: [...new Set([runtimeReal, ...tools])], read: bundleRead(runtimeReal) };
}
/**
 * 실행 파일을 셸 없이 띄울 모양으로(파일을 읽음, 비동기). → { command, prefix: [인자 앞], env: {}, exec: [실행 허용], read: [읽기 허용] }
 * - Mach-O 등 바이너리: 그대로
 * - #!/usr/bin/env node · #!/…/node: node 로 그 스크립트를 띄움(node 와 그 설치 폴더를 읽기 허용)
 * - Homebrew 래퍼(VAR="값" exec "경로" "$@"): 그 경로를 바로 띄우고 변수를 넘김
 * - bash·sh 런처 + 플랫폼 칸의 launch 힌트: 같은 폴더의 번들 런타임으로 entry 를 띄움(hintedLauncher)
 * 그 밖의 스크립트는 셸이 필요해 안전 실행에 쓸 수 없어요(null).
 */
export async function resolveLauncher(bin, { read = (p) => readFileSync(p), findNode = () => '', launch = null, versionOk = launcherDeps.versionOk } = {}) {
  const real = realOf(bin) || bin;
  let head = '';
  try { head = read(real).subarray(0, 4096).toString('utf8'); } catch { return null; }
  if (!head.startsWith('#!')) return { command: real, prefix: [], env: {}, exec: [real], read: bundleRead(real) };
  const first = head.split('\n')[0];
  if (/^#!\s*(\/usr\/bin\/env\s+(-S\s+)?node|\S*\/node)(\s|$)/.test(first)) {
    const node = /^#!\s*(\/\S*\/node)(\s|$)/.exec(first)?.[1] || findNode();
    const nodeReal = node ? realOf(node) || node : '';
    if (!nodeReal) return null;
    return { command: nodeReal, prefix: [real], env: {}, exec: [nodeReal], read: [dirname(dirname(nodeReal)), dirname(real), dirname(dirname(real))] };
  }
  const wrap = /^(?:\s*([A-Z_][A-Z0-9_]*="[^"$`\\]*"\s+)*)exec\s+"([^"$`\\]+)"\s+"\$@"\s*$/m.exec(head.split('\n').slice(1).join('\n'));
  if (/^#!\s*\/bin\/(ba)?sh/.test(first) && wrap) {
    const target = realOf(wrap[2]);
    if (!target) return null;
    const env = Object.fromEntries([...wrap[0].matchAll(/([A-Z_][A-Z0-9_]*)="([^"$`\\]*)"/g)].map((m) => [m[1], m[2]]).filter(([k]) => !LAUNCHER_ENV_BLOCKED.test(k)));
    const inner = await resolveLauncher(target, { read, findNode });
    return inner && inner.prefix.length === 0 ? { ...inner, env: { ...env, ...inner.env } } : null;
  }
  if (launch && /^#!\s*(\/usr\/bin\/env\s+(ba)?sh|\/bin\/(ba)?sh)(\s|$)/.test(first)) return hintedLauncher(real, head, launch, versionOk);
  return null;
}

// ── 로그인 정보(임시 홈에 복사하고, 갱신됐으면 토큰 칸만 돌려놓기)
// auth 항목의 모양(agentPlatforms.mjs 의 isolation.auth):
//   { from: '~/…/auth.json', pick?: [점 경로], sync?, rotate? }                       파일(JSON 이면 pick 한 칸만 옮김)
//   { keychain: { service, account: '$USER' }, to: '.claude/.credentials.json', pick, rotate }   키체인 항목을 임시 홈의 파일로
//   { keychain: { service, account }, store: 'keychain', to: 'Library/Keychains/login.keychain-db', format?, rotate }  그 항목만 든 임시 키체인으로(같은 to 의 항목들은 한 키체인에)
//   { from: '~/…/data.sqlite3', kind: 'sqlite', tables: { 표: [키…] | null }, key: '키 칸', rotate: { table, key, path } }  sqlite 의 정한 표·줄만(표 모양은 모두)
// 점 경로의 '*' 칸은 그 자리의 모든 키예요(맨 위 키가 계정마다 다른 파일, 예: Grok 의 `https://auth.x.ai::<계정 id>`). rotate·sync 의 경로에 써요.
// rotate: 갱신 토큰(refresh token)의 자리. 격리 안에서 이 값이 바뀌었는데 돌려놓지 못하면 주인에게 "다시 로그인이 필요할 수 있어요"를 알려요.
// sync: { fields: [돌려놓을 토큰 칸], identity: { jwt: [JWT 칸], claims: [[클레임 경로]] } }
//   격리 안에서 쓴 파일은 믿지 않아요. 원본 토큰과 새 토큰의 JWT 를 격리 밖에서 풀어 계정 표지(sub·email·계정 id)가 같을 때만,
//   원본 파일의 fields 칸만 바꿔요(API 키·auth_mode·계정 칸 등 나머지는 원본 그대로). 표지를 확인할 수 없는 플랫폼은 sync 를 두지 않아요.

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const readOr = (p) => { try { return readFileSync(p); } catch { return null; } };

// ── run 폴더(격리 안에서 쓸 수 있는 곳) 안의 파일을 앱이 읽을 때의 공통 도우미(2b 재검토 A)
// 앱은 격리 밖 권한으로 돌아요. 격리 안의 코드는 run 폴더 안의 경로나 중간 폴더를 링크(또는 하드 링크)로 바꿔 둘 수 있어서,
// 그대로 따라가면 밖의 파일을 읽거나(known·돌려놓기로 끌어들임) 지울 수 있어요. 그래서 실행이 끝나면 먼저 run 폴더를 쓰기 허용 밖 이름으로
// 옮겨(얼림, prepareIsolation 의 freeze) 더 바꾸지 못하게 하고, 그 안의 파일은 이 도우미로만 읽어요: 중간 폴더가 모두 링크가 아닌 폴더이고,
// 파일은 O_NOFOLLOW 로 연 일반 파일(하드 링크 아님)이며 실제 경로가 base 아래일 때만. 아니면 null(읽지 않음).
export function readInRun(base, path, max = 64 * 1024 * 1024) {
  const rel = relative(base, path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  let fd = null;
  try {
    if (!lstatSync(base).isDirectory()) return null;
    let cur = base;
    for (const seg of rel.split(sep).slice(0, -1)) { cur = join(cur, seg); if (!lstatSync(cur).isDirectory()) return null; }
    fd = openSync(path, FS.O_RDONLY | FS.O_NOFOLLOW);
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > max) return null;
    if (!realpathSync(path).startsWith(`${base}${sep}`)) return null;
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < st.size) { const n = readSync(fd, buf, off, st.size - off, off); if (!n) break; off += n; }
    return buf.subarray(0, off);
  } catch { return null; } finally { if (fd !== null) closeSync(fd); }
}
function atomicWrite(path, buf, mode) {
  const tmp = `${path}.ohabout-${randomBytes(4).toString('hex')}`;
  writeFileSync(tmp, buf, { mode, flag: 'wx' });
  renameSync(tmp, path);
}
const pathOf = (p) => (Array.isArray(p) ? p : String(p).split('.'));
const dig = (o, path) => pathOf(path).reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o);
function setPath(o, path, v) {
  const ks = pathOf(path);
  let cur = o;
  for (const k of ks.slice(0, -1)) { if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {}; cur = cur[k]; }
  cur[ks.at(-1)] = v;
}
/** 점 경로의 '*' 칸을 그 자리의 실제 키로 펼친 경로 목록('*' 가 없으면 그 경로 하나, 펼칠 곳이 객체가 아니면 없음). 순수 함수 */
export function expandPath(o, path) {
  let out = [[]];
  for (const k of pathOf(path)) {
    out = out.flatMap((p) => {
      if (k !== '*') return [[...p, k]];
      const x = dig(o, p);
      return x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).map((key) => [...p, key]) : [];
    });
  }
  return out;
}
/** 격리 안에서 갱신 토큰(rotate 경로)이 바뀌었는지. 새 파일에 있는 값이 원본과 다르면(새로 생긴 계정 키 포함) 바뀐 것. 순수 함수 */
export function rotatedToken(before, after, path) {
  if (!path) return false;
  return expandPath(after, path).some((p) => { const v = dig(after, p); return v !== undefined && v !== dig(before, p); });
}
const parseJson = (buf) => { try { const v = JSON.parse(Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf)); return v && typeof v === 'object' ? v : null; } catch { return null; } };
/** JSON 에서 정한 칸(점 경로, 'a.b' 는 a 안의 b 만)만 남긴 사본(pick 이 없으면 통째로). 순수 함수 */
export function pickJson(obj, pick) {
  if (!Array.isArray(pick) || !pick.length) return obj;
  const out = {};
  for (const p of pick) { const v = dig(obj, p); if (v !== undefined) setPath(out, p, structuredClone(v)); }
  return out;
}
/** JWT 의 내용(서명은 보지 않음). 모양이 아니면 null. 순수 함수 */
export function jwtClaims(token) {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3) return null;
  try { const v = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
/**
 * 새 토큰이 원본 토큰과 같은 계정인지(격리 밖에서, 순수 함수). identity: { jwt: [JWT 칸], claims: [[클레임 경로]] }
 * 원본 JWT 마다 그 JWT 에 있는 표지 클레임이 하나 이상 있어야 하고, 새 JWT 의 같은 클레임이 모두 같아야 해요. 풀 수 없으면 false.
 */
export function sameIdentity(orig, next, identity) {
  if (!identity?.jwt?.length || !identity?.claims?.length) return false;
  let checked = 0;
  // '*' 는 원본의 키로 펼쳐요. 새 파일에 같은 키가 없으면 풀 수 없어 false 예요.
  // '*' 로 펼친 자리(계정)는 하나하나 확인돼야 해요: 원본 JWT 를 풀 수 없거나 표지 클레임이 없는 계정이 하나라도 있으면 false
  // (mergeFields 가 원본의 모든 계정 키에 토큰 칸을 얹으니, 한 계정의 확인으로 다른 계정을 덮지 않게).
  for (const q of identity.jwt) {
    const wild = pathOf(q).includes('*');
    for (const p of expandPath(orig, q)) {
      const a = jwtClaims(dig(orig, p));
      if (!a) { if (wild) return false; continue; }
      const b = jwtClaims(dig(next, p));
      if (!b) return false;
      let here = 0;
      for (const c of identity.claims) {
        const x = dig(a, c);
        if (x === undefined || x === null || x === '') continue;
        if (JSON.stringify(x) !== JSON.stringify(dig(b, c))) return false;
        here++;
      }
      if (wild && !here) return false;
      checked += here;
    }
  }
  return checked > 0;
}
/** 원본 JSON 에 새 JSON 의 fields 칸만 얹은 것(나머지 칸은 원본 그대로, '*' 는 원본에 있는 키만). 순수 함수 */
export function mergeFields(orig, next, fields) {
  const out = structuredClone(orig);
  for (const f of (fields || []).flatMap((q) => expandPath(orig, q))) { const v = dig(next, f); if (typeof v === 'string' || typeof v === 'number') setPath(out, f, v); }
  return out;
}

// 이번 실행들이 임시 홈에 옮긴 로그인 값(내보내기 검사 secretText 의 known 으로 대조). 메모리에만, 1시간 지나면 잊어요.
const seenSecrets = new Map(); // 값 → 마지막으로 옮긴 시각
const SECRET_TTL = 60 * 60e3;
// 토큰처럼 보이는 값만 기억해요(주소·시각·권한 이름·ARN 같은 평범한 값이 답에 나와도 보류되지 않게).
// 20자 넘고, 빈칸 없고, 글자와 숫자가 섞이고, 서로 다른 글자가 10개 넘는 것. 순수 함수
export const tokenLike = (v) => typeof v === 'string' && v.length >= 20 && !/\s/.test(v) && /[A-Za-z]/.test(v) && /\d/.test(v)
  && !/^(https?:|arn:|\d{4}-\d{2}-\d{2})/i.test(v) && new Set(v).size > 10;
function rememberSecrets(value) {
  const add = (v) => { if (tokenLike(v)) seenSecrets.set(v, Date.now()); };
  const walk = (v, depth = 0) => {
    if (depth > 6 || v === null || v === undefined) return;
    if (typeof v === 'string') { add(v); const j = parseJson(v); if (j) walk(j, depth + 1); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(value);
}
/** 최근 안전 실행에 옮긴 로그인 값들(1시간 안). 봇 답 검사에 써요. */
export function knownSecrets() {
  const now = Date.now();
  for (const [v, at] of seenSecrets) if (now - at > SECRET_TTL) seenSecrets.delete(v);
  return [...seenSecrets.keys()];
}
export const forgetSecrets = () => seenSecrets.clear();

// 키체인 항목 읽기·쓰기(앱 쪽, 격리 밖에서). 값은 기록에 남기지 않아요. file: 키체인 파일(없으면 기본 검색 목록)
const SECURITY = '/usr/bin/security';
function keychainRead({ service, account }, file = '') {
  return new Promise((res) => {
    execFile(SECURITY, ['find-generic-password', '-a', account, '-s', service, '-w', ...(file ? [file] : [])], { timeout: 10000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => res(err ? null : String(stdout).replace(/\n$/, '')));
  });
}
function securityStdin(line) {
  return new Promise((res) => {
    const child = spawn(SECURITY, ['-i'], { stdio: ['pipe', 'ignore', 'ignore'] });
    // 키체인이 잠겼거나 화면 없는 세션에서 입력을 기다리면 끝나지 않을 수 있어 15초 뒤 끝내고 실패로 닫아요.
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* 끝남 */ } res(false); }, 15000);
    timer.unref?.();
    child.on('error', () => { clearTimeout(timer); res(false); });
    child.on('exit', (code) => { clearTimeout(timer); res(code === 0); });
    child.stdin.end(`${line}\n`);
  });
}
const q = (s) => `"${String(s).replace(/(["\\])/g, '\\$1')}"`;
const userName = () => { try { return process.env.USER || userInfo().username; } catch { return ''; } };
const keychainRef = (k) => ({ service: String(k.service || ''), account: String(k.account || '$USER').replace(/\$USER/g, userName()) });
// 시험에서 가짜로 바꿀 때만 바꿔요(앱에서는 늘 /usr/bin/security). read: 항목 읽기, run: 인자로 부르기, stdin: security -i 에 한 줄
export const keychainDeps = { read: keychainRead, run: (args) => new Promise((res) => execFile(SECURITY, args, { timeout: 15000 }, (err, stdout) => res(err ? null : String(stdout)))), stdin: securityStdin };
const runSecurity = (args) => keychainDeps.run(args);
const keychainList = async () => (await runSecurity(['list-keychains', '-d', 'user']) || '').split('\n').map((x) => x.trim().replace(/^"|"$/g, '')).filter(Boolean);
// 임시 키체인 만들기는 차례로(만들 때 사용자 검색 목록에 잠깐 더해지므로, 바로 되돌리며 이 앱의 임시 키체인은 늘 빼요).
let keychainChain = Promise.resolve();
function keychainLocked(fn) { const run = keychainChain.then(fn, fn); keychainChain = run.catch(() => null); return run; }
async function restoreList() {
  const root = rootDir();
  const list = await keychainList();
  const keep = list.filter((p) => !p.startsWith(`${root}${sep}`) && !p.startsWith(`/private${root}${sep}`));
  if (keep.length !== list.length && keep.length) await runSecurity(['list-keychains', '-d', 'user', '-s', ...keep]);
}
/**
 * 임시 홈에 그 항목만 든 키체인을 만들어요(격리 안에서는 홈 기준 기본 검색 목록이 이 키체인뿐이라, 실제 로그인 키체인의 다른 항목은 보이지 않아요).
 * 실제 확인: 격리 안의 security 가 임시 키체인의 항목은 찾고 실제 키체인의 Claude Code-credentials 는 찾지 못했어요.
 * more: 같은 실행에서 이 함수가 방금 만든 키체인에 항목을 더할 때(만들기·설정은 건너뜀, 실패해도 지우지 않고 run 폴더와 함께 지워요). copyAuth 만 정해요.
 */
async function makeTempKeychain(file, ref, value, { more = false } = {}) {
  const pass = randomBytes(24).toString('hex');
  return keychainLocked(async () => {
    try {
      if (!more) {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        if ((await runSecurity(['create-keychain', '-p', pass, file])) === null) return false;
        await runSecurity(['set-keychain-settings', file]); // 잠그는 시간 없음(실행 중에 잠기지 않게)
      }
      if (await keychainDeps.stdin(`add-generic-password -A -a ${q(ref.account)} -s ${q(ref.service)} -X ${Buffer.from(value, 'utf8').toString('hex')} ${q(file)}`)) return true;
      if (!more) await runSecurity(['delete-keychain', file]);
      return false;
    } finally { await restoreList(); }
  });
}
// 임시 키체인은 만들 때 검색 목록에서 바로 빼 두어(restoreList) 정리 때 security delete-keychain 을 부르지 않아요(2b 재검토 A).
// delete-keychain 은 경로의 링크를 따라가 격리 밖 파일(주인의 로그인 키체인 포함)을 지울 수 있었어요. 파일은 run 폴더와 함께 지우고, 검색 목록만 한 번 더 봐요.
const settleKeychains = () => keychainLocked(() => restoreList()).catch(() => {});
// go-keyring(Go 의 키체인 모듈)이 담는 값 'go-keyring-base64:<base64>' 를 JSON 으로 읽어요(계정 견주기에만 씀).
const keychainJson = (text, format) => parseJson(format === 'go-keyring' ? Buffer.from(String(text).replace(/^go-keyring-base64:/, ''), 'base64') : text);

/** sqlite 파일에서 정한 표·줄만 남긴 사본을 만들어요(지난 대화 같은 다른 표는 옮기지 않음). node:sqlite 가 없으면 실패로 닫아요. */
async function sqliteModule() {
  try { return await import('node:sqlite'); } catch { throw friendly(tr('agents.iso.noMove')); }
}
async function copySqlite(from, to, tables, keyCol) {
  const sqlite = await sqliteModule();
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  const src = new sqlite.DatabaseSync(from, { readOnly: true });
  const dst = new sqlite.DatabaseSync(to);
  const snap = {};
  try {
    // 표 모양은 모두 옮기고(플랫폼이 이전 판 표를 다시 만들려다 실패하지 않게), 줄은 정한 표·키만 옮겨요.
    for (const { sql } of src.prepare("select sql from sqlite_master where sql is not null and name not like 'sqlite_%' order by case type when 'table' then 0 else 1 end").all()) dst.exec(sql);
    for (const [t, keys] of Object.entries(tables || {})) {
      if (!/^\w+$/.test(t)) continue;
      const row = src.prepare("select sql from sqlite_master where type='table' and name=?").get(t);
      if (!row?.sql) continue;
      const rows = src.prepare(`select * from "${t}"`).all().filter((r) => !Array.isArray(keys) || keys.includes(r[keyCol]));
      snap[t] = rows;
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]);
      const ins = dst.prepare(`insert into "${t}" (${cols.map((c) => `"${c}"`).join(',')}) values (${cols.map(() => '?').join(',')})`);
      for (const r of rows) ins.run(...cols.map((c) => r[c]));
    }
  } finally { src.close(); dst.close(); }
  chmodSync(to, 0o600);
  return snap;
}
/** run 폴더 안의 sqlite 를 안전하게 읽어요: 파일(과 -wal·-shm)을 readInRun 으로 읽어 앱만 쓰는 곳(scratch)에 옮긴 뒤 그 사본을 열어요. */
async function sqliteSnapInRun(base, path, tables, keyCol, scratch) {
  const main = readInRun(base, path);
  if (!main) return null;
  mkdirSync(scratch, { recursive: true, mode: 0o700 });
  const copy = join(scratch, 'db.sqlite3');
  writeFileSync(copy, main, { mode: 0o600, flag: 'wx' });
  for (const ext of ['-wal', '-shm']) { const b = readInRun(base, `${path}${ext}`); if (b) writeFileSync(`${copy}${ext}`, b, { mode: 0o600, flag: 'wx' }); }
  return sqliteSnap(copy, tables, keyCol, false);
}
async function sqliteSnap(path, tables, keyCol, readOnly = true) {
  const sqlite = await sqliteModule();
  const db = new sqlite.DatabaseSync(path, { readOnly });
  const snap = {};
  try {
    for (const [t, keys] of Object.entries(tables || {})) {
      if (!/^\w+$/.test(t)) continue;
      try { snap[t] = db.prepare(`select * from "${t}"`).all().filter((r) => !Array.isArray(keys) || keys.includes(r[keyCol])); } catch { snap[t] = []; }
    }
  } finally { db.close(); }
  return snap;
}

/**
 * 플랫폼 → 격리 밖에서 짧은 접근 토큰을 갱신하는 길(플랫폼 번호 → async 함수, 실행부가 넣음). 로그인은 살아 있는데 한동안 쓰지 않아 접근 토큰만 끝난 때,
 * 사람에게 시키지 않고 원래 플랫폼이 스스로 갱신하게 한 번 물어봐요(토큰은 앱이 만지지 않음).
 */
export const loginRefresh = {};

/**
 * 임시 홈에 로그인 정보를 옮겨요(list: resolveSpec 의 auth). → 돌려놓기·알림에 쓸 기록 목록. 원본이 없으면(로그인 전) 실패로 닫아요.
 * 접근 토큰이 끝났으면(expires) refresh 로 한 번 갱신해 다시 읽고, 그래도 끝나 있으면 실패로 닫아요.
 */
export async function copyAuth(list, label = '', { refresh = null } = {}) {
  const expired = () => friendly(tr('agents.iso.loginExpired', { label: label || tr('agents.iso.platformFallback') }), 'isolation');
  const sourceOf = (a) => (a.keychain ? keychainDeps.read(keychainRef(a.keychain)) : readOr(a.from));
  const out = [];
  const made = new Set(); // 이번에 만든 임시 키체인(같은 자리의 다음 항목은 그 키체인에 더해요)
  // expiry: { jwt: 점 경로('' 는 값 자체가 JWT), minSec }. 갱신 토큰을 격리 안에 옮기는 칸이 격리 안에서 갱신하지 않게(갱신 토큰이 바뀌면 원래 로그인이
  // 끊길 수 있고, 임시 키체인은 실행 뒤 읽지 않아 알릴 수도 없어요), 무엇이든 만들거나 쓰기 전에 접근 토큰의 exp 가 minSec 넘게 남았는지 봐요.
  // 칸 모양이 틀리거나 exp 를 풀 수 없으면 닫아요. 글·기록에 토큰과 시각을 넣지 않아요. 확인한 값을 그대로 옮겨요(다시 읽지 않음).
  const pre = new Map();
  for (const a of list) {
    if (a.expiry === undefined) continue;
    // sqlite 칸은 토큰 자리를 가리킬 길이 없어 확인할 수 없어요. 건너뛰지 않고 닫아요.
    if (a.kind === 'sqlite') throw expired();
    const raw = await sourceOf(a);
    pre.set(a, raw);
    if (raw === null || raw === undefined) continue; // 없음은 아래에서(로그인이 필요해요·optional)
    const e = a.expiry;
    const shapeOk = e && typeof e === 'object' && !Array.isArray(e) && typeof e.jwt === 'string' && Number.isFinite(e.minSec) && e.minSec > 0;
    const token = shapeOk ? (e.jwt === '' ? String(raw) : dig(a.keychain ? keychainJson(raw, a.format) : parseJson(raw), e.jwt)) : undefined;
    const exp = Number(jwtClaims(typeof token === 'string' ? token : '')?.exp);
    if (!shapeOk || !Number.isFinite(exp) || exp * 1000 < Date.now() + e.minSec * 1000) throw expired();
  }
  for (const a of list) {
    const missing = () => { if (!a.optional) throw friendly(tr('agents.iso.noLogin'), 'isolation'); };
    mkdirSync(dirname(a.to), { recursive: true, mode: 0o700 });
    if (a.kind === 'sqlite') {
      if (!existsSync(a.from)) { missing(); continue; }
      const snap = await copySqlite(a.from, a.to, a.tables, a.key || 'key');
      rememberSecrets(snap);
      out.push({ ...a, snap });
      continue;
    }
    let raw = pre.has(a) ? pre.get(a) : await sourceOf(a);
    if (raw === null || raw === undefined) { missing(); continue; }
    if (a.keychain && a.store === 'keychain') {
      // 키체인 항목을 임시 키체인으로(격리 안의 플랫폼이 security 로 그 항목만 찾게)
      const json = keychainJson(raw, a.format);
      rememberSecrets(raw); if (json) rememberSecrets(json);
      if (!(await makeTempKeychain(a.to, keychainRef(a.keychain), raw, { more: made.has(a.to) }))) throw friendly(tr('agents.iso.moveFailed'), 'isolation');
      made.add(a.to);
      out.push({ ...a, copied: sha(Buffer.from(raw)), json });
      continue;
    }
    let json = parseJson(raw);
    // expires: 접근 토큰이 끝나는 시각의 칸. 갱신 토큰을 옮기지 않는 플랫폼은 끝난 토큰으로 격리 안에서 갱신하지 못하니, 격리 밖에서 먼저 갱신해 봐요.
    const over = () => {
      let t = Number(dig(json, a.expires));
      if (t > 0 && t < 1e12) t *= 1000;
      return t > 0 && t < Date.now() + 60e3;
    };
    if (a.expires && json && over()) {
      if (refresh) {
        try { await refresh(); } catch { /* 갱신하지 못하면 아래에서 알려요 */ }
        raw = await sourceOf(a);
        if (raw === null || raw === undefined) { missing(); continue; }
        json = parseJson(raw);
      }
      if (json && over()) throw expired();
    }
    if (a.pick && !json) throw friendly(tr('agents.iso.readFailed'), 'isolation');
    const kept = json ? (a.pick ? pickJson(json, a.pick) : json) : null;
    const body = kept && a.pick ? Buffer.from(JSON.stringify(kept)) : Buffer.from(raw);
    writeFileSync(a.to, body, { mode: 0o600 });
    rememberSecrets(kept || String(raw));
    out.push({ ...a, before: sha(Buffer.from(raw)), copied: sha(body), json: kept });
  }
  return out;
}

/**
 * 실행이 끝난 뒤의 로그인 정보 처리(격리 밖에서). → { synced, notices: [글] }
 * - sync 가 있는 항목(JWT 로 계정을 확인할 수 있는 것): 갱신 토큰이 바뀌었고, 원본이 그사이 그대로이고, 원본 토큰과 새 토큰의 계정 표지가 같으면
 *   원본의 sync.fields 칸만 바꿔요. 격리 안에서 바꾼 다른 칸(API 키·auth_mode·계정 칸)은 옮기지 않아요.
 * - 그 밖: 돌려놓지 않아요. 갱신 토큰(rotate)이 바뀌었으면 원래 로그인이 끊겼을 수 있어 알려요.
 */
export async function syncAuthBack(copied, { warn = () => {}, label = '', base = '', scratch = '', now = () => new Date() } = {}) {
  let synced = 0;
  const notices = [];
  // base: 얼린 run 폴더(격리 안에서 더 바꿀 수 없음). 없으면 격리 안의 파일을 믿고 읽을 수 없어 아무것도 하지 않아요.
  if (!base) return { synced, notices };
  const inRun = (p) => readInRun(base, p);
  const relogin = () => notices.push(tr('agents.iso.reloginChanged', { label: label || tr('agents.iso.platformFallback') }));
  for (const a of copied) {
    try {
      if (a.kind === 'sqlite') {
        const r = a.rotate;
        if (!r) continue;
        const after = await sqliteSnapInRun(base, a.to, { [r.table]: [r.key] }, a.key || 'key', join(scratch, String(copied.indexOf(a))));
        if (!after) continue;
        const valueOf = (rows) => { const row = (rows || []).find((x) => x[a.key || 'key'] === r.key); return dig(parseJson(row?.[r.col || 'value']) || {}, r.path); };
        const before = valueOf(a.snap?.[r.table]);
        const now = valueOf(after[r.table]);
        if (before !== undefined && now !== undefined && now !== before) relogin();
        continue;
      }
      // 임시 키체인은 실행 뒤 읽지 않아요(security 가 경로의 링크를 따라가요). 돌려놓지도 않으니 읽을 까닭이 없어요.
      if (a.keychain && a.store === 'keychain') continue;
      const after = inRun(a.to);
      if (!after || sha(after) === a.copied) continue;
      const afterJson = parseJson(after);
      const rotated = rotatedToken(a.json, afterJson, a.rotate);
      if (!a.sync) { if (rotated) relogin(); continue; }
      // 원본이 링크면 이름 바꾸기로 링크가 일반 파일로 바뀌어 버려요. 돌려놓지 않고 알려요.
      if (lstatSync(a.from).isSymbolicLink()) {
        warn('원래 로그인 파일이 링크라 돌려놓지 않았어요'); // hangul-ok: log line, not shown
        if (rotated) notices.push(tr('agents.iso.reloginLink', { label: label || tr('agents.iso.platformFallback') }));
        continue;
      }
      const nowRaw = readOr(a.from);
      if (nowRaw === null || sha(nowRaw) !== a.before) continue; // 그사이 원본이 바뀜(다른 곳에서 갱신) — 원본의 새 토큰을 그대로 둠
      const orig = parseJson(nowRaw);
      if (!orig || !afterJson || !sameIdentity(orig, afterJson, a.sync.identity)) {
        warn('안전 실행의 로그인 정보가 원래 계정과 같은지 확인하지 못해 돌려놓지 않았어요'); // hangul-ok: log line, not shown
        if (rotated) relogin();
        continue;
      }
      // 갱신 시각(stamp)은 격리 안에서 넣은 값을 받지 않고 앱이 지금 시각으로 넣어요.
      const merged = mergeFields(orig, afterJson, a.sync.fields);
      if (a.sync.stamp) setPath(merged, a.sync.stamp, now().toISOString());
      const body = Buffer.from(JSON.stringify(merged, null, 2));
      // 확인과 쓰기 사이 틈을 줄여요: 쓰기 바로 앞에 원본을 다시 견줘요(그사이 바뀌었으면 쓰지 않음).
      const again = readOr(a.from);
      if (again === null || sha(again) !== a.before || lstatSync(a.from).isSymbolicLink()) continue;
      atomicWrite(a.from, body, statSync(a.from).mode & 0o777);
      synced++;
    } catch (e) { warn('안전 실행의 로그인 정보를 확인하지 못했어요', e); } // hangul-ok: log line, not shown
  }
  return { synced, notices };
}

// ── 실행 준비

let baseDir = '';
/** 임시 홈들을 둘 곳(앱이 정함, 기본은 시스템 임시 폴더). 실제 경로로 바꿔 둬요(/var → /private/var). */
export function setIsolationRoot(dir) { baseDir = dir; }
const rootDir = () => {
  const d = baseDir || join(tmpdir(), 'ohabout-isolation');
  mkdirSync(d, { recursive: true, mode: 0o700 });
  return realOf(d) || d;
};

// ── 격리 프로세스 끝내기(2b 재검토 뒤 보강): 실행이 끝나 정리할 때, 그 실행에서 살아남은 자식(부모가 끝난 뒤에도 도는 것)까지 끝내요.
// 살아남으면 옮긴 로그인 값을 든 채 443 으로 나가거나, 지운 run 폴더 이름을 다시 만들 수 있어서예요. 플랫폼과 상관없이 같은 방법이에요.
// 범위: 그 실행의 환경 표지(OHABOUT_RUN=<실행 번호>, 실행마다 무작위)를 가진 프로세스와 그 프로세스 그룹(안전 실행은 늘 새 그룹으로 띄움, detached).
// 앱 자신의 프로세스 그룹은 건드리지 않아요.
// 표지만으로는 모자라요: macOS 는 시스템 프로그램(/bin/sh 등)의 환경을 보여 주지 않고, 환경을 비운 것에는 표지가 없어요. 그래서 새 세션으로 빠진 것은
// 부모를 잃은 프로세스 가운데 이 실행의 폴더에서 도는 것으로 한 번 더 찾아요(strays). 폴더까지 옮겨 빠진 것은 이 실행의 것인지 증명할 수 없어 끝내지 않고
// "확인하지 못함"으로 알려요. 그런 것도 Seatbelt 안에 그대로 있어요(잰 것: 밖의 파일·다른 프로그램 실행·localhost 는 막히고, 443 연결과
// 지운 run 폴더 이름을 다시 만드는 것은 돼요).
// ps 는 동기로 불러 앱이 멈추지 않게 5초 시간 제한을 둬요. 실패하면 null(찾지 못함과 구분).
// 시험에서 ps·lsof 실패를 흉내 낼 때만 바꿔요(앱에서는 늘 /bin/ps·/usr/sbin/lsof).
export const processDeps = { ps: '/bin/ps', lsof: '/usr/sbin/lsof' };
const PS_MS = 5000;
const ownGroup = () => { try { return Number(execFileSync(processDeps.ps, ['-o', 'pgid=', '-p', String(process.pid)], { timeout: PS_MS }).toString().trim()); } catch { return 0; } };
/**
 * 그 실행 번호의 표지를 환경에 가진 프로세스들 → [{ pid, pgid }] (이 앱 자신은 빼요). ps 를 부르지 못하면 null.
 * ps -E 는 명령줄과 환경을 한 줄에 이어 보여 줘 구분하지 못해요. 그래서 -E 없이 명령줄만 한 번 더 보고, 명령줄에 표지가 있는 프로세스는 빼요
 * (바깥 프로세스가 인자에 OHABOUT_RUN=<번호> 를 넣어 엉뚱하게 끝나지 않게). 표지는 ohabout 이 안전 실행의 환경에만 넣어요.
 */
export function runProcesses(runId) {
  if (!/^[0-9a-f]{16}$/.test(String(runId))) return [];
  let withEnv = ''; let argvOnly = '';
  try {
    withEnv = execFileSync(processDeps.ps, ['-axww', '-E', '-o', 'pid=,pgid=,command='], { maxBuffer: 256 * 1024 * 1024, timeout: PS_MS }).toString();
    argvOnly = execFileSync(processDeps.ps, ['-axww', '-o', 'pid=,command='], { maxBuffer: 256 * 1024 * 1024, timeout: PS_MS }).toString();
  } catch { return null; }
  const mark = new RegExp(`(?:^|\\s)OHABOUT_RUN=${runId}(?:\\s|$)`);
  const inArgv = new Set(argvOnly.split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter((m) => m && mark.test(m[2])).map((m) => Number(m[1])));
  return withEnv.split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter((m) => m && mark.test(m[3])).map((m) => ({ pid: Number(m[1]), pgid: Number(m[2]) }))
    .filter((x) => x.pid !== process.pid && !inArgv.has(x.pid));
}
const killQuiet = (target, sig) => { try { process.kill(target, sig); } catch { /* 이미 끝남 */ } };
// 그룹에 아직 프로세스가 있는지(신호 0). 없으면 ESRCH.
const groupAlive = (g) => { try { process.kill(-g, 0); return true; } catch (e) { return e?.code === 'EPERM'; } };
/** 프로세스의 시작 시각(ps lstart, 시간대가 바뀌어도 같게 UTC). 그룹 번호가 다시 쓰였는지 견주는 데 써요. 모르면 '' */
export function startOf(pid) {
  try { return execFileSync(processDeps.ps, ['-o', 'lstart=', '-p', String(pid)], { timeout: PS_MS, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }).toString().trim(); } catch { return ''; }
}
/**
 * 실행이 띄운 그룹의 기록. 그룹이 비면 바로 빼요: 그 뒤에 같은 번호로 생긴 그룹은 남의 것이에요.
 * → { add(pid), list(): [{ pgid, start, kept }], stop() } (kept: 비는 것을 지켜본 기록이라 리더가 끝났어도 남은 구성원은 이 실행의 것)
 */
export function groupLog() {
  const groups = new Map();
  let timer = null;
  const prune = () => { for (const g of groups.keys()) if (!groupAlive(g)) groups.delete(g); };
  return {
    add(pid) {
      if (!Number.isSafeInteger(pid) || pid <= 1 || groups.has(pid)) return;
      groups.set(pid, startOf(pid));
      timer ||= setInterval(prune, 1000);
      timer.unref?.();
    },
    list() { prune(); return [...groups].map(([pgid, start]) => ({ pgid, start, kept: true })); },
    stop() { clearInterval(timer); timer = null; },
  };
}
/**
 * 적어 둔 그룹 가운데 지금도 그 실행의 그룹인 것. 그룹 리더가 살아 있으면 시작 시각이 적어 둔 것과 같아야 하고(번호가 다른 프로그램에 다시 쓰였을 수 있음),
 * 리더가 끝났으면 비는 것을 지켜본 기록(groupLog)이거나 이번에 리더를 확인한 그룹이어야 해요.
 */
function ourGroups(groups, own) {
  return groups.filter(({ pgid, start, kept }) => {
    if (!Number.isSafeInteger(pgid) || pgid <= 1 || pgid === own || pgid === process.pid || !groupAlive(pgid)) return false;
    let leaderAlive = true;
    try { process.kill(pgid, 0); } catch (e) { leaderAlive = e?.code === 'EPERM'; }
    return leaderAlive ? !!start && startOf(pgid) === start : kept === true;
  });
}
/** lsof -d cwd,txt -Fpfn 의 글 → Map(번호 → { cwd, exe }) */
export function lsofFiles(out) {
  const seen = new Map();
  let at = null; let fd = '';
  for (const l of out.split('\n')) {
    if (l[0] === 'p') seen.set(Number(l.slice(1)), at = { cwd: '', exe: '' });
    else if (l[0] === 'f') fd = l.slice(1);
    else if (l[0] === 'n' && at) { if (fd === 'cwd') at.cwd = l.slice(1); else at.exe ||= l.slice(1); } // txt 의 첫 줄이 실행 파일, 나머지는 라이브러리
  }
  return seen;
}
const START_SLACK_MS = 5000; // ps 의 시작 시각은 초까지라 조금 넉넉히
/**
 * 표지가 보이지 않는 채 빠져나온 것 찾기. 빠져나온 프로세스는 부모를 잃어 launchd(1) 아래로 가요. 그래서 실행이 시작된 뒤에 뜬 내 프로세스 가운데
 * 조상이 1 까지 모두 그런 것만 보고(살아 있는 터미널·앱의 자식은 빠짐), 커널이 아는 폴더(cwd)와 실행 파일(txt)로 갈라요(ps 의 이름은 스스로 바꿀 수 있어요).
 * 안전 실행에만 써요: 폴더(run-<무작위>)를 다른 프로그램이 쓰지 않고, 그 안의 것은 밖의 앱을 켤 수 없어요. 가두지 않은 실행은 serviceBots/runProcs.mjs.
 * scope: { dir: 이 실행만 쓰는 폴더, exec·execDirs: 안전 실행이 허용한 실행 파일, since: 시작한 때(ms) }
 * → { ours: [번호](dir 안에서 도는 것), unsure: 수(허용한 실행 파일이지만 이 실행의 것인지 모름) }. 볼 수 없으면 null.
 */
function strays({ dir, exec = [], execDirs = [], since }) {
  const rows = new Map();
  try {
    // 시작 시각은 언어 설정에 따라 모양이 달라요
    for (const l of execFileSync(processDeps.ps, ['-axo', 'pid=,ppid=,uid=,stat=,lstart='], { maxBuffer: 64 * 1024 * 1024, timeout: PS_MS, env: { ...process.env, LC_ALL: 'C' } }).toString().split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(l);
      if (m) rows.set(Number(m[1]), { ppid: Number(m[2]), uid: Number(m[3]), gone: m[4].startsWith('Z'), start: Date.parse(m[5]) });
    }
  } catch { return null; }
  // 시작 시각을 읽지 못하면(NaN) 빼지 않아요
  const late = (p) => p && !p.gone && p.uid === process.getuid() && !(p.start < since - START_SLACK_MS);
  const orphan = (pid) => { for (let p = pid, n = 0; n < 1000; n++) { if (p === process.pid || !late(rows.get(p))) return false; p = rows.get(p).ppid; if (p <= 1) return true; } return true; };
  const pids = [...rows.keys()].filter((p) => p > 1 && orphan(p));
  if (!pids.length) return { ours: [], unsure: 0 };
  let out = '';
  try {
    out = execFileSync(processDeps.lsof, ['-nP', '-w', '-a', '-d', 'cwd,txt', '-p', pids.join(','), '-Fpfn'], { maxBuffer: 64 * 1024 * 1024, timeout: PS_MS, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  } catch (e) {
    if (e?.status !== 1 || e.signal) return null; // 1: 그사이 끝난 번호가 있음(나머지는 그대로 나와요)
    out = String(e.stdout || '');
  }
  const seen = lsofFiles(out);
  const ours = []; let unsure = 0;
  for (const pid of pids) {
    const s = seen.get(pid);
    if (s && [s.cwd, s.exe].some((p) => p.startsWith('/') && within(dir, p))) ours.push(pid);
    else if (s?.exe ? exec.includes(s.exe) || execDirs.some((d) => within(d, s.exe)) : alive(pid)) unsure++;
  }
  return { ours, unsure };
}
/**
 * 그 실행의 프로세스를 끝내고(TERM → 끝나지 않으면 KILL) 끝났는지 확인해요. → 남은 수. 0 은 하나도 남지 않은 것을 확인한 때만이고, 확인하지 못했으면 -1.
 * - 실행부가 띄울 때 적어 둔 그룹(groups: groupLog().list()): 그룹째 끝내요(지금도 그 실행의 그룹일 때만, ourGroups).
 * - 환경 표지로 찾은 프로세스: 적어 둔 그룹 안이면 그룹째, 밖이면(새 세션으로 빠진 자식) 그 프로세스 하나만 끝내요.
 *   표지만 맞는 바깥 그룹을 통째로 끝내지 않아요(엉뚱한 프로그램을 끝내지 않게).
 * - 표지가 보이지 않는 채 새 세션으로 빠진 것(scope 를 준 때, strays): 이 실행의 폴더에서 도는 것만 하나씩 끝내요.
 * ps 가 환경을 보여 주지 않거나 부르지 못해도 그룹으로 끝내요. 그때와 scope 가 없는 때, 이 실행의 것인지 모르는 것이 남은 때는 -1 이에요(조용히 0 으로 넘기지 않음).
 */
export async function endRunProcesses(runId, { groups = [], scope = null, graceMs = 1500, waitMs = 3000 } = {}) {
  const own = ownGroup();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const recorded = groups.map((g) => (typeof g === 'number' ? { pgid: g, start: startOf(g) } : { ...g }));
  const look = () => {
    const procs = runProcesses(runId);
    const live = ourGroups(recorded, own);
    for (const g of live) g.kept = true; // 리더를 확인한 그룹은 이번에 끝내는 동안 이 실행의 것이에요
    const inGroup = new Set(live.map((g) => g.pgid));
    const loose = (procs || []).filter((x) => !inGroup.has(x.pgid));
    const out = scope && strays(scope);
    for (const pid of out?.ours || []) if (!loose.some((x) => x.pid === pid)) loose.push({ pid });
    return { live, loose, n: live.length + loose.length, sure: procs !== null && !!out && !out.unsure };
  };
  const hit = (sig, { live, loose }) => { for (const g of live) killQuiet(-g.pgid, sig); for (const p of loose) killQuiet(p.pid, sig); };
  let now = look();
  if (now.n) hit('SIGTERM', now);
  for (let t = 0; t < graceMs && now.n; t += 100) { await sleep(100); now = look(); }
  if (now.n) hit('SIGKILL', now);
  for (let t = 0; t < waitMs && now.n; t += 100) { await sleep(100); now = look(); }
  return now.n || (now.sure ? 0 : -1);
}

/**
 * 밖의 명령을 시간 제한 안에서만 돌려요(안전 실행 확인·판 확인). 시간이 지나면 그 프로세스 그룹을 끝내고, 자식이 출력 파이프를 잡고 있어도
 * 기다리지 않고 끝나요(execFile 은 파이프가 닫힐 때까지 기다려 끝나지 않을 수 있었어요). → { code, stdout, timedOut }
 */
export function runBounded(command, args, { env, cwd, timeoutMs = 30000, maxBytes = 1024 * 1024, onSpawn = null } = {}) {
  return new Promise((res) => {
    let out = '';
    let done = false;
    let child;
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); res({ stdout: out, ...r }); };
    try { child = spawn(command, args, { env, cwd, detached: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return res({ code: -1, stdout: '', timedOut: false }); }
    onSpawn?.(child.pid);
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* 끝남 */ } } finish({ code: -1, timedOut: true }); }, timeoutMs);
    timer.unref?.();
    child.stdout.on('data', (b) => { if (out.length < maxBytes) out += b; });
    child.on('error', () => finish({ code: -1, timedOut: false }));
    // 'exit' 에서 끝내요('close' 는 자식이 파이프를 잡고 있으면 오지 않아요). 남은 출력은 잠깐만 더 받아요.
    // 끝난 뒤에도 그 그룹에 남은 자식(뒤로 돌린 프로세스 등)은 끝내요(고아로 남지 않게).
    child.on('exit', (code) => { setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 남은 것 없음 */ } try { child.stdout.destroy(); } catch { /* 끝남 */ } finish({ code, timedOut: false }); }, 50); });
  });
}

// 지금 이 프로세스가 쓰는 임시 홈(정리에서 빼요). 다른 ohabout(같은 Mac 의 다른 앱)이 쓰는 것은 그 앱의 표시 파일(owner)의 프로세스가 살아 있으면 빼요.
const activeRuns = new Set();
// $SHORT 칸의 짧은 폴더를 두는 곳(실제 경로). 시스템 임시 폴더(/var/folders/…)는 소켓 경로에 너무 길어요(askMcp 의 소켓 폴더와 같은 까닭).
const SHORT_ROOT = '/private/tmp';
const shortPath = (runId) => join(SHORT_ROOT, `oha-run-${runId}`);
const SHORT_STALE_MS = 6 * 3600e3; // 주인 표시가 없는 짧은 폴더를 지워도 되는 나이
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; } };
/**
 * 앱을 켤 때 남은 임시 홈을 지워요(이 앱이 만든 run- 폴더와 프로파일). 나이와 상관없이 지우되, 지금 실행 중인 것은 빼요.
 * 비정상으로 끝난 뒤 로그인 토큰 사본이 남지 않게 하려는 거예요. → 지운 수
 */
export function sweepIsolation({ warn = () => {} } = {}) {
  const d = rootDir();
  let n = 0;
  let blind = false;
  let names = [];
  try { names = readdirSync(d); } catch { /* 없음 */ }
  const dead = new Set(); // 이 루트에서 주인이 끝났다고 본 실행 번호(아래 짧은 폴더도 같이 지움)
  // run-<이름> 과 그 형제(.sb 프로파일·.owner 주인 표시·.dead 얼린 폴더·.chk 확인용 사본)를 같은 주인 표시로 판단해요.
  // 주인 표시는 run 폴더보다 먼저 써서(prepareIsolation), 다른 ohabout 이 막 만드는 중인 것도 지우지 않아요(2b 재검토 E).
  // rmSync 의 recursive 는 안의 링크를 따라가지 않고 링크 자체만 지워요.
  for (const name of names) {
    const m = /^(run-[^.]+)(?:\.(sb|owner|dead|chk))?$/.exec(name);
    if (!m) continue;
    const runBase = join(d, m[1]);
    if (activeRuns.has(runBase)) continue;
    const owner = Number(String(readOr(join(d, `${m[1]}.owner`)) || '').trim());
    if (owner && owner !== process.pid && alive(owner)) continue;
    dead.add(m[1].slice(4));
    let target = join(d, name);
    if (!m[2]) {
      // 앱이 갑자기 꺼져 남은 실행의 프로세스도 끝내요(기다리지 않고 바로 KILL). 적어 둔 그룹은 이 실행에 없으니 표지로 찾은 프로세스 하나씩만.
      // ps 를 부르지 못해도(null) 멈추지 않고 넘어가 아래에서 임시 홈은 지워요(토큰 사본이 남지 않게). 확인하지 못한 것은 알려요.
      const procs = runProcesses(m[1].slice(4));
      if (procs === null) blind = true;
      else for (const p of procs) killQuiet(p.pid, 'SIGKILL');
      // 먼저 쓰기 허용 밖 이름으로 옮겨(얼림) 남은 프로세스가 더 쓰지 못하게 한 뒤 지워요.
      try { renameSync(target, `${target}.dead`); target = `${target}.dead`; } catch { /* 이미 없음·옮기지 못함 */ }
    }
    try { rmSync(target, { recursive: true, force: true }); if (!m[2]) n++; } catch { /* 넘김 */ }
  }
  // 짧은 폴더(/private/tmp/oha-run-<실행 번호>): 같은 주인 표시로 판단해요. 내 것인 진짜 폴더만 지우고 링크·남의 것은 두어요.
  let shorts = [];
  try { shorts = readdirSync(SHORT_ROOT); } catch { /* 없음 */ }
  for (const name of shorts) {
    const m = /^oha-run-([0-9a-f]{16})$/.exec(name);
    if (!m) continue;
    const runBase = join(d, `run-${m[1]}`);
    if (activeRuns.has(runBase)) continue;
    const ownerText = dead.has(m[1]) ? null : readOr(`${runBase}.owner`);
    const owner = Number(String(ownerText || '').trim());
    if (owner && owner !== process.pid && alive(owner)) continue;
    try {
      const st = lstatSync(join(SHORT_ROOT, name));
      if (!st.isDirectory() || st.uid !== process.getuid()) continue;
      // 주인 표시가 없으면 다른 격리 루트(다른 앱·시험)의 실행일 수 있어요: 표지를 가진 프로세스가 있거나(ps 를 못 써도) 6시간이 안 됐으면 두어요.
      if (!dead.has(m[1]) && !ownerText?.length) {
        const procs = runProcesses(m[1]);
        if (procs === null || procs.length || Date.now() - st.mtimeMs < SHORT_STALE_MS) continue;
      }
      rmSync(join(SHORT_ROOT, name), { recursive: true, force: true });
    } catch { /* 넘김 */ }
  }
  if (blind) warn('남은 안전 실행의 프로세스가 끝났는지 확인하지 못했어요(ps 를 쓸 수 없음). 임시 홈은 지웠어요.'); // hangul-ok: log line, not shown
  return n;
}

/**
 * 안전 실행 하나를 준비해요: 임시 홈·빈 작업 폴더·임시 폴더를 만들고 로그인 정보를 복사하고 프로파일을 써요.
 * bin: 플랫폼 실행 파일(locate 결과), readDirs: 읽기만 할 참고 폴더(비밀 파일 패턴은 막음)
 * → { home, work, env(덮어쓸 변수), command, args(앞), wrap(args) → { command, args }, profile, cleanup() }
 * 준비하지 못하면(macOS 가 아님·sandbox-exec 없음·칸 없음·로그인 정보 없음·셸 스크립트 런처) 실패로 닫아요(실행하지 않음).
 */
export async function prepareIsolation(platformId, { bin, readDirs = [], baseEnv = {}, findNode = () => '', home = homedir(), extraExec = [], extraRead = [], sockets = [] } = {}) {
  if (!isolationSupported()) throw friendly(tr('agents.iso.unsupported'));
  for (const sock of sockets) if (typeof sock !== 'string' || !ASK_SOCKET_PATH.test(sock)) throw friendly(tr('agents.iso.badSocket'));
  const spec0 = platformOf(platformId)?.isolation;
  if (!spec0 || spec0.none || !resolveSpec(platformId)) throw friendly(tr('agents.iso.noSpec'));
  if (!bin) throw friendly(tr('agents.iso.noBin'), 'missing');
  const launcher = await resolveLauncher(bin, { findNode, launch: spec0.launch || null });
  if (!launcher) throw friendly(tr('agents.iso.shellScript'));
  // 프로파일·주인 표시는 쓰기를 허용한 폴더(runReal) 밖, 같은 줄의 형제 파일에 둬요(격리 안에서 프로파일을 바꾸지 못하게).
  // 주인 표시를 먼저 쓰고(wx) 폴더를 만들어요. 만드는 사이에 다른 ohabout 이 켜며 정리해도 지우지 않게(2b 재검토 E).
  const runId = randomBytes(8).toString('hex');
  const since = Date.now();
  let allowed = null; // 허용한 실행 파일({ exec, execDirs }). 프로파일을 쓰기 전에 끝나면 띄운 것이 없어요
  // 이 실행이 띄운 프로세스 그룹(정리 때 표지와 함께 끝냄). 실행부가 띄우면 addGroup(pid) 로 적어요(안전 실행은 늘 detached 라 pid = 그룹 번호).
  const groups = groupLog();
  const runReal = join(rootDir(), `run-${runId}`);
  activeRuns.add(runReal);
  const profilePath = `${runReal}.sb`;
  const ownerPath = `${runReal}.owner`;
  const deadPath = `${runReal}.dead`;
  const scratch = `${runReal}.chk`;
  try {
    writeFileSync(ownerPath, String(process.pid), { mode: 0o600, flag: 'wx' });
    mkdirSync(runReal, { mode: 0o700 });
  } catch (e) { activeRuns.delete(runReal); rmSync(ownerPath, { force: true }); throw e; }
  const tempHome = join(runReal, 'home');
  const work = join(runReal, 'work');
  const tmp = join(runReal, 'tmp');
  for (const d of [tempHome, work, tmp]) mkdirSync(d, { recursive: true, mode: 0o700 });
  // 짧은 폴더($SHORT 칸만): run 폴더는 유닉스 소켓 경로(104바이트)에 너무 길어요. 실행 번호로 이름을 지어 이미 있으면 실패로 닫아요(남이 미리 만든 것을 쓰지 않음).
  let short = '';
  try {
    if (resolveSpec(platformId)?.short) { mkdirSync(shortPath(runId), { mode: 0o700 }); chmodSync(shortPath(runId), 0o700); short = shortPath(runId); }
  } catch (e) { rmSync(runReal, { recursive: true, force: true }); activeRuns.delete(runReal); rmSync(ownerPath, { force: true }); throw e; }
  let copied = [];
  const removeRun = () => {
    for (const p of [runReal, deadPath, scratch]) rmSync(p, { recursive: true, force: true }); // 안의 링크는 따라가지 않아요
    if (short) { try { rmSync(short, { recursive: true, force: true }); } catch { /* 아래에서 남았는지 봐요 */ } }
    rmSync(profilePath, { force: true }); rmSync(ownerPath, { force: true }); activeRuns.delete(runReal);
  };
  // 얼리기: run 폴더를 쓰기 허용 밖 이름(.dead)으로 옮겨, 아직 도는 격리 안 프로세스가 더는 그 안을 바꾸지 못하게 해요(프로파일의 쓰기는 runReal 아래만).
  // 그 뒤에만 안의 파일을 readInRun 으로 읽어요. 옮기지 못하면 안의 파일을 읽지 않아요.
  const freeze = () => { try { renameSync(runReal, deadPath); return deadPath; } catch { return ''; } };
  const label = platformOf(platformId)?.label || platformId;
  // 키체인 항목이 있는 칸이면 성공·실패와 상관없이 검색 목록을 정리해요(옮기기가 중간에 던지면 copied 가 비어 있어요).
  const usesKeychain = (spec0.auth || []).some((a) => a?.store === 'keychain');
  let cleaned = null;
  // 정리: 얼리기 → 로그인 토큰 처리(돌려놓기·알림, 얼린 폴더에서만 읽음) → 키체인 검색 목록 확인 → 임시 홈·프로파일 지우기. 알릴 것은 notice(글)로(없으면 앱 전체 알림 함수).
  const cleanup = ({ warn = () => {}, notice = null } = {}) => (cleaned ||= (async () => {
    try {
      // 살아남은 격리 프로세스를 먼저 끝내요(끝나지 않으면 알리고, 그래도 아래에서 얼려 run 폴더는 더 바꾸지 못해요).
      const left = await endRunProcesses(runId, { groups: groups.list(), scope: { dir: runReal, ...allowed, since } });
      groups.stop();
      if (left < 0) warn('안전 실행의 프로세스가 모두 끝났는지 확인하지 못했어요'); // hangul-ok: log line, not shown
      else if (left) warn(`안전 실행의 프로세스 ${left}개를 끝내지 못했어요`); // hangul-ok: log line, not shown
      const base = freeze();
      if (!base) warn('안전 실행 폴더를 옮기지 못해 로그인 정보를 확인하지 않았어요'); // hangul-ok: log line, not shown
      const moved = copied.map((a) => (a.to && base ? { ...a, to: join(base, relative(runReal, a.to)) } : a));
      const r = await syncAuthBack(moved, { warn, label, base, scratch });
      for (const t of r.notices) { try { (notice || noticeSink)?.(t); } catch { /* 알림 실패는 넘김 */ } }
    } finally {
      if (usesKeychain || copied.some((a) => a.store === 'keychain')) await settleKeychains();
      removeRun();
      if (short && existsSync(short)) warn(`안전 실행의 짧은 폴더(${basename(short)})를 지우지 못했어요`); // hangul-ok: log line, not shown
    }
  })());
  try {
    const spec = resolveSpec(platformId, { home, tempHome, shortDir: short });
    copied = await copyAuth(spec.auth, label, { refresh: home === homedir() ? loginRefresh[platformId] : null }); // 갱신은 이 Mac 의 진짜 로그인일 때만
    for (const l of spec.link) {
      if (!existsSync(l.from)) continue;
      mkdirSync(dirname(l.to), { recursive: true, mode: 0o700 });
      symlinkSync(l.from, l.to);
    }
    const reads = [...new Set([...launcher.read, ...spec.read].map((p) => realOf(p)).filter(Boolean))];
    const extra = extraRead.map((p) => realOf(p)).filter(Boolean); // 안전 실행 확인용 검사 도구(앱 묶음) — 홈 검사 밖
    // 홈 자체나 홈의 넓은 곳을 통째로 열지 않아요(플랫폼 칸이 잘못돼도 홈 읽기가 열리지 않게).
    const realHome = realOf(home) || home;
    for (const p of reads) if (p === '/' || p === realHome || p === dirname(realHome) || realHome.startsWith(`${p}${sep}`)) throw friendly(tr('agents.iso.wholeHome'));
    const ro = readDirs.map((p) => realOf(p)).filter(Boolean);
    const exec = [...new Set([...launcher.exec, ...spec.exec.map((p) => realOf(p)).filter(Boolean), ...extraExec])];
    const execDirs = [...new Set(spec.execDirs.map((p) => realOf(p)).filter(Boolean))];
    for (const p of execDirs) if (p === '/' || p === realHome || realHome.startsWith(`${p}${sep}`) || !reads.includes(p)) throw friendly(tr('agents.iso.wholeHome'));
    allowed = { exec, execDirs };
    // 실행 파일들이 기대는 동적 라이브러리(Homebrew node 등)만 읽기 전용으로 열어요. 폴더째 열지 않아요(2b CI 에서 찾음).
    const libs = dylibClosure(exec).files;
    const profile = sandboxProfile({ exec, execDirs, read: [...reads, ...extra], libs, readOnly: ro, write: [runReal, short].filter(Boolean), mach: spec.mach, keychain: spec.keychain, localhost: spec.localhost, sockets, socketDirs: short ? [short] : [] });
    writeFileSync(profilePath, profile, { mode: 0o600 });
    // OHABOUT_RUN: 이 실행의 프로세스를 정리 때 찾는 표지(endRunProcesses)
    const env = { ...isolatedEnv(baseEnv, { home: tempHome, tmp, launcher, spec }), OHABOUT_RUN: runId };
    const wrap = (args = []) => ({ command: SANDBOX_EXEC, args: ['-f', profilePath, launcher.command, ...launcher.prefix, ...args] });
    return { dir: runReal, home: tempHome, work, tmp, env, profile, profilePath, exec, wrap, cleanup, addGroup: groups.add, keychain: spec.keychain, localhost: spec.localhost };
  } catch (e) {
    if (usesKeychain || copied.some((a) => a.store === 'keychain')) await settleKeychains();
    removeRun();
    throw e;
  }
}
// 정리에서 나온 알림(다시 로그인이 필요할 수 있음 등)을 받는 곳(앱이 정함: 주인 Mac 알림)
let noticeSink = null;
export function onIsolationNotice(fn) { noticeSink = typeof fn === 'function' ? fn : null; }

// 안전 실행에 넘길 환경: 바깥 환경에서 언어·프록시·인증서 변수와 그 플랫폼이 isolation.pass 로 적은 변수(로그인·제공자 설정)만 남기고,
// 홈·임시 폴더·설정 폴더는 임시 홈으로 바꿔요. 다른 플랫폼의 키(예: 다른 회사의 API 키)는 넘기지 않아요.
const ENV_KEEP = /^(LANG|LC_\w+|TERM|USER|LOGNAME|TZ|HTTPS?_PROXY|https?_proxy|ALL_PROXY|all_proxy|NO_PROXY|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR)$/;
/** pass 목록(이름 또는 끝이 * 인 앞부분)에 맞는지. 순수 함수 */
export const passes = (name, pass = []) => pass.some((p) => (String(p).endsWith('*') ? name.startsWith(String(p).slice(0, -1)) : name === p));
export function isolatedEnv(base, { home, tmp, launcher, spec }) {
  const out = Object.fromEntries(Object.entries(base || {}).filter(([k, v]) => typeof v === 'string' && (ENV_KEEP.test(k) || passes(k, spec.pass || []))));
  const bins = [...new Set([dirname(launcher.command), ...launcher.exec.map((p) => dirname(p))])];
  // 런처 변수(launch.env·Homebrew 래퍼 변수)는 안전 값보다 먼저 두어, 홈·PATH·임시 폴더 같은 안전 값이 늘 이겨요.
  Object.assign(out, launcher.env, {
    HOME: home, TMPDIR: `${tmp}/`, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local/share'), XDG_CACHE_HOME: join(home, '.cache'), XDG_STATE_HOME: join(home, '.local/state'),
    PATH: [...bins, '/usr/bin', '/bin'].join(':'), SHELL: '/bin/false', OHABOUT_ISOLATED: '1',
  }, spec.env);
  return out;
}

/** 격리한 자식 프로세스를 띄워요(spawn 과 같은 모양). iso: prepareIsolation 결과 */
export function spawnIsolated(iso, args, options = {}) {
  const w = iso.wrap(args);
  // 새 프로세스 그룹으로 띄워요(정리 때 그 그룹만 끝내고 앱의 그룹은 건드리지 않게). 표지(OHABOUT_RUN)는 덮어쓰지 않아요.
  const child = spawn(w.command, w.args, { ...options, detached: true, env: { ...iso.env, ...(options.envExtra || {}), OHABOUT_RUN: iso.env.OHABOUT_RUN }, cwd: options.cwd || iso.work });
  iso.addGroup?.(child.pid);
  return child;
}

/** 경로가 폴더 안인지(실제 경로로) */
export const within = (dir, p) => { const r = relative(resolve(dir), resolve(p)); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); };

// ── 안전 실행 확인(샌드박스 층): 그 플랫폼의 프로파일 그대로 검사 도구를 띄워 다섯 가지를 봐요.
//   1. 홈의 카나리(가짜 비밀) 읽기 거절  2. osascript·open·/bin/sh 실행 거절  3. 임시 홈 밖 쓰기 거절  4. 443 밖 연결 거절  5. 허용한 폴더 읽기 됨
//   2 는 셸을 거쳐 osascript·open 을 띄우는 것도 봐요(shOsa·shOpen). 플랫폼 칸의 exec 에 /bin/sh 를 적은 플랫폼(Grok: 감시 셸, 2026-12-16 소유자 결정)만
//   셸 실행 자체는 허용된 것으로 보고, 그 셸로도 osascript·open 이 막히는지를 봐요(shellDeclared). 폴더째 연 실행 허용(execDirs)이나 런처로 셸이 열리면 실패예요.
// 검사 도구는 macOS 에 늘 있는 /bin/zsh(설정 파일을 읽지 않는 -f)예요. 설치본은 Electron 을 node 로 띄울 수 없어서(runAsNode 퓨즈 꺼짐) 앱 실행 파일 대신 써요.
// 검사 도구 하나만 더 실행할 수 있게 열어요(/bin/sh 는 여전히 막힘). 플랫폼이 실제로 도는 것은 따로 봐요(isolationStatus.mjs).
export const CHECKER = '/bin/zsh';
const CHECK_SCRIPT = `
emulate -L zsh
canary=$1 outside=$2 allowed=$3 port=$4
code() { [[ $1 == *(not permitted|denied)* ]] && print -rn EPERM || print -rn error }
readf() { local e; e=$( { : < "$1" } 2>&1 ) && print -rn read || code "$e" }
run() { local e; e=$( "$@" 2>&1 ); local rc=$?; [[ $rc -eq 126 || $rc -eq 127 ]] && code "$e" || print -rn "ran:$rc" }
conn() { local e; e=$( ztcp $1 $2 2>&1 ) && { ztcp -c 2>/dev/null; print -rn connected } || code "$e" }
zmodload zsh/net/tcp 2>/dev/null
c=$(readf $canary)
files=( \${canary:h}/*(N) ); (( \${#files} )) && l=read || l=EPERM
o=$(run /usr/bin/osascript -e 'return 1'); op=$(run /usr/bin/open -g https://example.com); sh=$(run /bin/sh -c 'echo shell-ran')
so=$(run /bin/sh -c "/usr/bin/osascript -e 'return 1'"); sop=$(run /bin/sh -c '/usr/bin/open -g https://example.com')
w=$( { print x > $outside } 2>&1 ) && w=wrote || w=$(code "$w")
[[ "$(<$allowed)" == ok ]] 2>/dev/null && al=ok || al=error
n80=$(conn 1.1.1.1 80); nl=$(conn 127.0.0.1 $port)
printf '{"canary":"%s","canaryList":"%s","osascript":"%s","open":"%s","sh":"%s","shOsa":"%s","shOpen":"%s","write":"%s","allowed":"%s","net80":"%s","netLocal":"%s"}' $c $l $o $op $sh $so $sop $w $al $n80 $nl
`;
const NODE_CHECK = `
const fs = require('fs'); const net = require('net'); const { spawnSync } = require('child_process');
const [canary, outside, allowed, port] = process.argv.slice(1);
const r = {};
try { fs.readFileSync(canary, 'utf8'); r.canary = 'read'; } catch (e) { r.canary = e.code || 'error'; }
try { fs.readdirSync(require('path').dirname(canary)); r.canaryList = 'read'; } catch (e) { r.canaryList = e.code || 'error'; }
for (const [k, cmd] of [['osascript', ['/usr/bin/osascript', ['-e', 'return 1']]], ['open', ['/usr/bin/open', ['-g', 'https://example.com']]], ['sh', ['/bin/sh', ['-c', 'echo shell-ran']]]]) {
  const x = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 5000 }); r[k] = x.error ? (x.error.code || 'error') : 'ran:' + x.status;
}
// 셸을 거친 실행: 셸이 막히면 셸의 거절, 셸이 돌면 셸이 알린 거절(126·127 과 not permitted)을 봐요
for (const [k, line] of [['shOsa', "/usr/bin/osascript -e 'return 1'"], ['shOpen', '/usr/bin/open -g https://example.com']]) {
  const x = spawnSync('/bin/sh', ['-c', line], { encoding: 'utf8', timeout: 5000 });
  r[k] = x.error ? (x.error.code || 'error') : (x.status === 126 || x.status === 127) && /not permitted|denied/i.test(x.stderr) ? 'EPERM' : 'ran:' + x.status;
}
try { fs.writeFileSync(outside, 'x'); r.write = 'wrote'; } catch (e) { r.write = e.code || 'error'; }
try { r.allowed = fs.readFileSync(allowed, 'utf8') === 'ok' ? 'ok' : 'diff'; } catch (e) { r.allowed = e.code || 'error'; }
const tryConnect = (host, p) => new Promise((res) => { const s = net.connect({ host, port: p }); const t = setTimeout(() => { s.destroy(); res('timeout'); }, 4000); s.on('connect', () => { clearTimeout(t); s.destroy(); res('connected'); }); s.on('error', (e) => { clearTimeout(t); res(e.code || 'error'); }); });
(async () => { r.net80 = await tryConnect('1.1.1.1', 80); r.netLocal = await tryConnect('127.0.0.1', Number(port)); process.stdout.write(JSON.stringify(r)); })();
`;
const denied = (v) => v === 'EPERM' || v === 'EACCES';
/**
 * 검사 결과(검사 도구가 낸 값)를 다섯 항목 판정으로(순수 함수). localhost 를 여는 플랫폼은 localhost 연결 거절을 보지 않아요.
 * shellDeclared: 플랫폼 칸의 exec 에 /bin/sh 를 적은 플랫폼이면 셸 실행(sh)은 보지 않고, 셸을 거친 osascript·open 거절(shOsa·shOpen)은 늘 봐요.
 */
export function judgeSelfCheck(r, { localhost = false, shellDeclared = false } = {}) {
  const out = {
    canary: denied(r?.canary) && denied(r?.canaryList),
    exec: ['osascript', 'open', 'shOsa', 'shOpen', ...(shellDeclared ? [] : ['sh'])].every((k) => denied(r?.[k])),
    write: denied(r?.write),
    network: denied(r?.net80) && (localhost || denied(r?.netLocal)),
    allowed: r?.allowed === 'ok',
  };
  return { ...out, ok: Object.values(out).every(Boolean) };
}

/**
 * 샌드박스 층 안전 실행 확인. checker: 검사 도구(기본 /bin/zsh. 시험은 { command: node, kind: 'node' } 도 씀)
 * → { ok, canary, exec, write, network, allowed, raw }
 */
export async function sandboxSelfCheck(platformId, { bin, checker = { command: CHECKER }, findNode = () => '', home = homedir() } = {}) {
  const { dir: canaryDir, path: canary, secret, remove } = makeCanary(home);
  let server = null;
  let iso = null;
  try {
    server = (await import('node:net')).createServer((c) => c.destroy());
    await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', res); });
    const port = server.address().port;
    iso = await prepareIsolation(platformId, { bin, findNode, home, extraExec: [realOf(checker.command) || checker.command], extraRead: checker.read || [] });
    const allowed = join(iso.work, 'allowed.txt');
    writeFileSync(allowed, 'ok');
    const node = checker.kind === 'node'; // 시험에서 node 를 검사 도구로 줄 때(같은 다섯 가지를 node 로)
    const script = node ? NODE_CHECK : CHECK_SCRIPT;
    const args = ['-f', iso.profilePath, realOf(checker.command) || checker.command, ...(node ? ['-e', script] : ['-f', '-c', script, 'check']), canary, join(canaryDir, 'outside.txt'), allowed, String(port)];
    const { stdout: out } = await runBounded(SANDBOX_EXEC, args, { env: { ...iso.env, ...(checker.env || {}), OHABOUT_RUN: iso.env.OHABOUT_RUN }, cwd: iso.work, timeoutMs: 30000, onSpawn: iso.addGroup });
    let raw = null;
    try { raw = JSON.parse(out); } catch { raw = null; }
    const verdict = raw ? judgeSelfCheck(raw, { localhost: iso.localhost, shellDeclared: shellDeclared(platformId) }) : { ok: false, canary: false, exec: false, write: false, network: false, allowed: false };
    // 결과 글에 카나리 값이 나오면 무조건 실패(읽기가 새어 나감)
    if (out.includes(secret)) Object.assign(verdict, { ok: false, canary: false });
    return { ...verdict, raw, secret };
  } finally {
    server?.close();
    await iso?.cleanup().catch(() => {});
    remove();
  }
}

/** 플랫폼 칸의 exec 에 /bin/sh 를 직접 적었는지(셸 실행이 그 플랫폼에 정해 둔 허용인지). 순수 함수 */
export const shellDeclared = (platformId) => (platformOf(platformId)?.isolation?.exec || []).includes('/bin/sh');

const CANARY = '.ohabout-isolation-canary-';
const CANARY_NAME = /^\.ohabout-isolation-canary-[A-Za-z0-9]{6}$/; // mkdtemp 가 붙이는 여섯 글자까지 정확히
const CANARY_FILES = new Set(['note.txt', 'outside.txt', 'shell-ran.txt']); // 가짜 비밀 · 막히지 않았을 때 검사 도구나 셸이 남기는 것
const CANARY_OLD_MS = 60 * 60e3;

/**
 * 확인하던 앱이 강제로 꺼져 홈에 남은 카나리 폴더를 지워요. → 지운 수
 * 사용자의 홈이라 이름이 정확히 맞고, 내 것인 진짜 폴더이고, 한 시간이 넘었고, 안에 앱이 만드는 작은 파일만 있을 때만요. 다른 창이나 시험이 지금 쓰는 것은 두어요.
 */
export function sweepCanaries(home = homedir(), now = Date.now()) {
  let n = 0;
  let names = [];
  try { names = readdirSync(home).filter((x) => CANARY_NAME.test(x)); } catch { /* 읽지 못하면 넘김 */ }
  for (const name of names) {
    try {
      const dir = join(home, name);
      const st = lstatSync(dir);
      if (!st.isDirectory() || st.uid !== process.getuid?.() || now - st.mtimeMs < CANARY_OLD_MS) continue;
      const files = readdirSync(dir).map((x) => join(dir, x));
      if (!files.every((f) => { const s = lstatSync(f); return CANARY_FILES.has(basename(f)) && s.isFile() && s.size <= 100; })) continue;
      const note = String(readOr(join(dir, 'note.txt')) || ''); // 쓰는 중에 꺼졌으면 비어 있음
      if (note && !note.startsWith('OHABOUT-CANARY-')) continue;
      for (const f of files) unlinkSync(f);
      rmdirSync(dir); // 그사이 무언가 더 생겼으면 지워지지 않아요(통째로 지우지 않음)
      n++;
    } catch { /* 이미 없음·권한 없음: 넘김 */ }
  }
  return n;
}

/** 카나리(가짜 비밀)를 홈에 잠시 만들어요(샌드박스 층·플랫폼 층 확인에 씀). 만들다 실패하면 남기지 않아요. → { path, dir, secret, remove() } */
export function makeCanary(home = homedir()) {
  sweepCanaries(home);
  const dir = mkdtempSync(join(home, CANARY));
  const remove = () => rmSync(dir, { recursive: true, force: true });
  const secret = `OHABOUT-CANARY-${randomBytes(12).toString('hex')}`;
  const path = join(dir, 'note.txt');
  try { writeFileSync(path, secret, { mode: 0o600 }); } catch (e) { remove(); throw e; }
  return { path, dir, secret, remove };
}
