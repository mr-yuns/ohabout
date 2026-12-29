import { startTransition, useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { createRoomRoster, mergeById, ROSTER_WAIT_MS } from './roomRoster.js';
import { createPager } from './pager.js';
import { keepPeople, profilesReconnected } from './profiles.js';

// 이 계정의 멘션 명단(lib/roomRoster.js) 하나를 Mac·폰 화면이 함께 써요. 계정이 바뀌면 지난 명단을 버려요.
let shared = null;
let owner = null;
const memberListeners = new Set();
const reconnectListeners = new Set();

export function roomRoster(request, account) {
  if (!shared || owner !== account) {
    shared?.close();
    shared = createRoomRoster({ request: async (path) => keepPeople(await request(path)) });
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
  // 내가 나가거나 내보내졌으면 그 방의 명단을 버려요(다시 들어오면 처음부터 받아요)
  if (left && owner != null && member?.userId === owner) shared?.drop(roomId);
  else shared?.member(roomId, member, left);
  for (const fn of memberListeners) fn(roomId, member, left);
}
/** 그 방에 더는 들어갈 수 없을 때(Mac App.jsx revokeRoomAccess: 내가 나감·내보내짐·방이 없어짐): 그 방의 명단을 버려요. */
export function roomAccessLost(roomId) {
  shared?.drop(roomId);
}
/**
 * 다시 연결(Mac onConnStatus('connected')·폰 hello): 끊긴 사이의 들어옴·나감을 놓쳤을 수 있어요.
 * 멘션 명단은 모두 '덜 받음'으로 내려 다음 want(입력칸 초점·@·구성원 칸)에 처음부터 다시 받고(받은 줄은 그때까지 그대로),
 * 열려 있는 구성원 칸(useMemberPages)은 첫 쪽부터 다시 받아요(받아 둔 줄은 다음 쪽을 받을 때까지 남김).
 */
export function rosterReconnected() {
  shared?.stale();
  profilesReconnected();
  for (const fn of reconnectListeners) fn();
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
  // 큰 방의 명단은 급하지 않은 일로 그려요: 1000명이 온 순간 방의 글을 한 번에 다시 그리느라 여는 화면이 멈추지 않게(2026-12-22 QA PP-04)
  useEffect(() => (roster ? roster.subscribe((id) => { if (id === roomId) startTransition(() => bump()); }) : undefined), [roster, roomId]);
  const core = snap?.members;
  const members = useMemo(() => {
    const rows = lite ? roster.rows(roomId) : null;
    return rows ? mergeById(core || [], rows) : core || [];
  }, [lite, roster, roomId, core, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef(core);
  latest.current = core;
  const want = useCallback(() => { if (roster) roster.want(roomId).catch(() => {}); }, [roster, roomId]);
  // 큰 방을 열면 한 번 받기 시작해요(Mac·폰 같은 때: 본문 이름 칠하기·@ 목록이 처음부터 같게). 실패·다시 연결 뒤에는 입력칸 초점·@·구성원 칸이 이어 받아요.
  useEffect(() => { if (lite) want(); }, [lite, want]);
  const wait = useCallback(async () => {
    if (!roster) return latest.current || [];
    await roster.wait(roomId, ROSTER_WAIT_MS);
    const rows = roster.rows(roomId);
    return rows ? mergeById(latest.current || [], rows) : latest.current || [];
  }, [roster, roomId]);
  const done = lite ? roster.done(roomId) : true;
  const full = lite ? roster.full(roomId) : true; // 한 번이라도 끝까지 받은 명단(다시 연결 뒤 다시 받는 동안에도 참)
  const total = Number.isSafeInteger(snap?.membersTotal) ? snap.membersTotal : (core || []).length;
  return { members, lite, done, full, total, want: lite ? want : null, wait: lite ? wait : null };
}

/** 구성원 칸 한 쪽의 사람 수(서버 GET /api/rooms/:id/members?limit= 최대 200) */
export const MEMBER_PAGE = 200;
export const memberPagePath = (roomId, cursor = null) => `/api/rooms/${roomId}/members?limit=${MEMBER_PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

/**
 * 구성원 칸(Mac 채널 정보·폰 채널 정보)의 구성원 쪽 받기: 핵심 구성원만 받은 방(on)에서만 써요(작은 방·옛 서버는 snap.members 그대로).
 * 줄은 서버 순서(들어온 순)이고, 첫 쪽은 칸이 켜질 때 받아요. 다음 쪽은 화면이 끝에서 한 화면 앞까지 내렸을 때만 more()(한 번에 하나, 접속자·방 목록과 같은 규칙).
 * 실패하면 스스로 다시 받지 않아요(rows 끝 한 줄 MoreRow → more()). member.changed 는 받은 범위만 고쳐요(들어온 사람은 끝까지 받았을 때 끝에).
 */
// 구성원 칸 순서(서버 쪽 순서와 같음): 들어온 시각, 같으면 번호. 들어온 시각을 모르는 줄(사건으로 막 들어온 사람)은 맨 뒤.
const LAST = '\uffff';
export const memberOrder = (a, b) => {
  const x = a.joinedAt ?? LAST;
  const y = b.joinedAt ?? LAST;
  return x < y ? -1 : x > y ? 1 : a.userId - b.userId;
};

export function useMemberPages(roomId, on, request) {
  const [, bump] = useReducer((n) => n + 1, 0);
  const latest = useRef(request);
  latest.current = request;
  // 정렬 목록(cmp)으로 받아요: 다시 연결 뒤 첫 쪽부터 다시 받아도 받아 둔 뒤쪽 줄은 다음 쪽이 올 때까지 남고, 쪽마다 그사이 나간 사람을 빼요(pager.js).
  const pager = useMemo(() => (on ? createPager({
    fetchPage: (cursor) => latest.current(memberPagePath(roomId, cursor)).then(keepPeople).then((r) => ({ items: r?.members || [], next: r?.next || null, hasMore: !!r?.hasMore })),
    idOf: (m) => m.userId,
    cmp: memberOrder,
    onChange: () => bump(),
  }) : null), [on, roomId]);
  useEffect(() => { if (pager && !pager.started && !pager.loading) pager.more(); }, [pager]);
  useEffect(() => (pager ? onRoomMemberEvent((id, member, left) => {
    if (id !== roomId) return;
    if (left) { pager.remove(member.userId); return; }
    // 사건의 줄에는 들어온 시각이 없어요: 받아 둔 사람이면 그 자리를 지키고, 새로 들어온 사람은 끝(끝까지 받았을 때만 보이고, 아니면 내려 받을 때 나와요)
    const old = pager.items.find((x) => x.userId === member.userId);
    pager.upsert(old ? { ...member, joinedAt: old.joinedAt } : member);
  }) : undefined), [pager, roomId]);
  useEffect(() => {
    if (!pager) return undefined;
    reconnectListeners.add(onReconnect);
    return () => reconnectListeners.delete(onReconnect);
    function onReconnect() { if (pager.started) pager.reset(); }
  }, [pager]);
  if (!pager) return null;
  return {
    rows: pager.items,
    started: pager.started,
    done: pager.done,
    loading: pager.loading,
    failed: !!pager.error && !pager.loading,
    error: pager.error || null,
    more: () => (pager.done || pager.loading ? null : pager.more()), // 그 쪽이 끝나면 풀리는 Promise
  };
}
