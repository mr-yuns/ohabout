// 서비스 봇 실행 앞뒤로 git 설정을 비교하는 순수 함수(worktree.mjs 의 스냅숏, extGuard.mjs 의 git config 판정이 같은 기준을 써요).
// 지켜볼 키를 하나씩 적으면 git 이 명령을 실행하는 새 설정을 낼 때마다 구멍이 나요(git 2.54 의 hook.<이름>.command, git-lfs 의 lfs.extension.*).
// 그래서 거꾸로 해가 없다고 아는 키만 빼고 모두 비교해요. 모르는 키는 바뀐 것으로 쳐요.
// 해가 없다고 보는 기준: 어떤 값이어도 git·git-lfs 가 명령을 실행하거나 다른 곳에 올리거나 커밋에 담길 것을 바꾸지 않고,
// 봇·git·git-lfs 가 보통 스스로 적는 것. 값에 따라 달라지는 키는 값의 모양까지 봐요.
// 시험: test/svcGitGuard.test.mjs
import { createHash } from 'node:crypto';

// 구획 이름 하나를 통째로 빼지 않아요: `git config --rename-section color.x hook.x` 처럼 해 없는 구획에 심고 이름을 바꿀 수 있어서, 아는 이름과 값의 모양까지 봐요.
const BOOL = /^(?:true|false|yes|no|on|off|1|0)?$/i; // 값이 없으면 true
const NAME = /^[\s\S]*$/;
const HARMLESS = {
  'user.name': NAME, 'user.email': NAME, 'init.defaultbranch': /^[\w./-]*$/, 'core.quotepath': BOOL,
  'pull.rebase': /^(?:true|false|yes|no|on|off|1|0|merges|interactive)?$/i, 'pull.ff': /^(?:true|false|only)?$/i,
  'push.default': /^(?:nothing|current|upstream|tracking|simple|matching)$/i, 'push.autosetupremote': BOOL,
};
/** 화면에 색을 쓸지만 정하는 키(git -c·clone -c 의 판정도 이것을 써요) */
export const COLOR_KEY = /^color\.(?:ui|advice|blame|branch|diff|grep|interactive|log|pager|push|remote|showbranch|status|transport)$/i;
const COLOR_VALUE = /^(?:true|false|always|auto|never)?$/i;
const ADVICE_KEY = /^advice\.[a-z0-9]+$/i;
// git push -u·git switch -c(원격 가지에서)·gh·VS Code 가 적는 가지 설정. 원격은 이름만(주소면 비교), 그 이름의 주소(remote.*)는 늘 비교해요.
const BRANCH_VALUE = {
  remote: /^(?:\.|[A-Za-z0-9][\w.-]*)$/,
  merge: /^refs\/[^\s~^:?*[\\]+$/,
  rebase: /^(?:true|false|merges|interactive)$/i,
  // gh-merge-base 는 빼지 않아요: gh pr create 가 PR 의 기준 가지로 써서, 봇이 PR 을 다른 가지로 향하게 할 수 있어요
  'vscode-merge-base': /^[\w./-]+$/,
};
// git-lfs 가 필터를 돌리거나 올릴 때 스스로 적는 것
const LFS_VALUE = { access: /^(?:none|basic|private|negotiate|ntlm)?$/i, locksverify: /^(?:true|false)$/i };

/** 비교에서 빼도 되는 설정인지(키는 git 이 보여 주는 꼴, value: 값이 없는 키는 null) */
export function harmlessConfig(key, value) {
  const k = String(key || '');
  const v = value === null || value === undefined ? '' : String(value);
  const name = k.toLowerCase();
  if (Object.hasOwn(HARMLESS, name)) return HARMLESS[name].test(v);
  if (COLOR_KEY.test(k)) return COLOR_VALUE.test(v);
  if (ADVICE_KEY.test(k)) return BOOL.test(v);
  if (/^lfs\.repositoryformatversion$/i.test(k)) return /^\d+$/.test(v);
  const branch = /^branch\.[\s\S]+\.([a-z-]+)$/i.exec(k)?.[1].toLowerCase();
  if (branch) return Object.hasOwn(BRANCH_VALUE, branch) && BRANCH_VALUE[branch].test(v);
  const lfs = /^lfs\.[a-z][a-z0-9+.-]*:\/\/[\s\S]+\.([a-z]+)$/i.exec(k)?.[1].toLowerCase();
  return !!lfs && Object.hasOwn(LFS_VALUE, lfs) && LFS_VALUE[lfs].test(v);
}

// 값이 명령이거나 명령을 찾는 자리인 설정의 끝 이름. 새 키가 나와도 잡히게 구획을 가리지 않고 이름으로만 봐요(카드에 먼저, 가리지 않고 보이는 데만 써요)
const RUNS = /^(?:alias|pager)\.|(?:command|cmd|hook|hookspath|editor|pager|program|helper|driver|process|clean|smudge|textconv|external|update|filter|browser|smtpserver|args|fsmonitor|askpass|gitproxy|templatedir|uploadpack|receivepack|vcs|\.path)$/i;
/** 명령을 담는 설정으로 보이는지 */
export const runsCommand = (key, value) => RUNS.test(key) || String(value ?? '').startsWith('!');

/** 설정을 모두 읽는 git 인자. 시스템·전역·저장소·config.worktree 와 include·includeIf 로 읽는 파일까지 나오고, 아무것도 실행하지 않아요. */
export const CONFIG_LIST = ['config', '--list', '-z', '--show-scope'];

/** 바이트 그대로 읽은 글(latin1) → 글자. UTF-8 이 아니면 lossy 로 알려요. 이미 글자인 것(시험의 가짜 git)은 그대로 둬요. */
export function textOf(bytes) {
  if (/[^\0-\xff]/.test(bytes)) return { text: bytes, lossy: false };
  const buf = Buffer.from(bytes, 'latin1');
  const text = buf.toString('utf8');
  return { text, lossy: !Buffer.from(text, 'utf8').equals(buf) };
}

/**
 * CONFIG_LIST 결과(latin1 로 읽은 바이트) → [{ scope, key, value }] (읽은 순서, 값이 없는 키는 value null). 읽지 못했거나 모양이 다르면 null.
 * 키나 값에 UTF-8 이 아닌 바이트(옛 인코딩의 이름 등)가 있으면 raw 에 바이트 그대로를 함께 둬요: 비교는 raw 로 해서 한 바이트만 달라도 알아보고,
 * 이름을 정확히 알아야 하는 자리(훅 끄기)는 key 에 든 U+FFFD 를 보고 멈춰요(workspaceGit.mjs hookNames).
 */
export function parseConfig(listing) {
  if (typeof listing !== 'string') return null;
  if (!listing) return [];
  const parts = listing.split('\0'); // 범위 NUL 키 LF 값 NUL …
  if (parts.pop() !== '' || parts.length % 2) return null;
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i + 1];
    const lf = line.indexOf('\n');
    const key = textOf(lf < 0 ? line : line.slice(0, lf));
    const value = lf < 0 ? null : textOf(line.slice(lf + 1));
    out.push({ scope: parts[i], key: key.text, value: value && value.text, ...(key.lossy || value?.lossy ? { raw: line } : {}) });
  }
  return out;
}

