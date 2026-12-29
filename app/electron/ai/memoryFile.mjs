// 앱이 적으라고 시킨 기억 파일 하나에 쓰는 것은 어느 승인 방식에서도 묻지 않아요(Claude Code 의 자동 메모리와 같음).
//   서비스 봇: 그 봇 폴더의 MEMORY.md(serviceBots/policy.mjs systemRules 가 적으라고 함)
//   채널 작업: 그 작업 공간의 진입 파일(room-N/CLAUDE.md 등)이나 WORK.md(workspaceMemory.mjs memoryPromptBlock 이 적으라고 함)
// 보호 파일(workGuard.mjs)을 푸는 일이라 좁게 봐요: 파일을 쓰고 고치는 도구가 그 파일만 고칠 때만이에요.
//   셸 명령, 다른 파일도 함께 고치는 것, 지우기·옮기기, 저장소의 CLAUDE.md, 다른 방·다른 봇의 기억은 지금처럼 물어요.
// 바뀐 기억의 보호(되돌리기, 남의 글이 든 차례의 확인 표시)는 그대로예요(serviceBots/home.mjs verify, orchestrator.mjs afterWorkspaceTurn).
//   다른 구성원이 올린 지침·링크가 든 채널 차례와 [묻고 실행]을 고른 차례에는 쓰지 않아요(정함 155, orchestrator.mjs runAi 가 '' 을 넘김).
//   남의 지침이 든 채 이어 온 세션도 새 작업을 시작할 때까지 같아요(정함 177, orchestrator.mjs guideSession). 계획 모드에서도 쓰지 않아요.
// 세 실행부(claude.mjs 훅, codex.mjs 승인 요청, acpOptions.mjs acpAutoAnswer)가 함께 써요. 시험: test/memoryFile.test.mjs
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';

const realDir = (dir) => { try { return lstatSync(dir).isDirectory() ? realpathSync.native(dir) : ''; } catch { return ''; } }; // 폴더 자신이 링크면 ''
// 없는 파일(새로 만듦)이거나, 링크도 아니고 다른 이름으로도 닿지 않는(하드 링크) 보통 파일
const ownFile = (path) => { try { const s = lstatSync(path); return s.isFile() && s.nlink === 1; } catch (e) { return e?.code === 'ENOENT'; } };

/**
 * given: 그 기억 파일의 절대 경로('' 이면 늘 거짓). 실행을 시작할 때 만들어요: 폴더의 실제 자리를 그때 잡아, 하는 중에 폴더가 링크로 바뀌면 다시 물어요.
 *   함수면 고칠 때마다 다시 물어요: 하는 중에 '' 이 되면(남의 지침이 올라옴 등) 그때부터는 아니에요.
 * → (paths, cwd) => 고칠 파일이 모두 그 파일인지. 적힌 글자가 그 경로(또는 링크를 푼 같은 경로)와 똑같을 때만이라 대소문자가 다르거나 '..' 을 거치면 아니에요.
 */
export function memoryFileWrite(given) {
  const now = typeof given === 'function' ? given : () => given;
  const file = now();
  const dir = typeof file === 'string' && isAbsolute(file) ? realDir(dirname(file)) : '';
  if (!dir) return () => false;
  const real = join(dir, basename(file));
  const same = (p, cwd) => {
    if (typeof p !== 'string' || !p || p.split('/').includes('..')) return false;
    const at = isAbsolute(p) ? p : cwd ? join(cwd, p) : '';
    return at === file || at === real;
  };
  return (paths, cwd = '') => now() === file && Array.isArray(paths) && paths.length > 0 && paths.every((p) => same(p, cwd)) && realDir(dirname(file)) === dir && ownFile(real);
}

const CLAUDE_WRITES = new Set(['Write', 'Edit', 'MultiEdit']);
/** Claude Code 의 도구 호출 하나가 그 기억 파일만 고치는지. 계획 모드는 고치지 않는 방식이라 그대로 둬요 */
export const claudeMemoryWrite = (memory, name, input, mode = '') => !!memory && mode !== 'plan' && CLAUDE_WRITES.has(name) && memory([input?.file_path]);
/** Codex 의 파일 고침 요청(바꿀 파일 { path, kind: { type, move_path } })이 그 기억 파일만 고치는지. 지우기·옮기기는 아니에요 */
export const codexMemoryWrite = (memory, changes, cwd) => !!memory && Array.isArray(changes) && changes.every((c) => ['add', 'update'].includes(c?.kind?.type) && !c.kind.move_path) && memory(changes.map((c) => c.path), cwd);

