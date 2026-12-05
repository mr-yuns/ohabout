import { isDeskStorageKey } from './sessionDeskStorage.js';
import { isChatDeskStorageKey } from './chatDeskStorage.js';
import { isSvcDeskStorageKey } from './svcDesk.js';
import { isLastAiStorageKey } from './homeAi.js';
import { isWorkspaceStorageKey } from './workspaceStorage.js';
import { isRecentStorageKey } from './navLists.js';
import { maybeSentKey, readRecovered, recoveredQueueKey, replyDraftKey, restoreUnsentDrafts, unsentKey } from './outbox.js';

// 주 창의 기존 초안은 유지하고 별도 창의 입력·전송을 분리합니다.
export function roomDraftKey(serverUrl, userId, roomId, popout = false) {
  return `draft:${serverUrl}:${userId}:${roomId}${popout ? ':popout' : ''}`;
}

// 별도 창 입력칸의 키와 보조 키: <방>:popout[:t<스레드>|:ai][:unsent[:maybe|:reply|:drafts]]
// 내 AI 입력칸(:ai)은 옮기지 않습니다: 주 창의 내 AI 입력칸은 저장소 변화를 다시 읽지 않고, 셸 모드(!)와 일반 글이 한 덩어리로 섞일 수 있어요(별도 창을 다시 열면 그대로 보임).
const POPOUT_DRAFT = /^(\d+):popout((?::t\d+)?)(?::unsent(?::maybe|:reply|:drafts)?)?$/;

/**
 * 별도 창의 쓰던 글·보내지 못한 글(:unsent)을 주 창의 같은 입력칸으로 옮길 내용(별도 창을 닫을 때, 남아 있던 것은 주 창을 켤 때).
 * 주 창 입력칸에 글이 있으면 그 뒤에 붙이고(같은 글은 다시 붙이지 않음), 답장 대상이 있는 글은 "되살린 글"로 둡니다(restoreUnsentDrafts 와 같은 규칙).
 * keep: 옮기지 않을 방(아직 열려 있는 별도 창의 방). rooms: 이 방들만 옮김(없으면 모든 방).
 * @returns {{ set: [string, string][], remove: string[] }}
 */
export function popoutDraftMoves(keys, read, serverUrl, userId, { keep = [], rooms = null } = {}) {
  const base = `draft:${serverUrl}:${userId}:`;
  const inputs = new Map(); // 별도 창 입력칸 키 → 주 창 입력칸 키
  for (const k of keys || []) {
    const m = k.startsWith(base) ? POPOUT_DRAFT.exec(k.slice(base.length)) : null;
    const id = m && Number(m[1]);
    if (!m || !Number.isSafeInteger(id) || id <= 0 || keep.includes(id) || (rooms && !rooms.includes(id))) continue;
    inputs.set(`${base}${id}:popout${m[2]}`, `${base}${id}${m[2]}`);
  }
  const set = [];
  const remove = [];
  for (const [from, to] of inputs) {
    const text = String(read(from) || '').trim();
    const reply = Number(read(replyDraftKey(from)));
    const recs = [
      ...(text ? [{ text, maybe: read(maybeSentKey(from)) === '1', ...(Number.isSafeInteger(reply) && reply > 0 ? { replyTo: reply } : {}) }] : []),
      ...readRecovered(read(unsentKey(from))),
      ...readRecovered(read(recoveredQueueKey(from))),
    ];
    remove.push(from, unsentKey(from), maybeSentKey(from), replyDraftKey(from), recoveredQueueKey(from));
    if (!recs.length) continue;
    const [r] = restoreUnsentDrafts([unsentKey(to)], (k) => (k === unsentKey(to) ? JSON.stringify(recs) : read(k)));
    if (r.text) set.push([to, r.text]);
    if (r.text && r.maybeSent) set.push([maybeSentKey(to), '1']);
    if (r.replyTo) set.push([replyDraftKey(to), String(r.replyTo)]);
    if (r.recovered?.length) set.push([recoveredQueueKey(to), JSON.stringify(r.recovered)]);
  }
  return { set, remove };
}

/** popoutDraftMoves 의 결과를 저장소(localStorage)에 씁니다. */
export function applyDraftMoves(storage, { set, remove }) {
  try {
    for (const [k, v] of set) storage.setItem(k, v);
    for (const k of remove) storage.removeItem(k);
  } catch {}
}

// 로그인 만료로 남겨 둔 쓰던 글의 주인({ serverUrl, userId })을 적어 두는 키. 같은 서버·같은 사용자가 다시 로그인하면 되살리고,
// 다른 계정이 로그인하거나 직접 로그아웃하면 그 글을 지웁니다(이 Mac 을 함께 쓰는 다른 사람이 보지 않게).
export const HELD_DRAFTS = 'heldDrafts';

/**
 * 로그아웃할 때 지울 사용자별 화면 저장값: 입력칸 초안(draft:)과 마지막으로 본 공간·방(lastSpace·lastRoom·lastRoom:<공간>),
 * 공간 접기(spaceFold:<공간>), 방 정보의 접은 칸(infoOpen:<방>), 내 AI의 탭·분할 배치, 작업 공간의 목록·보임 상태. 창 크기·패널 열림 같은 이 Mac 의 화면 설정은 남깁니다.
 * holdDrafts: 로그인 만료일 때는 입력칸 초안(draft:…, 보내지 못한 글 사본 :unsent 포함)만 남깁니다(HELD_DRAFTS 로 주인을 적어 둠).
 */
export function sessionKeys(keys, { holdDrafts = false } = {}) {
  return (keys || []).filter((k) => (k.startsWith('draft:') ? !holdDrafts : isDeskStorageKey(k) || isChatDeskStorageKey(k) || isSvcDeskStorageKey(k) || isLastAiStorageKey(k) || isWorkspaceStorageKey(k) || isRecentStorageKey(k) || k === 'lastSpace' || k === 'lastRoom' || k.startsWith('lastRoom:') || k.startsWith('spaceFold:') || /^infoOpen:\d+$/.test(k)));
}

/** 다시 로그인한 계정이 남겨 둔 글의 주인인지: 서버 주소와 사용자 번호가 모두 같아야 합니다. */
export function heldBy(held, serverUrl, userId) {
  return !!held && !!serverUrl && held.serverUrl === serverUrl && held.userId != null && String(held.userId) === String(userId);
}
