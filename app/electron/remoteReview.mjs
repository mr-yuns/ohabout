// 폰의 변경 사항 보기(원격 review.list·review.diff·review.act, docs/remote-ai.md).
// 폴더·범위 판정과 git 은 Mac 화면(ai:review*·solo:review*)과 같은 함수(gitReview.mjs reviewListIn·reviewDiffIn·reviewActIn)를 그대로 쓰고,
// 여기서는 폰에 보낼 모양으로 줄이는 일을 해요: 폴더는 이름만, 묶음마다 지문(hash: 담기·되돌리기가 같은 묶음인지 Mac 이 다시 맞춰 봄),
// 파일 하나의 diff 는 UTF-8 바이트로 상한(넘으면 너무 커요 표시, 쪽으로 받는 폰은 Mac 화면과 같은 400KB 까지).
// 담기·빼기·되돌리기(review.act)는 Mac 의 [담기]·[되돌리기]와 같은 reviewActIn 이고, 되돌리기 확인은 Mac 확인 창과 같은 내용을 폰이 물어요(runRemoteReviewAct).
import { createHash } from 'node:crypto';
import { REMOTE_PAGE_BYTES as PAGE_BYTES } from '../core/remote.mjs';
import { reviewActIn, reviewDiffIn, reviewDirName, reviewInput, reviewListIn } from './gitReview.mjs';
import { changedFiles } from '../src/lib/aiParts.js';
import { localError } from './localError.mjs';
import { folderRiskReal } from './ipcGuard.mjs';
import { t } from '../core/i18n/index.mjs';

export const REVIEW_REMOTE_DIFF_BYTES = 120 * 1024; // 파일 하나의 diff 글(묶음 줄) 상한. Mac 화면의 400KB 보다 작게(원격 body 256KB, 한글 3바이트·base64 4/3배)
const jsonBytes = (v) => Buffer.byteLength(JSON.stringify(v));
const utf8 = (s) => Buffer.byteLength(String(s));

/**
 * 폰이 보낸 값 → 확인한 요청. 폴더·범위·기준 브랜치·경로, 이번 차례의 기록 번호(turn) 말고는 받지 않아요(action 등은 버림 = 바꾸는 요청 없음).
 * 이번 차례 파일 목록(paths)은 폰이 정하지 못해요: turn 으로 Mac 이 자기 기록에서 찾아 정합니다(turnPathsFor).
 */
export function reviewRemoteInput(a) {
  const raw = {};
  for (const k of ['folder', 'scope', 'base', 'path']) if (a?.[k] !== undefined) raw[k] = a[k];
  const out = reviewInput(raw);
  if (a?.turn !== undefined) {
    if (typeof a.turn !== 'string' || !a.turn || a.turn.length > 200) throw localError(t('review.error.input'), { code: 'review_input', key: 'review.error.input' });
    out.turn = a.turn;
  }
  return out;
}

/**
 * 폰의 담기·빼기·되돌리기 요청 → 확인한 요청(gitReview reviewInput 의 act 확인 그대로 + 이번 차례 번호 + 확인한 물음의 표).
 * 패치 글·경로 목록은 받지 않아요: 묶음은 번호와 지문(hash)으로, 이번 차례 파일은 turn 으로 Mac 이 정해요.
 * confirm: 폰이 물어 승인한 되돌리기 물음의 표(askOf 의 mark). 없으면 Mac 이 물음만 돌려줘요.
 */
export function reviewRemoteActInput(a) {
  const raw = {};
  for (const k of ['folder', 'scope', 'base', 'path', 'action', 'hunk', 'hash']) if (a?.[k] !== undefined) raw[k] = a[k];
  const out = reviewInput(raw, { act: true });
  const input = () => localError(t('review.error.input'), { code: 'review_input', key: 'review.error.input' });
  if (a?.turn !== undefined) {
    if (typeof a.turn !== 'string' || !a.turn || a.turn.length > 200) throw input();
    out.turn = a.turn;
  }
  if (a?.confirm !== undefined) {
    if (typeof a.confirm !== 'string' || !/^[0-9a-f]{16}$/.test(a.confirm)) throw input();
    out.confirm = a.confirm;
  }
  return out;
}

