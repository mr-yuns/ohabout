import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { createRoomRoster, mergeById, ROSTER_WAIT_MS } from './roomRoster.js';
import { createPager } from './pager.js';

// 이 계정의 멘션 명단(lib/roomRoster.js) 하나를 Mac·폰 화면이 함께 써요. 계정이 바뀌면 지난 명단을 버려요.
let shared = null;
let owner = null;
const memberListeners = new Set();

export function roomRoster(request, account) {
  if (!shared || owner !== account) {
    shared?.close();
    shared = createRoomRoster({ request });
    owner = account;
  }
  return shared;
}
/** 계정이 바뀌거나 나갈 때: 받은 명단을 버려요(늦게 온 답도 버려짐). */
export function resetRoster() {
  shared?.close();
  shared = null;
  owner = null;
}
/** member.changed 를 명단과 구성원 칸(useMemberPages)에 알려요. data: 사건의 { member, memberCount } · 나간 사람이면 left: true */
export function roomMemberEvent(roomId, member, left = false) {
  shared?.member(roomId, member, left);
  for (const fn of memberListeners) fn(roomId, member, left);
}
export function onRoomMemberEvent(fn) {
  memberListeners.add(fn);
  return () => memberListeners.delete(fn);
}

/**
 * 방 화면이 쓸 구성원: 핵심 구성원만 받은 방(snap.membersLite)이면 멘션 명단을 합친 값이에요(받기 전에는 핵심 구성원).
 * want(): 명단 받기를 시작(입력칸 초점·@), wait(): 보내기 직전 최대 3초 기다린 뒤의 합친 구성원.
 * total: 구성원 수(서버가 센 membersTotal, 옛 서버·작은 방은 members 수).
 */
export function useRoomMembers(snap, request, account) {
  const lite = !!snap?.membersLite;
  const roomId = snap?.room?.id;
  const roster = lite ? roomRoster(request, account) : null;
  const [ver, bump] = useReducer((n) => n + 1, 0);
  useEffect(() => (roster ? roster.subscribe((id) => { if (id === roomId) bump(); }) : undefined), [roster, roomId]);
  const core = snap?.members;
  const members = useMemo(() => {
    const rows = lite ? roster.rows(roomId) : null;
    return rows ? mergeById(core || [], rows) : core || [];
  }, [lite, roster, roomId, core, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef(core);
  latest.current = core;
  const want = useCallback(() => { if (roster) roster.want(roomId).catch(() => {}); }, [roster, roomId]);
  const wait = useCallback(async () => {
    if (!roster) return latest.current || [];
    await roster.wait(roomId, ROSTER_WAIT_MS);
    const rows = roster.rows(roomId);
    return rows ? mergeById(latest.current || [], rows) : latest.current || [];
  }, [roster, roomId]);
  const done = lite ? roster.done(roomId) : true;
  const total = Number.isSafeInteger(snap?.membersTotal) ? snap.membersTotal : (core || []).length;
  return { members, lite, done, total, want: lite ? want : null, wait: lite ? wait : null };
}

/** 구성원 칸 한 쪽의 사람 수(서버 GET /api/rooms/:id/members?limit= 최대 200) */
export const MEMBER_PAGE = 200;
export const memberPagePath = (roomId, cursor = null) => `/api/rooms/${roomId}/members?limit=${MEMBER_PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

/**
 * 구성원 칸(Mac 채널 정보·폰 채널 정보)의 구성원 쪽 받기: 핵심 구성원만 받은 방(on)에서만 써요(작은 방·옛 서버는 snap.members 그대로).
 * 줄은 서버 순서(들어온 순)이고, 첫 쪽은 칸이 켜질 때 받아요. 다음 쪽은 화면이 끝에서 한 화면 앞까지 내렸을 때만 more()(한 번에 하나, 접속자·방 목록과 같은 규칙).
 * 실패하면 스스로 다시 받지 않아요(rows 끝 중립 한 줄 + 앱 맨 위 안내 띠 ↻ → more()). member.changed 는 받은 범위만 고쳐요(들어온 사람은 끝까지 받았을 때 끝에).
 */
export function useMemberPages(roomId, on, request) {
  const [, bump] = useReducer((n) => n + 1, 0);
  const latest = useRef(request);
  latest.current = request;
  const pager = useMemo(() => (on ? createPager({
    fetchPage: (cursor) => latest.current(memberPagePath(roomId, cursor)).then((r) => ({ items: r?.members || [], next: r?.next || null, hasMore: !!r?.hasMore })),
    idOf: (m) => m.userId,
    onChange: () => bump(),
  }) : null), [on, roomId]);
  useEffect(() => { if (pager && !pager.started && !pager.loading) pager.more(); }, [pager]);
  useEffect(() => (pager ? onRoomMemberEvent((id, member, left) => {
    if (id !== roomId) return;
    if (left) pager.remove(member.userId);
    else if (pager.items.some((x) => x.userId === member.userId)) pager.upsert(member, null); // 자리 그대로
    else pager.upsert(member, () => 1); // 새로 들어온 사람: 끝까지 받았으면 끝에(아니면 내려 받을 때 나와요)
  }) : undefined), [pager, roomId]);
  if (!pager) return null;
  return {
    rows: pager.items,
    started: pager.started,
    done: pager.done,
    loading: pager.loading,
    failed: !!pager.error && !pager.loading,
    more: () => (pager.done || pager.loading ? null : pager.more()),
  };
}