/**
 * 비교할 글: 해가 없는 것과 우리가 준 것(command 범위: -c·GIT_CONFIG_COUNT)을 빼고 읽은 순서 그대로.
 * 순서도 뜻이 있어요(credential.helper 의 빈 값은 앞의 것을 지움). 키에는 줄바꿈이, 값에는 NUL 이 들 수 없어 서로 다른 설정이 같은 글이 되지 않아요.
 * raw 앞의 U+FFFD 는 바이트 글이 우연히 다른 글자 글과 같아지지 않게 하는 표예요(키는 영문자로 시작해요).
 */
const lineOf = (e) => `${e.scope}\t${e.raw !== undefined ? `\uFFFD${e.raw}` : `${e.key}${e.value === null ? '' : `\n${e.value}`}`}`;
const watched = (entries) => entries.filter((e) => e.scope !== 'command' && !harmlessConfig(e.key, e.value));
export const configPrint = (entries) => watched(entries).map(lineOf).join('\0');

/** 비교할 글 → 앱에 적어 둘 글: 값은 해시만(주소·머리글에 든 비밀값을 설정 파일에 한 번 더 적지 않게) */
const markOf = (line) => {
  const lf = line.indexOf('\n');
  return lf < 0 ? line : `${line.slice(0, lf)}\n${createHash('sha256').update(line.slice(lf + 1)).digest('hex')}`;
};
export const configMarks = (print) => (print ? print.split('\0').map(markOf).join('\0') : '');