const AWAY_SHOWN = 200;
/**
 * 되돌리기 확인 물음(gitReview reviewAct 의 confirm info: { kind, name, n, fresh, away, paths? }) → 폰에 보낼 것(paths 는 지문에만, 보내지 않음).
 * mark 는 물음 전체(휴지통으로 가는 것 모두)의 지문이라, 폰이 승인한 뒤 그사이 되돌릴 것이 바뀌었으면 같지 않아 다시 물어요.
 */
export function askOf(info = {}) {
  const kind = ['file', 'hunk', 'all'].includes(info.kind) ? info.kind : 'file';
  const away = (Array.isArray(info.away) ? info.away : []).map(String);
  const shown = { kind, ...(kind === 'all' ? { n: Number(info.n) || 0 } : { name: String(info.name || '') }), away: away.slice(0, AWAY_SHOWN), ...(away.length > AWAY_SHOWN ? { awayN: away.length } : {}) };
  const paths = kind === 'all' && Array.isArray(info.paths) ? info.paths.map(String).sort() : []; // 모두 되돌리기: 수는 같아도 되돌릴 파일이 바뀌었으면 다시 물어요
  const mark = createHash('sha256').update(JSON.stringify([kind, shown.n ?? null, shown.name ?? null, away, paths])).digest('hex').slice(0, 16);
  return { ...shown, mark };
}

/** 이번 차례의 기록 줄 → 바뀐 파일의 실제 경로들(Mac 화면과 같은 changedFiles). 폴더마다 상대 경로로 바꾸는 일은 gitReview 의 turnHas 가 해요. 지웠거나 이름을 바꾼 파일은 원래 자리(from)도. 'ai' 줄이 아니면 null. */
export function turnPathsFor(entry) {
  if (!entry || entry.type !== 'ai') return null;
  return changedFiles(entry.parts || [], Array.isArray(entry.changed) ? entry.changed : []).files.flatMap((f) => (f.path || f.from ? [f.path, f.from] : [f.file])).filter(Boolean).slice(0, 200);
}

/** 목록 결과 → 폰용: 폴더는 이름만, 파일이 원격 한 번에 들게(PAGE_BYTES) 뒤에서부터 덜어 내고 덜어 낸 수를 more 에 더함 */
export function reviewRemoteList(res) {
  const { outside: _outside, ...rest } = res; // 폴더 밖의 경로는 폰에 보내지 않아요(그 파일의 답에 보인 이름만 outsideFiles 로, runRemoteReview)
  const out = { ...rest, folders: (res.folders || []).map((f) => ({ name: String(f.name || '') })) };
  if (!Array.isArray(out.files)) return out;
  out.files = [...out.files];
  // 파일마다 바이트를 한 번만 재고(쉼표 1바이트 포함) 예산을 넘는 만큼 뒤에서부터 덜어 냄
  const sizes = out.files.map((f) => jsonBytes(f) + 1);
  let total = jsonBytes({ ...out, files: [] }) + sizes.reduce((n, x) => n + x, 0);
  while (out.files.length && total > PAGE_BYTES) { total -= sizes.pop(); out.files.pop(); out.more = (out.more || 0) + 1; }
  return out;
}

/**
 * diff 결과 → 폰용: 묶음은 { header, lines, hash }(hash: 담기·되돌리기를 청할 때 Mac 이 지금 diff 에서 다시 맞춰 봄). 줄 글이 상한(UTF-8 바이트)을 넘으면 내용 없이 tooLarge.
 * max 가 Infinity 면 쪽으로 나눠 보내는 것(review.diff paged)이라 한 번에 드는지 보지 않아요(상한은 Mac 화면과 같은 gitReview 의 DIFF_BYTES_MAX).
 */
