// 폰의 변경 사항 보기(원격 review.list·review.diff, docs/remote-ai.md): 읽기만 합니다.
// 폴더·범위 판정과 git 읽기는 Mac 화면(ai:review*·solo:review*)과 같은 함수(gitReview.mjs reviewListIn·reviewDiffIn)를 그대로 쓰고,
// 여기서는 폰에 보낼 모양으로 줄이는 일만 해요: 폴더는 이름만, 묶음 지문(hash)은 뺌(바꾸는 요청이 없으므로 쓸 곳이 없음),
// 파일 하나의 diff 는 UTF-8 바이트로 상한(넘으면 너무 커요 표시). 스테이지·되돌리기(바꾸는 함수)는 원격으로 열지 않습니다.
import { REMOTE_PAGE_BYTES as PAGE_BYTES } from '../core/remote.mjs';
import { reviewDiffIn, reviewDirName, reviewInput, reviewListIn } from './gitReview.mjs';
import { changedFiles } from '../src/lib/aiParts.js';
import { localError } from './localError.mjs';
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

/** 이번 차례의 기록 줄 → 바뀐 파일의 실제 경로들(Mac 화면과 같은 changedFiles). 폴더마다 상대 경로로 바꾸는 일은 gitReview 의 turnHas 가 해요. 지웠거나 이름을 바꾼 파일은 원래 자리(from)도. 'ai' 줄이 아니면 null. */
export function turnPathsFor(entry) {
  if (!entry || entry.type !== 'ai') return null;
  return changedFiles(entry.parts || [], Array.isArray(entry.changed) ? entry.changed : []).files.flatMap((f) => (f.path || f.from ? [f.path, f.from] : [f.file])).filter(Boolean).slice(0, 200);
}

/** 목록 결과 → 폰용: 폴더는 이름만, 파일이 원격 한 번에 들게(PAGE_BYTES) 뒤에서부터 덜어 내고 덜어 낸 수를 more 에 더함 */
export function reviewRemoteList(res) {
  const { outside: _outside, ...rest } = res; // 폴더 밖의 경로는 폰에 보내지 않아요
  const out = { ...rest, folders: (res.folders || []).map((f) => ({ name: String(f.name || '') })) };
  if (!Array.isArray(out.files)) return out;
  out.files = [...out.files];
  // 파일마다 바이트를 한 번만 재고(쉼표 1바이트 포함) 예산을 넘는 만큼 뒤에서부터 덜어 냄
  const sizes = out.files.map((f) => jsonBytes(f) + 1);
  let total = jsonBytes({ ...out, files: [] }) + sizes.reduce((n, x) => n + x, 0);
  while (out.files.length && total > PAGE_BYTES) { total -= sizes.pop(); out.files.pop(); out.more = (out.more || 0) + 1; }
  return out;
}

/** diff 결과 → 폰용: 묶음은 { header, lines } 만. 줄 글이 상한(UTF-8 바이트)을 넘으면 내용 없이 tooLarge. */
export function reviewRemoteDiff(res, max = REVIEW_REMOTE_DIFF_BYTES) {
  const parts = (res.parts || []).map((p) => ({ part: p.part, hunks: (p.hunks || []).map((h) => ({ header: h.header, lines: (h.lines || []).filter((l) => !l.startsWith('\\')) })) }));
  const bytes = parts.reduce((n, p) => n + p.hunks.reduce((m, h) => m + utf8(h.header) + h.lines.reduce((k, l) => k + utf8(l) + 1, 0), 0), 0);
  const { parts: _drop, ...head } = res;
  if (res.tooLarge || bytes > max) return { ...head, tooLarge: true, parts: [] };
  const out = { ...head, parts };
  return jsonBytes(out) > PAGE_BYTES ? { ...head, tooLarge: true, parts: [] } : out;
}

const gone = () => localError(t('review.error.gone'), { code: 'review_gone', key: 'review.error.gone' });
const protectedHome = () => localError(t('review.error.protected'), { code: 'review_protected', key: 'review.error.protected' });
const unknownTurn = () => localError(t('review.error.notFound'), { code: 'review_changed', key: 'review.error.notFound' });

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
  if (req.scope === 'turn') {
    const paths = turnPathsFor(await host.entry(scope, turn));
    if (!paths) {
      if (kind === 'diff') throw unknownTurn();
      return dirs.length ? { folders: dirs.map((d) => ({ name: reviewDirName(d) })), git: true, scope: 'turn', files: [], added: 0, removed: 0, more: 0, reason: 'turn_unknown' }
        : { folders: [], git: false, none: true, ...(why ? { why } : {}) };
    }
    rest.paths = paths;
  }
  const res = await (kind === 'list' ? reviewListIn : reviewDiffIn)(dirs, rest, { known: host.known, ...opts });
  return why && res.none ? { ...res, why } : res;
}
