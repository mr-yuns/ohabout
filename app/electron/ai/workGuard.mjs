// 흐름 작업(내가 승인한 할 일을 AI가 진행)에서 참고 폴더 안이어도 묻지 않고 고치지 않는 곳(순수 로직).
// 다음 실행의 권한이나 동작을 바꿀 수 있는 파일입니다: 여기에 쓰면 그다음부터 명령이 승인 없이 돌거나(AI 설정·허용 규칙),
// 사용자가 다음에 git·편집기·CI 를 쓸 때 샌드박스 밖에서 코드가 실행됩니다(git 설정·훅, 편집기 작업, 워크플로).
// Claude(파일 수정 도구의 대상 확인)와 Codex(권한 프로필의 읽기 전용 경로)가 같은 목록을 씁니다.

/** 이름이 이것인 폴더·파일은 폴더 안 어디에 있든 보호합니다. */
export const GUARDED_NAMES = ['.git', '.claude', '.codex', '.mcp.json', 'CLAUDE.md', 'AGENTS.md', '.husky', '.vscode', '.cursor', '.omx', '.omp', 'mcp.json', '.opencode', 'opencode.json', 'opencode.jsonc'];
/** 이 경로(작업 폴더 기준)와 그 아래를 보호합니다. */
export const GUARDED_PATHS = ['.github/workflows'];

// macOS 기본 볼륨은 대소문자와 유니코드 정규화를 가리지 않습니다(.GIT 과 .git 은 같은 폴더). 견줄 때는 모두 같게 맞춥니다.
const fold = (s) => String(s).normalize('NFKC').toLowerCase();
const NAMES = new Set(GUARDED_NAMES.map(fold));
const PATHS = GUARDED_PATHS.map((p) => fold(p).split('/'));

/** 작업 폴더 기준 경로(예: 'src/a.js', '.GIT/hooks/pre-commit')가 보호하는 곳을 가리키는지. */
export function guardedPath(relative) {
  const parts = fold(relative).split(/[\\/]+/).filter((p) => p && p !== '.');
  if (parts.some((p) => NAMES.has(p))) return true;
  return PATHS.some((want) => parts.some((_, i) => want.every((w, k) => parts[i + k] === w)));
}

// 셸 글롭 글자(* ? [ {). 이것이 든 낱말은 셸이 펼친 뒤의 이름이 보호하는 곳일 수 있습니다(.gi?·CLAUDE.m[d]·{.claude,}).
const GLOB = /[*?[{]/;
/** 셸 낱말 한 토막(폴더 이름 하나)을 정규식으로: * ? [..] {a,b} 를 셸처럼 봅니다. */
function globRe(part) {
  let out = '';
  for (let i = 0; i < part.length; i += 1) {
    const c = part[i];
    if (c === '*') out += '.*';
    else if (c === '?') out += '.';
    else if (c === '[') {
      const end = part.indexOf(']', i + 2);
      if (end < 0) { out += '\\['; continue; }
      const body = part.slice(i + 1, end).replace(/^!/, '^').replace(/[\\\]]/g, (x) => `\\${x}`);
      out += `[${body}]`;
      i = end;
    } else if (c === '{') {
      const end = part.indexOf('}', i);
      if (end < 0) { out += '\\{'; continue; }
      out += `(?:${part.slice(i + 1, end).split(',').map((a) => a.replace(/[.*+?^$()|\\/]/g, (x) => `\\${x}`)).join('|')})`;
      i = end;
    } else out += c.replace(/[.+^$()|\\/\]}]/g, (x) => `\\${x}`);
  }
  try { return new RegExp(`^${out}$`, 'u'); } catch { return null; }
}

/**
 * 글롭 글자가 든 경로 낱말(예: '.gi?/hooks/x', 'CLAUDE.m[d]', '{.claude,}/settings.json')이 펼쳐지면 보호하는 곳을 가리킬 수 있는지.
 * 토막마다 보호 이름과 맞춰 보고, 정규식으로 만들 수 없으면 보수적으로 참입니다.
 */
export function guardedPattern(word, { broad = false } = {}) {
  const parts = fold(word).split(/[\\/]+/).filter((p) => p && p !== '.');
  const res = parts.map((p) => (GLOB.test(p) ? globRe(p) : null));
  if (parts.some((p, i) => GLOB.test(p) && !res[i])) return true;
  // 한 갈래라도 보호 이름과 맞으면 참입니다({.claude,} 는 .claude 와 맞음).
  // broad 가 아니면 보호 이름을 겨냥한 글롭만 셉니다: 같은 꼴의 다른 이름(decoy)과도 맞는 넓은 글롭(*, *.md)은 뺍니다.
  const hit = (i, name) => (res[i] ? res[i].test(name) && (broad || !res[i].test(decoy(name))) : parts[i] === name);
  if (parts.some((_, i) => [...NAMES].some((n) => hit(i, n)))) return true;
  return PATHS.some((want) => parts.some((_, i) => want.every((w, k) => i + k < parts.length && hit(i + k, w))));
}

// 보호 이름과 꼴(앞의 점, 확장자, 길이)이 같은 다른 이름: 'claude.md' → 'qqqqqq.md', '.git' → '.qqq'. 넓은 글롭인지 가리는 데 씁니다.
function decoy(name) {
  const m = /^(\.?)(.*?)(\.[^.]+)?$/.exec(name);
  return `${m[1]}${m[2].replace(/[a-z0-9]/g, 'q')}${m[3] || ''}`;
}

/** 낱말에 셸 글롭 글자가 있는지. */
export function hasGlob(word) {
  return GLOB.test(String(word));
}

/**
 * Codex 권한 프로필에서 읽기 전용으로 둘 경로(작업 폴더 기준). 프로필은 적힌 이름 그대로 견주므로,
 * 대소문자가 다른 흔한 꼴(소문자·대문자·첫 글자만 대문자)도 함께 넣습니다.
 */
export function codexGuardPaths() {
  const out = new Set();
  for (const p of [...GUARDED_NAMES, ...GUARDED_PATHS]) {
    out.add(p);
    out.add(p.toLowerCase());
    out.add(p.toUpperCase());
    out.add(p.replace(/[a-z]/i, (c) => c.toUpperCase()));
  }
  return [...out];
}