export function reviewRemoteDiff(res, max = REVIEW_REMOTE_DIFF_BYTES) {
  const parts = (res.parts || []).map((p) => ({ part: p.part, hunks: (p.hunks || []).map((h) => ({ header: h.header, lines: (h.lines || []).filter((l) => !l.startsWith('\\')), ...(typeof h.hash === 'string' ? { hash: h.hash } : {}) })) }));
  const bytes = parts.reduce((n, p) => n + p.hunks.reduce((m, h) => m + utf8(h.header) + h.lines.reduce((k, l) => k + utf8(l) + 1, 0), 0), 0);
  const { parts: _drop, ...head } = res;
  if (res.tooLarge || bytes > max) return { ...head, tooLarge: true, parts: [] };
  const out = { ...head, parts };
  return max !== Infinity && jsonBytes(out) > PAGE_BYTES ? { ...head, tooLarge: true, parts: [] } : out;
}

const gone = () => localError(t('review.error.gone'), { code: 'review_gone', key: 'review.error.gone' });
const protectedHome = () => localError(t('review.error.protected'), { code: 'review_protected', key: 'review.error.protected' });
const unknownTurn = () => localError(t('review.error.notFound'), { code: 'review_changed', key: 'review.error.notFound' });

/**
 * 폰이 파일을 여는 작업 폴더들(원격 file.read·file.exists, remoteFile.mjs): 변경 사항 보기와 같은 판정.
 * 홈 대화는 Mac 화면이 파일을 여는 판정(fileContext: 확인한 폴더, 다른 곳에서 쓰는 중이면 던짐)이고 홈 폴더 전체 세션은 거절, 채널은 나가거나 접근을 거둔 방을 거절해요.
 * → 폴더 경로들(첫 폴더가 에이전트가 고치는 곳)
 */
export async function remoteFileDirs(scope, host) {
  if (scope.key !== undefined) {
    const c = await host.soloContext(scope.key);
    if (c?.protect) throw protectedHome();
    return c?.cwd ? [c.cwd] : [];
  }
  if (host.roomUnavailable(scope.roomId)) throw gone();
  // 고른 뒤에 폴더가 홈 같은 곳을 가리키는 링크로 바뀌었을 수 있어 읽을 때마다 다시 봐요(함께 볼 폴더 extraFolders 와 같은 기준).
  // 막는 폴더는 빈 자리('', 열지 않음)로 두어 뒤 폴더의 번호(root)가 밀리지 않게 해요
  return host.roomDirs(scope.roomId).map((d) => (typeof d === 'string' ? d : d?.path || '')).map((d) => (d && folderRiskReal(d).level !== 'block' ? d : ''));
}

/**
 * 이번 차례의 폴더 밖 파일(gitReview outside: 실제 경로) → 그 파일의 조각에 적힌 이름들(폰이 받은 조각에도 있는 것).
 * 고르는 것은 Mac 변경 사항 창(ReviewPane outside)과 같아요. 폰은 폴더 안 자리(path)가 없는 이번 차례 조각 가운데 이 이름인 것을 기록의 조각으로 그려요.
 */
export function outsideNames(entry, outside) {
  const at = new Set(outside);
  const files = entry?.type === 'ai' ? changedFiles(entry.parts || [], Array.isArray(entry.changed) ? entry.changed : []).files : [];
  // 이름은 조각에 적힌 file 만(폰에 가는 조각과 같은 글, slimPart): 조각에 이름이 없어 경로로 채운 것은 보내지 않아요
  const names = files.filter((f) => at.has(f.path) || (!f.path && at.has(f.from))).flatMap((f) => (f.parts || []).map((x) => (typeof x?.file === 'string' ? x.file.slice(0, 200) : '')));
  return [...new Set(names.filter(Boolean))].slice(0, 200);
}

/**
 * 폰의 변경 사항 읽기 한 번(main.mjs 의 원격 review 칸). 폴더·권한 판정은 Mac 화면과 같은 쪽(host)이 하고, 여기서는 그 위에 원격만의 거절을 더해요.
 * host: { roomUnavailable(roomId), roomDirs(roomId), soloContext(key)(fileContext: { cwd, protect? }, 못 열면 던짐), entry(scope, id)(그 범위 기록의 줄 | null), known }
 *  - 나가거나 없어진·접근을 거둔 방은 거절(review_gone), 홈 폴더 전체 세션(protect)은 거절(review_protected: 보호 폴더의 파일을 폰에 싣지 않음)
 *  - 이번 차례는 turn(기록 줄 번호)을 그 범위의 기록에서 찾아 실제 경로(paths)로 바꿈: 목록은 모르는 차례면 git 을 부르지 않고 빈 목록 + reason, diff 는 review_changed
 */
