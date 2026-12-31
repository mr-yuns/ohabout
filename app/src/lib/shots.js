// 대화의 사진·동영상을 다루는 규칙 한곳: 여러 장을 묶는 법, 크게 본 채 넘기는 차례.
// 폰(mobile/src/ui/FileList.jsx·FileViewer.jsx)과 Mac(components/Attach.jsx·FilePreview.jsx)이 함께 써요. 묶음의 배치는 ui/shots.css 예요.
import { videoFile } from '../../electron/fileKinds.mjs';
import { useMemo, useSyncExternalStore } from 'react';
import { threadFileBook } from './threadFiles.js';

export { videoFile };
/** 사진이나 동영상인지 */
export const shotFile = (f) => f.image === true || videoFile(f);

/** 동영상 길이 0:33 · 1:02:03 */
export function videoTime(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  const two = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** 글 하나의 첨부에서 묶을 것: 사진·동영상이 둘 이상이면 { shots, rest, name: 묶음의 클래스 }, 아니면 shots 는 null. 칸의 모양은 장수로만 정해져 그림이 와도 대화가 밀리지 않아요 */
export function groupShots(files, isShot = shotFile) {
  const shots = files.filter(isShot);
  if (shots.length < 2) return { shots: null, rest: files, name: '' };
  return { shots, rest: files.filter((f) => !isShot(f)), name: `shots n${Math.min(shots.length, 6)}` };
}

const NONE = [];
function filesOf(m, room) {
  const linked = m.meta?.threadFiles; // 스레드 답글을 채널에도 올린 사본: 답글이 지워졌으면 없음
  if (!linked) return m.meta?.files || NONE;
  const book = room && threadFileBook(room);
  return book && (book.gone(m) || book.hidden(m)) ? NONE : linked.files;
}

/** 대화의 사진·동영상을 보이는 차례대로 → [{ key: '글:파일', m, f }]. 지운 글·볼 수 없는 글·아직 열쇠가 오지 않은 글·보내는 중인 글은 빼요 */
export function shotsOf(messages, { room = null, isShot = shotFile } = {}) {
  const out = [];
  for (const m of messages) {
    if (!Number.isSafeInteger(m.id) || m.deleted || m.locked || m.concealed || m.blockedByViewer) continue;
    for (const f of filesOf(m, room)) if (isShot(f)) out.push({ key: `${m.id}:${f.id}`, m, f });
  }
  return out;
}

/** 그리기: rows(글들)의 줄. 채널에도 올린 사본의 답글이 지워진 것을 알게 되면 다시 골라요 */
export function useShotRows(room, messages, rows) {
  const book = threadFileBook(room);
  const rev = useSyncExternalStore(book.subscribe, () => book.rev, () => book.rev);
  return useMemo(() => rows(messages), [messages, rows, rev]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** 지금 보는 것의 앞뒤 → { at, prev, next }. 보는 사이 사라졌으면(지움·목록에서 밀려남) at 은 -1 이고, 글 번호로 있던 자리를 찾아 앞뒤를 이어요. newest: 새것부터 늘어놓은 목록(모아보기) */
export function around(list, key, newest = false) {
  const at = list.findIndex((x) => x.key === key);
  if (at >= 0) return { at, prev: list[at - 1] || null, next: list[at + 1] || null };
  const id = Number.parseInt(key, 10);
  const after = list.findIndex((x) => (newest ? x.m.id < id : x.m.id > id));
  const cut = after < 0 ? list.length : after;
  return { at: -1, prev: list[cut - 1] || null, next: list[cut] || null };
}

/**
 * 글이 없는 줄({ key, f })의 앞뒤. 키가 없으면 같은 그림(f.id)이 마지막으로 나온 자리로 봐요: 쓰던 답이 기록 줄이 되면 줄 번호가 바뀌어요.
 * 그림도 없으면(목록에서 빠짐) at 은 -1 이고, 앞서 본 앞뒤(was) 가운데 남아 있는 것을 이어요
 */
export function aroundPic(list, item, was) {
  let at = list.findIndex((x) => x.key === item.key);
  if (at < 0) at = list.findLastIndex((x) => x.f.id === item.f.id);
  if (at >= 0) return { at, prev: list[at - 1] || null, next: list[at + 1] || null };
  const left = (x) => (x && list.find((y) => y.key === x.key)) || null;
  return { at, prev: left(was?.prev), next: left(was?.next) };
}
