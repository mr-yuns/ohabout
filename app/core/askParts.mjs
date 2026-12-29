// 승인 요청을 글 하나가 아니라 나눠 담은 칸(parts)으로 넘겨요. 화면은 글을 풀어 짐작하지 않고 칸을 그대로 그려요.
//   { lead?, command?, script?, run?: { background, timeout, unsandboxed }, files?: [{ path, change, to, all, diff | text, say?, told? }], fields?: [[받은 이름, 값, 우리가 붙인 이름표?, 플랫폼이 준 보일 이름?]], note?, why?, ask?, host?, about?, unsure?, blank? }
//     lead: 하는 일 자체를 말하는 글(MCP 서버의 확인 물음, 긴 도구 제목), note: 함께 온 설명(맨 뒤에 이름을 붙여 보여요. 명령·파일보다 앞에 두면 그것이 하는 일처럼 읽혀요)
//     say: 바뀌는 줄로 보일 수 없는 파일에 적을 말(fileSay), told: 바뀔 내용이 아래 줄에 있음
//     script: 명령이 [셸, -lc, 글]이거나 믿을 수 있는 셸로 감싼 것일 때 안쪽 명령(화면엔 이것을, 원문은 [자세히]에)
//     ask: 물음을 정하는 이름('connect' 접속 · 'stdin' 켜진 터미널에 글자 넣기 · 'mode' 에이전트의 모드 바꾸기 · 'control' 앱 조작 · 'browse' 브라우저 도구. browse 는 act 하는 일(core/browserUse.mjs)·site 어느 사이트), about: 도구를 소개하는 글([자세히]에), unsure: 바뀔 내용을 받지 못함, blank: 보일 것이 하나도 없음(거절만)
//   만드는 곳: electron/ai/claudeAsk.mjs(Claude 도구), electron/ai/acp.mjs describePermission, electron/ai/codex.mjs describeApproval
//   그리는 곳: src/lib/approvalView.js(Mac·폰 공용). 칸이 없으면(옛 Mac) 화면은 받은 글(detail) 전체를 그대로 보여요.
// 마지막 안전망(sealAsk): 만드는 곳이 "이 값은 이렇게 보인다"고 말한 것 말고는 모두 "이름: 값" 줄로 저절로 붙어요. 말한 글도 칸에 정말 있는지 견줘요.
// 시험: test/approvalCover.test.mjs(플랫폼마다 모든 칸에 표식을 넣어 화면에 나오는지)

import { t } from './i18n/index.mjs';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// ---------- 보이지 않는 글자