export async function runRemoteReview(kind, scope, req, host, opts = {}) {
  let dirs;
  let why = '';
  if (scope.key !== undefined) {
    let c = null;
    try { c = await host.soloContext(scope.key); } catch (e) { why = e?.code === 'unconfirmed' ? 'unconfirmed' : ''; }
    if (c?.protect) throw protectedHome();
    dirs = c?.cwd ? [c.cwd] : [];
  } else {
    if (host.roomUnavailable(scope.roomId)) throw gone();
    dirs = host.roomDirs(scope.roomId);
  }
  const { turn, ...rest } = req;
  let entry = null;
  if (req.scope === 'turn') {
    entry = await host.entry(scope, turn);
    const paths = turnPathsFor(entry);
    if (!paths) {
      if (kind === 'diff') throw unknownTurn();
      return dirs.length ? { folders: dirs.map((d) => ({ name: reviewDirName(d) })), git: true, scope: 'turn', files: [], added: 0, removed: 0, more: 0, reason: 'turn_unknown' }
        : { folders: [], git: false, none: true, ...(why ? { why } : {}) };
    }
    rest.paths = paths;
  }
  const res = await (kind === 'list' ? reviewListIn : reviewDiffIn)(dirs, rest, { known: host.known, ...opts });
  if (res.outside?.length) res.outsideFiles = outsideNames(entry, res.outside);
  return why && res.none ? { ...res, why } : res;
}

/**
 * 폰의 담기·빼기·되돌리기 한 번(main.mjs 의 원격 reviewAct 칸). 실행은 Mac 화면의 ai:reviewAct·solo:reviewAct 와 같은 reviewActIn(같은 지문 확인·휴지통·git 보호).
 * 폴더는 읽기(runRemoteReview)와 같은 판정에 더해, 못 쓰는 홈 대화 폴더(확인 전·다른 곳에서 쓰는 중)는 그 까닭으로 거절하고
 * 채널 폴더가 홈 같은 곳을 가리키게 바뀌었으면 그 자리는 비워 둬요(remoteFileDirs 와 같은 기준, 번호는 그대로).
 * 되돌리기는 Mac 이 바로 하지 않고 물음(askOf)을 돌려줘요: 폰이 Mac 확인 창과 같은 글로 묻고, 승인하면 그 mark 를 실어 다시 보내요.
 * 그사이 물음이 바뀌었으면(휴지통으로 갈 것이 생김·모두 되돌릴 파일 수가 바뀜) 새 물음을 돌려줘요. 묶음이 바뀌었으면 gitReview 가 review_changed 로 거절해요.
 * write: { trash(절대 경로) } → { ok, notice? } | { confirm: 물음 } | { cancelled }
 */
export async function runRemoteReviewAct(scope, req, host, write) {
  let dirs;
  if (scope.key !== undefined) {
    const c = await host.soloContext(scope.key);
    if (c?.protect) throw protectedHome();
    dirs = c?.cwd ? [c.cwd] : [];
  } else {
    if (host.roomUnavailable(scope.roomId)) throw gone();
    dirs = host.roomDirs(scope.roomId).map((d) => { const p = typeof d === 'string' ? d : d?.path || ''; return p && folderRiskReal(p).level !== 'block' ? d : ''; });
  }
  const { turn, confirm, ...rest } = req;
  if (req.scope === 'turn') {
    const paths = turnPathsFor(await host.entry(scope, turn));
    if (!paths) throw unknownTurn();
    rest.paths = paths;
  }
  let asked = null;
  const ask = async (info) => { const a = askOf(info); if (confirm && a.mark === confirm) return true; asked = a; return false; };
  const res = await reviewActIn(dirs, rest, { known: host.known, trash: write.trash, confirm: ask });
  if (asked) return { confirm: asked };
  if (res?.cancelled) return { cancelled: true };
  return { ok: true, ...(res?.notice ? { notice: String(res.notice) } : {}) };
}