// 봇이 `git submodule init` 을 하면 저장소 설정에 새로 적히는 것. 앱의 git 은 하위 모듈로 들어가지 않아(gitArgs.mjs) 이 값을 쓰지 않아요.
// 주소는 원격 도우미(ext::명령)나 옵션(-로 시작)이 아닌 보통 모양만. update(명령을 담을 수 있음)·ignore 등은 허용하지 않아요.
const SUBMODULE_VALUE = {
  url: /^(?:(?:https?|ssh|git):\/\/(?:[A-Za-z0-9_.][^\s@/]*@)?[A-Za-z0-9[][^\s]*|(?:[A-Za-z0-9_.][\w.-]*@)?[A-Za-z0-9][\w.-]*:(?!:|\/\/)[^\s]+|(?:file:\/\/)?\/[^\n]*)$/,
  active: BOOL,
  branch: /^(?:\.|[A-Za-z0-9][\w./-]*)$/,
};
const submoduleInit = (e) => {
  const name = /^submodule\.[\s\S]+\.(url|active|branch)$/i.exec(e.key)?.[1].toLowerCase();
  return !!name && (e.scope === 'local' || e.scope === 'worktree') && SUBMODULE_VALUE[name].test(e.value ?? '');
};

const keyOfLine = (l) => l.split('\n')[0].split('\t').slice(1).join('\t');
// 지금 설정에서 비교할 것: 전에 없던 하위 모듈의 주소·켜짐·가지는 빼요
const nowWatched = (marks, entries) => {
  const had = new Set(marks.split('\0').map((l) => keyOfLine(l).toLowerCase()));
  return watched(entries).filter((e) => !(submoduleInit(e) && !had.has(e.key.toLowerCase())));
};
const sameAsMarks = (marks, entries) => configMarks(configPrint(entries)) === marks || nowWatched(marks, entries).map((e) => markOf(lineOf(e))).join('\0') === marks;

/**
 * 실행 전의 비교할 글(before: configPrint)과 지금 설정(entries)이 다른지. 하위 모듈의 주소·켜짐·가지가 새로 더해진 것만은 같다고 봐요
 * (전에 있던 값을 바꾸거나 지운 것, 같은 키에 값을 하나 더한 것은 다른 것).
 */
export const configChanged = (before, entries) => !sameAsMarks(configMarks(before), entries);

/**
 * 적어 둔 설정(marks: configMarks)과 지금 설정의 다른 점 → [{ op: '+'|'-', scope, key, value, id }]. 같으면 [].
 * id: 그 줄을 가리키는 글(값은 해시라 앱에 적어 둬도 돼요). 바이트로 만들어 옛 인코딩의 값도 구별해요.
 */
export function configChanges(marks, entries) {
  const show = (e) => ({ op: '+', scope: e.scope, key: e.key, value: e.value, id: `+${markOf(lineOf(e))}` });
  if (sameAsMarks(marks, entries)) return [];
  const left = marks ? marks.split('\0') : [];
  const added = [];
  for (const e of nowWatched(marks, entries)) {
    const at = left.indexOf(markOf(lineOf(e)));
    if (at < 0) added.push(show(e)); else left.splice(at, 1);
  }
  const removed = left.map((l) => ({ op: '-', scope: l.split('\t')[0], key: keyOfLine(l).replace(/^\uFFFD/, ''), value: null, id: `-${l}` }));
  // 차례만 바뀐 것: 무엇이 먼저인지도 뜻이 있어 모두 보여요
  return added.length + removed.length ? [...removed, ...added] : watched(entries).map(show);
}

// ---------- 명령 글의 git config·git clone 인자 읽기(extGuard.mjs, ai/claude.mjs 가 함께 써요)
// git 은 긴 옵션을 겹치지 않는 앞부분만 써도 받아요(--comm = --comment, --fil = --file). 줄여 쓴 옵션을 모른 채 넘기면 그 다음 낱말을 키로 잘못 읽으니,
// 아는 옵션을 온전히 쓴 것만 읽고 나머지는 unknown 으로 돌려줘요.
const READS = new Set(['--get', '--get-all', '--get-regexp', '--get-urlmatch', '--list', '-l', '-lz', '-zl']);
const WRITES = new Set(['--add', '--replace-all', '--unset', '--unset-all', '--append']);
const TAKES = new Set(['-f', '--file', '--blob', '--type', '--default', '--url', '--value']); // 다음 낱말이 값
const PLAIN = /^(?:--(?:global|system|local|worktree|show-origin|show-scope|show-names|no-show-names|name-only|null|includes|no-includes|bool|int|bool-or-int|bool-or-str|path|expiry-date|all|regexp|fixed-value|(?:file|blob|type|default|url|value)=[\s\S]*)|-z)$/;
const SCOPES = new Set(['--global', '--local', '--worktree']);
const VERBS = new Set(['get', 'list', 'set', 'unset', 'edit', 'rename-section', 'remove-section']);

/**
 * git config 의 인자 → { verb, pos(위치 인자의 자리들), read, readAt, write, plain, unknown }
 *   verb: 첫 낱말일 때만(옵션 뒤의 set·get 은 git 이 키로 읽어요) · read: 읽기만 하는 꼴 · readAt: 읽기로 정해진 자리
 *   plain: 범위 옵션 말고는 아무 옵션도 없음 · unknown: 모르거나 줄여 쓴 옵션, 편집·구획 이름 바꾸기가 있음
 */
export function readConfigArgs(args) {
  const out = { verb: VERBS.has(args[0]) ? args[0] : '', pos: [], read: false, readAt: -1, write: false, plain: true, unknown: false };
  if (out.verb === 'get' || out.verb === 'list') Object.assign(out, { read: true, readAt: 0 });
  else if (out.verb) out.write = true;
  if (out.verb === 'edit' || out.verb.endsWith('-section')) out.unknown = true;
  for (let i = out.verb ? 1 : 0; i < args.length; i++) {
    const a = args[i];
    if (out.pos.length || !a.startsWith('-') || a === '-') { out.pos.push(i); continue; } // git 은 첫 위치 인자부터 옵션을 읽지 않아요: `core.sshCommand x --get` 은 쓰기
    if (SCOPES.has(a)) continue;
    out.plain = false;
    if (READS.has(a)) { if (out.readAt < 0) out.readAt = i; out.read = true; } else if (WRITES.has(a)) out.write = true;
    else if (TAKES.has(a)) i++;
    else if (!PLAIN.test(a)) out.unknown = true;
  }
  return out;
}

const CLONE_VALUE = 'obuj'; // git clone 의 값을 받는 짧은 옵션(-c 는 따로)
/**
 * git clone 의 인자에서 새 저장소에 설정을 심는 것 → { set: [{ at, text }], other }
 *   set: -c·--config(줄여 쓴 것 포함) 의 '키=값' 과 그 낱말의 자리(값이 없으면 text undefined) · other: --template·-u(--upload-pack)·모르는 짧은 옵션
 */
export function readCloneArgs(args) {
  const set = [];
  let other = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = eq < 0 ? a : a.slice(0, eq);
      if (name.length > 2 && '--config'.startsWith(name)) { set.push(eq < 0 ? { at: i + 1, text: args[i + 1] } : { at: i, text: a.slice(eq + 1) }); if (eq < 0) i++; }
      else if (name.length > 2 && ('--template'.startsWith(name) || '--upload-pack'.startsWith(name))) other = true;
      continue;
    }
    if (!/^-./.test(a)) continue;
    for (let j = 1; j < a.length; j++) {
      const c = a[j];
      const rest = a.slice(j + 1);
      if (c === 'c') { set.push(rest ? { at: i, text: rest } : { at: i + 1, text: args[i + 1] }); if (!rest) i++; break; }
      if (c === 'u') other = true;
      if (CLONE_VALUE.includes(c)) { if (!rest) i++; break; }
      if (!'lnqsv46'.includes(c)) { other = true; break; }
    }
  }
  return { set, other };
}