// 글자 방향을 바꾸거나 폭이 없는 글자, 줄바꿈·탭이 아닌 제어 글자, 보통 빈칸과 구별되지 않는 빈칸(U+00A0·2000~200A·202F·205F·2800 등: 명령에서는 낱말을 가르지 않아 다른 명령이 돼요).
// 한 글자만큼 넓은 빈칸(U+3000)은 눈에 띄고 한국어·일본어 문서에서 흔히 써서 그대로 둬요. 이모지를 잇는 글자(ZWJ·모양 고르기)는 그림 글자 바로 뒤에 있을 때와 1️⃣ 처럼 네모 안 숫자를 만들 때만 봐줘요.
const UNSEEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffc]|\r(?!\n)|[\u{13430}-\u{1343f}\u{13441}\u{13442}\u{16fe4}\u{1bca0}-\u{1bca3}\u{1d159}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/gu;
// 대괄호 하나로 묶지 않아요: V8 은 `^` 없이 `[…큰 글자…]$` 로 끝나는 정규식에서 👩 같은 큰 글자를 놓쳐요(Electron 45 확인, test/regexBigChar.test.mjs).
const PICTURE = /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier})$/u;
const pictureAt = (s, end) => PICTURE.test(s.slice(Math.max(0, end - 2), end));
const joinsPicture = (s, at, ch) => (ch === '\u200d'
  ? pictureAt(s, s[at - 1] === '\ufe0f' ? at - 1 : at) && /^\p{Extended_Pictographic}/u.test(s.slice(at + 1, at + 3))
  : (ch === '\ufe0f' || ch === '\ufe0e') && (pictureAt(s, at) || (s[at + 1] === '\u20e3' && /[#*0-9]/.test(s[at - 1] || ''))));
const codeOf = (ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
/** 보이지 않는 글자를 눈에 보이게 바꿔요(U+202E → ⟨U+202E⟩) */
export const showUnseen = (text) => String(text ?? '').replace(UNSEEN, (ch, at, s) => (joinsPicture(s, at, ch) ? ch : `⟨${codeOf(ch)}⟩`));
// 길게 이어지면 줄을 밀어내, 뒤의 글이 앱이 만든 새 줄이나 다른 문단처럼 보여요. 보통 빈칸은 들여쓰기보다 긴 20칸부터, 흔히 잇지 않는 빈칸(전각·NBSP 등)은 네 칸부터
const BLANKS = /[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u2800\u3000]{20,}|[\u00a0\u1680\u2000-\u200a\u202f\u205f\u2800\u3000]{4,}/g;
/** 길게 이어진 빈칸을 하나로 줄여 보여요(전각 빈칸 130개 → ⟨U+3000 × 130⟩) */
export const foldBlanks = (text) => String(text ?? '').replace(BLANKS, (run) => `⟨${[...new Set(run)].map(codeOf).join(' ')} × ${run.length}⟩`);
/** 에이전트가 적은 까닭을 한 덩이로: 줄을 바꾸는 글자는 모두 줄바꿈 하나로 줄이고, 보이는 글자가 없는 줄은 빼요(빈 줄 뒤의 글이 앱이 쓴 다른 문단처럼 보이지 않게). 숨은 글자뿐이면 '' */
export const oneBlock = (text, show = (line) => showUnseen(foldBlanks(line))) => String(text ?? '').split(/[\n\r\v\f\u0085\u2028\u2029]+/).filter((x) => x.replace(UNSEEN, '').trim()).map((x) => show(x).trim()).join('\n');
export const hasUnseen = (v) => (v && typeof v === 'object' ? Object.values(v).some(hasUnseen) : typeof v === 'string' && showUnseen(v) !== v);

// ---------- 명령

/** 명령 낱말 목록 → 한 줄(빈칸·기호가 든 낱말은 따옴표로 감싸, 이어 붙이면 다른 명령처럼 보이지 않게) */
export const shellJoin = (argv) => (Array.isArray(argv) ? argv : [argv]).map((w) => { const s = typeof w === 'string' ? w : JSON.stringify(w) ?? ''; return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`; }).join(' ');
// 믿고 벗겨도 되는 셸: 경로가 없거나 시스템·Homebrew 자리일 때만. 다른 자리의 sh 는 이름만 같은 다른 프로그램일 수 있어요.
const SHELL = '(?:(?:/usr)?/bin/|/opt/homebrew/bin/)?(?:zsh|bash|sh)';
const SHELL_WORD = new RegExp(`^${SHELL}$`);
const WRAPPED = new RegExp(`^${SHELL}\\s+-l?c\\s`);
/** Codex 가 감싼 셸(/bin/zsh -lc "npm test")은 안쪽 명령만 보여요. 따옴표·역빗금은 셸이 읽는 대로 풀고, 바깥 셸이 먼저 바꿀 글이 있거나 낱말이 꼭 셋이 아니면 그대로 둬요. */
export function plainCommand(text) {
  const s = String(text ?? '');
  return (WRAPPED.test(s) && innerScript(shellWords(s, { exact: true }))) || s;
}
/** 명령 낱말이 [셸, -lc, 안쪽 명령] 꼴이면 안쪽 명령(따옴표를 풀 필요가 없어 정확해요). 아니면 '' */
export const innerScript = (argv) => (Array.isArray(argv) && argv.length === 3 && SHELL_WORD.test(String(argv[0])) && /^-l?c$/.test(String(argv[1])) && typeof argv[2] === 'string' ? argv[2] : '');

/** shellJoin 과 Rust shlex 가 이어 붙인 한 줄 → 낱말 목록. 따옴표가 맞지 않거나 바꿔 넣을 글($·`)이 큰따옴표 안에 있으면 null. exact: 따옴표 밖에 셸이 다르게 읽을 글자(; * > # 등)가 있어도 null */
export function shellWords(text, { exact = false } = {}) {
  const s = String(text ?? '');
  const out = [];
  let cur = null;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === "'") { const end = s.indexOf("'", i + 1); if (end < 0) return null; cur = (cur ?? '') + s.slice(i + 1, end); i = end; }
    else if (c === '"') {
      cur ??= '';
      for (i += 1; s[i] !== '"'; i += 1) {
        if (i >= s.length) return null;
        if (s[i] === '\\' && '$`"\\\n'.includes(s[i + 1] ?? ' ')) { i += 1; if (s[i] !== '\n') cur += s[i]; } else if (s[i] === '$' || s[i] === '`' || (exact && s[i] === '!')) return null; else cur += s[i];
      }
    } else if (c === '\\') { if (i + 1 >= s.length) return null; i += 1; if (s[i] !== '\n') cur = (cur ?? '') + s[i]; }
    else if (/\s/.test(c)) { if (cur !== null) out.push(cur); cur = null; }
    else if (exact && !/[\w@%+=:,./-]/.test(c)) return null;
    else cur = (cur ?? '') + c;
  }
  if (cur !== null) out.push(cur);
  return out;
}

// ---------- 비교

/** 바꾸기 전·후를 줄 단위로 견줘 모든 줄을 빠짐없이 보여요: 그대로인 줄(' '), 지우는 줄('-'), 넣는 줄('+') */
export function editRows(before, after) {
  const a = String(before ?? '').split('\n');
  const b = String(after ?? '').split('\n');
  // 너무 길면 견주지 않고 지울 내용·넣을 내용을 통째로 보여 줍니다.
  if (a.length * b.length > 250000) return [...a.map((l) => ['-', l]), ...b.map((l) => ['+', l])];
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push([' ', a[i]]); i++; j++; }
    // 같은 길이로 맞출 수 있으면 지울 줄을 먼저 보입니다(보통의 diff 차례, 실제 Claude 승인 카드에서 + 줄이 먼저 보였음).
    else if (j < b.length && (i >= a.length || lcs[i][j + 1] > lcs[i + 1][j])) out.push(['+', b[j++]]);
    else out.push(['-', a[i++]]);
  }
  return out;
}
export const rowsText = (rows) => rows.map(([k, l]) => k + l).join('\n');
/** 추린 비교(앞뒤 줄을 뺀 것)에 바뀐 줄이 모두 있는지. 없으면 모든 줄을 보이는 비교로 바꿔요 */
export function sureDiff(diff, before, after) {
  const a = String(before ?? '').replace(/\r\n/g, '\n').split('\n');
  const b = String(after ?? '').replace(/\r\n/g, '\n').split('\n');
  const [A, B, D] = [new Set(a), new Set(b), new Set(String(diff ?? '').split('\n'))];
  const ok = (diff || a.join('\n') === b.join('\n')) && a.every((l) => !l || B.has(l) || D.has(`-${l}`)) && b.every((l) => !l || A.has(l) || D.has(`+${l}`));
  return ok ? String(diff ?? '') : rowsText(editRows(before, after));
}

// ---------- 안전망

const SEP = '\u0001'; // 이름에 점이 든 칸과 안쪽 칸을 헷갈리지 않게 길은 이 글자로 이어요
/** 안쪽 칸의 길: at('edits', 0, 'old_string') */
export const at = (...keys) => keys.join(SEP);
export const valueText = (v) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : typeof v === 'object' ? (Object.keys(v).length ? JSON.stringify(v) : '') : String(v));
const lineSet = (text) => { const out = new Set(); for (const l of text.split('\n')) { out.add(l); out.add(l.slice(1)); } return out; };
const partTexts = (p) => [p.lead, p.command, p.script, p.note, p.why, p.host, ...(p.files || []).flatMap((f) => [f.path, f.to, f.diff, f.text]), ...(p.fields || []).map((r) => r[1])].filter((x) => typeof x === 'string' && x);

/**
 * 칸을 다 채운 뒤 마지막으로 불러요. given 의 값 가운데 said·trust 로 말하지 않은 것을 모두 줄로 붙여요.
 *  · said: 칸에 그대로 들어간 글의 길. 정말 들어 있는지 줄마다 견주고, 없으면 줄로 붙여요.
 *  · trust: 다른 모양으로 보이는 값(비교로 바꾼 글, "뒤에서 계속 실행해요"로 옮긴 참거짓). 만드는 곳이 값의 모양까지 확인한 것만 넣어요.
 *  · skip: 사람에게 뜻이 없는 값(요청 번호 등). 여기 적은 것만 화면에 나오지 않아요.
 *  · empties: 빈 글·빈 목록·null 도 뜻이 있는 값인 자리(도구에 보낼 내용은 "비우기"일 수 있음). 길을 받아 답하는 함수
 *  · open: 늘 한 겹 열어 안쪽 칸마다 줄로 만드는 자리(줄 이름에서도 빠져요. 예: rawInput)
 *  · outer: 바깥 칸의 이름이 안쪽 칸과 겹칠 때 앞에 붙일 말(toolCall.extra 와 rawInput.extra 가 둘 다 있어도 어느 쪽도 사라지지 않게)
 * → { parts, rest }  rest: 줄로 붙인 값(받은 모양 그대로, 글로 옮길 때 씀)
 */
export function sealAsk(parts, given, { said = [], trust = [], skip = [], empties = () => false, open = '', outer = '' } = {}) {
  const shown = partTexts(parts);
  const lines = lineSet(shown.join('\n'));
  const inShown = (s) => shown.some((x) => x.includes(s)) || s.split('\n').every((l) => !l.trim() || lines.has(l) || shown.some((x) => x.includes(l)));
  const told = new Set([...trust, ...skip]);
  const claimed = new Set(said);
  const under = [...told, ...claimed];
  const blank = (v) => v === null || v === '' || (typeof v === 'object' && !Object.keys(v).length);
  const rows = [];
  const rest = Object.create(null); // 받은 이름이 __proto__ 여도 값으로 남게
  for (const [k, v] of parts.fields || []) rest[k] = k in rest ? `${rest[k]}\n${v}` : v; // 만드는 곳이 먼저 넣은 줄도 글로 옮길 때 빠지지 않게
  const add = (path, v) => {
    const inside = !!open && path.startsWith(open + SEP);
    const names = [(inside ? path.slice(open.length + 1) : path), inside || !outer ? path : outer + SEP + path].map((x) => x.split(SEP).join('.'));
    let name = names.find((x) => !(x in rest)) || names[1];
    for (let n = 2; name in rest; n += 1) name = `${names[1]} (${n})`;
    rows.push([name, valueText(v)]);
    rest[name] = v;
  };
  const walk = (v, path) => {
    if (v === undefined || typeof v === 'function' || told.has(path) || (blank(v) && (claimed.has(path) || !empties(path)))) return;
    if (claimed.has(path) && typeof v !== 'object' && inShown(String(v))) return;
    if (typeof v === 'object' && v && Object.keys(v).length && ((path === open && !Array.isArray(v)) || under.some((x) => x.startsWith(path + SEP)))) { for (const [k, x] of Object.entries(v)) walk(x, path + SEP + k); return; }
    add(path, v);
  };
  for (const [k, v] of Object.entries(isObj(given) ? given : {})) walk(v, k);
  return { parts: { ...parts, ...(rows.length || parts.fields ? { fields: [...(parts.fields || []), ...rows] } : {}) }, rest: { ...rest } };
}

/** 보일 것이 하나도 없는 요청인지: 무엇을 하는지 모르고 승인하지 않게 거절만 둬요 */
export const blankAsk = (p) => !p || (!String(p.command ?? '').trim() && !p.files?.length && !p.fields?.length && !String(p.lead ?? '').trim() && !String(p.note ?? '').trim() && !p.host);

/** 권한 요청({ network, fileSystem, … }) → 줄. 아는 모양(인터넷·쓰는 곳·읽는 곳)은 이름표를 붙이고, 그 밖의 값은 받은 이름 그대로 */
export function accessRows(permissions, prefix = '') {
  const p = isObj(permissions) ? permissions : {};
  const rows = [];
  const told = [];
  if (p.network?.enabled === true) { rows.push([`${prefix}network.enabled`, 'true', 'net']); told.push(at('network', 'enabled')); }
  const fsys = isObj(p.fileSystem) ? p.fileSystem : {};
  for (const k of ['write', 'read']) {
    const list = Array.isArray(fsys[k]) && fsys[k].length && fsys[k].every((x) => typeof x === 'string' && x) ? fsys[k] : [];
    if (list.length) { rows.push([`${prefix}fileSystem.${k}`, list.join('\n'), k]); told.push(at('fileSystem', k)); }
  }
  // Codex 의 새 모양: entries [{ path: { type: 'path', path } | { type: 'glob_pattern', pattern } | …, access: 'read' | 'write' | 'deny' }]
  (Array.isArray(fsys.entries) ? fsys.entries : []).forEach((e, i) => {
    const place = e?.path?.type === 'path' && Object.keys(e.path).length === 2 ? e.path.path : e?.path?.type === 'glob_pattern' && Object.keys(e.path).length === 2 ? e.path.pattern : '';
    if (typeof place !== 'string' || !place || !['read', 'write'].includes(e.access) || Object.keys(e).length !== 2) return;
    const row = rows.find((r) => r[2] === e.access);
    if (row) { if (!row[1].split('\n').includes(place)) row[1] += `\n${place}`; } else rows.push([`${prefix}fileSystem.entries.${e.access}`, place, e.access]);
    told.push(at('fileSystem', 'entries', i));
  });
  const { parts } = sealAsk({}, p, { trust: told });
  return [...rows, ...(parts.fields || []).map(([k, v]) => [prefix + k, v])];
}

// ---------- 파일에 적을 말

const LF = (x) => String(x ?? '').replace(/\r\n/g, '\n');
/** 줄바꿈 방식만, 또는 줄바꿈 방식도 바뀌는지. 비교는 줄 끝을 맞춰 견주므로 화면에서 알 수 없어요 */
export const endsChange = (before, after) => { const [a, b] = [before, after].map((x) => String(x ?? '')); return a.includes('\n') && b.includes('\n') && a.includes('\r\n') !== b.includes('\r\n'); };
/**
 * 바뀌는 줄로 보일 수 없는 파일에 적을 말의 이름(사전 ai.permit.say.*). '' 이면 없음.
 * empty 빈 파일이 됨 · spaces 빈 줄만 남음 · ends 줄바꿈 방식이 바뀜 · same 바뀌는 글이 없음 · unsure 바뀔 내용을 받지 못함
 */
export function fileSay(f) {
  if (!isObj(f)) return '';
  if (typeof f.say === 'string' && f.say) return f.say;
  if (f.told || f.diff || f.change === 'delete' || f.change === 'move') return '';
  if (typeof f.text === 'string') return f.text === '' ? 'empty' : f.text.trim() ? '' : 'spaces';
  return f.change === 'add' ? 'empty' : 'unsure';
}
/** 바꾸기 전·후를 다 아는 파일 → { diff, say? } */
export function fileChange(diff, before, after) {
  const say = endsChange(before, after) ? 'ends' : diff ? '' : LF(after) === '' ? 'empty' : 'same';
  return { diff, ...(say ? { say } : {}) };
}

// ---------- 글로 옮기기(파일로 열어 보기, 봇 확인 창, 칸을 모르는 옛 폰)

const fileHead = (f, nameOf) => t(f.all ? 'main.app.fileAllHead' : 'main.app.fileHead', { path: f.to ? `${nameOf(f.path)} → ${nameOf(f.to)}` : nameOf(f.path) });
const fileText = (f, tight, nameOf) => {
  const say = fileSay(f);
  const body = f.diff ?? f.text ?? '';
  return `${f.change === 'delete' ? `${t('ai.permit.change.delete')} · ` : ''}${fileHead(f, nameOf).trimEnd()}${tight ? '\n' : '\n\n'}${say ? `(${t(`ai.permit.say.${say}`)})${body ? '\n' : ''}` : ''}${body}`.replace(/(?<!\n)\n+$/, (x) => (f.text ? x : ''));
};
/**
 * 칸을 글 하나로. 빠지는 칸이 없어요: 명령은 뒤에 실행 조건을, 파일은 파일마다 머리 줄을, 나머지는 JSON 으로.
 * 옛 폰은 카드에 첫 줄만 보여서 첫 줄은 언제나 실제로 하는 일이에요(head: 명령도 파일도 아닌 요청의 도구 이름·주소). 함께 온 설명은 맨 뒤에 이름을 붙여요.
 * tight: 파일 머리와 내용 사이 빈 줄 없이
 */
export function askText({ lead = '', command, files = [], note = '' } = {}, rest = {}, { head = '', tight = false, nameOf = (x) => x } = {}) {
  const extra = Object.keys(rest).length > 0;
  const out = [head, lead === head ? '' : lead].filter(Boolean);
  if (command !== undefined) out.push(command + (extra ? t('main.app.options', { options: JSON.stringify(rest) }) : ''));
  for (const f of files) out.push(fileText(f, tight, nameOf));
  if (extra && command === undefined) out.push(JSON.stringify(rest, null, 2));
  if (note) out.push(`${t('ai.permit.field.note')}:\n${note}`);
  return out.join('\n\n');
}
/** 우리가 이름표를 붙인 줄(쓸 폴더·인터넷)을 글로: "쓸 폴더: /a" */
export const rowsAsText = (rows) => rows.map(([k, v, tag]) => `${tag ? t(`ai.permit.field.${tag}`) : k}: ${tag === 'net' ? t('ai.permit.netOn') : v}`).join('\n');

/** 글이 너무 길면 앞에서부터 max 글자까지만 담아요(이런 요청은 승인할 수 없어 보기만 해요) */
export function clipAsk(parts, max) {
  let left = max;
  const cut = (v) => { if (typeof v === 'string') { const s = v.slice(0, Math.max(0, left)); left -= s.length; return s; } return Array.isArray(v) ? v.map(cut) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x)])) : v; };
  return cut(parts);
}
/** 칸에 든 글을 모두 더한 길이 */
export function askSize(v) { return typeof v === 'string' ? v.length : v && typeof v === 'object' ? Object.values(v).reduce((n, x) => n + askSize(x), 0) : 0; }
