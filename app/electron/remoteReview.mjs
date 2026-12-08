// 폰의 변경 사항 보기(원격 review.list·review.diff, docs/remote-ai.md): 읽기만 합니다.
// 폴더·범위 판정과 git 읽기는 Mac 화면(ai:review*·solo:review*)과 같은 함수(gitReview.mjs reviewListIn·reviewDiffIn)를 그대로 쓰고,
// 여기서는 폰에 보낼 모양으로 줄이는 일만 해요: 폴더는 이름만, 묶음 지문(hash)은 뺌(바꾸는 요청이 없으므로 쓸 곳이 없음),
// 파일 하나의 diff 는 UTF-8 바이트로 상한(넘으면 너무 커요 표시). 스테이지·되돌리기(바꾸는 함수)는 원격으로 열지 않습니다.
import { REMOTE_BODY_MAX } from '../core/remote.mjs';
import { reviewInput } from './gitReview.mjs';
import { changedFiles } from '../src/lib/aiParts.js';

export const REVIEW_REMOTE_DIFF_BYTES = 120 * 1024; // 파일 하나의 diff 글(묶음 줄) 상한. Mac 화면의 400KB 보다 작게(원격 body 256KB, 한글 3바이트·base64 4/3배)
// 잠근 body 는 JSON 바이트를 base64 로 늘린 글(4/3배): remoteAi.mjs 의 PAGE_BYTES 와 같은 계산(봉투·서명 몫 8KB 여유)
const PAGE_BYTES = Math.floor(REMOTE_BODY_MAX * 3 / 4) - 8192;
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
    if (typeof a.turn !== 'string' || !a.turn || a.turn.length > 200) throw reviewInput(null);
    out.turn = a.turn;
  }
  return out;
}

/** 이번 차례의 기록 줄 → 바뀐 파일의 실제 경로들(Mac 화면과 같은 changedFiles). 폴더마다 상대 경로로 바꾸는 일은 gitReview 의 turnSet 이 해요. 'ai' 줄이 아니면 null. */
export function turnPathsFor(entry) {
  if (!entry || entry.type !== 'ai') return null;
  return changedFiles(entry.parts || [], Array.isArray(entry.changed) ? entry.changed : []).files.map((f) => f.path || f.file).filter(Boolean).slice(0, 200);
}

/** 목록 결과 → 폰용: 폴더는 이름만, 파일이 원격 한 번에 들게(PAGE_BYTES) 뒤에서부터 덜어 내고 덜어 낸 수를 more 에 더함 */
export function reviewRemoteList(res) {
  const out = { ...res, folders: (res.folders || []).map((f) => ({ name: String(f.name || '') })) };
  if (!Array.isArray(out.files)) return out;
  out.files = [...out.files];
  while (out.files.length && jsonBytes(out) > PAGE_BYTES) { out.files.pop(); out.more = (out.more || 0) + 1; }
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