// ACP 는 에이전트마다 알리는 칸이 달라요. 아래에 적은 이름만 알고, 하나라도 모르는 모양이면 그 파일만 고치는지 알 수 없어 물어요(닫힌 쪽).
const WORDS = (s) => new Set(s.split(' '));
const PATHS = WORDS('path file filepath absolutepath abspath targetfile'), TEXTS = WORDS('content contents filetext text oldstr newstr oldstring newstring oldtext newtext oldcontent newcontent replacement');
const DOES = WORDS('command operation action mode type op'), WRITES = WORDS('create write edit update modify replace strreplace insert append overwrite');
const NOTES = WORDS('toolusepurpose purpose explanation description reason instruction instructions'), LISTS = WORDS('edits changes replacements');
const FLAGS = WORDS('replaceall allowmultiple expectedreplacements overwrite append createdirs insertline line startline endline'), PATCHES = WORDS('diff patch');
const plainKey = (k) => String(k).toLowerCase().replace(/[^a-z]/g, '');
const PATCH = /^(?:\*\*\* (?:Begin Patch|(?:Add|Update|Delete) File:|Move to:)|diff --git |Index: |(?:---|\+\+\+) \S|(?:deleted|new) file mode|(?:rename|copy) (?:from|to) )/m;
const NOT_WRITE = /(?:delete|move|rename|unlink|exec|shell|bash|(?:^|[^a-z])run(?![a-z]))/i;
const list = (x) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [null]);
/** 비교 글(diff·patch 칸) 하나가 고치는 파일들. 파일 하나의 머리(Index·---·+++)뿐이고 바뀐 곳(@@)이 있을 때만이고, 아니면 null */
function patched(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(?:Index: |--- |\+\+\+ )([^\t]*)/.exec(line);
    if (m) out.push(m[1].trim()); else if (PATCH.test(line)) return null;
  }
  return /^@@/m.test(text) ? out : null;
}
/** ACP 도구 호출(toolCall)이 그 기억 파일 하나에 쓰기만 하는지: 알린 자리·비교·입력이 모두 그 파일이고 무엇을 적는지도 알렸을 때만이에요. */
export function acpMemoryWrite(memory, call, cwd = '') {
  if (!memory || call?.kind !== 'edit' || NOT_WRITE.test(String(call.name || '')) || NOT_WRITE.test(String(call.title || '').trim().split(/\s/)[0])) return false;
  const paths = [];
  let writes = false, n = 0;
  for (const l of list(call.locations)) { if (typeof l?.path !== 'string') return false; paths.push(l.path); }
  for (const c of list(call.content)) {
    if (c?.type === 'diff') {
      if (!c.path && !c.oldText && !c.newText) continue; // Kiro 는 묻기 전에 빈 비교를 보내요
      if (typeof c.path !== 'string' || typeof c.newText !== 'string' || !c.newText) return false; // 파일을 지우거나 비움
      paths.push(c.path);
      writes = true;
    } else if (c?.type !== 'content' || c.content?.type !== 'text' || PATCH.test(String(c.content.text))) return false;
  }
  const known = (key, v, depth) => {
    if (v === '' || v === false || v === null || v === undefined) return true;
    if ((n += 1) > 200 || depth > 4) return false;
    if (Array.isArray(v)) return LISTS.has(key) && v.every((x) => x && typeof x === 'object' && known(key, x, depth + 1));
    if (typeof v === 'object') return (!depth || LISTS.has(key)) && Object.entries(v).every(([k, x], _i, all) => known(plainKey(k) === 'target' && all.some((e) => plainKey(e[0]) === 'replacement') ? 'oldtext' : plainKey(k), x, depth + 1)); // Antigravity: target 은 바꿀 글
    if (typeof v !== 'string') return FLAGS.has(key);
    if (PATHS.has(key)) return !!paths.push(v.replace(/^file:\/\//, ''));
    if (DOES.has(key)) return WRITES.has(plainKey(v));
    if (PATCHES.has(key)) { const files = patched(v); if (files) { paths.push(...files); writes = true; } return !!files; }
    if (TEXTS.has(key) && !key.startsWith('old')) writes = true;
    return (TEXTS.has(key) || NOTES.has(key)) && !PATCH.test(v);
  };
  return known('', call.rawInput, 0) && writes && memory(paths, cwd);
}
