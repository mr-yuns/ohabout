// 현재 접속자: 지금 워크스페이스의 구성원 목록과 접속 수·전체 수를 정하는 규칙(Mac 막대 OnlineButton·폰 홈 접속자 줄 공용, 시험: test/onlineCount.test.mjs).
// - 목록은 지금 워크스페이스의 구성원 모두예요(전체 워크스페이스는 내가 속한 모든 워크스페이스의 구성원). 서버 /api/online?members=1 하나에서 받아요.
//   서버가 숨긴 계정(directory_hidden)을 이 목록에서 이미 빼므로(본인에게는 본인이 보임), 숨긴 사람은 목록·접속 수·전체 수 어디에도 들지 않아요.
//   예전 Mac 숫자는 워크스페이스 구성원(memberIds) ∩ 접속 표시(presence=1) − hiddenIds 로 셌는데, hiddenIds 는 그 계정을 관리하는 사람에게만 채워져
//   일반 구성원 화면에서는 숨긴 계정까지 세서 막대 '현재 접속자 5명', 목록 '접속 중 4명'이 달랐어요.
// - 접속 수 = 목록에서 접속 중(online)인 사람 수. 막대 배지·폰 홈 줄·목록 머리가 모두 이 값이에요.
// - 받은 뒤에는 접속 사건(presence)으로 목록 안 사람의 접속 여부만 고쳐요(사건마다 목록을 다시 받지 않음). 목록에 없는 사람의 사건은
//   숨긴 계정이거나 다른 워크스페이스 사람이라 무시하고, 아직 모르는 사람(방금 들어온 구성원)일 때만 목록을 다시 받아요.
// - 연결돼 있으면 나는 늘 접속 중이라 맨 위에 둬요(서버 목록에 빠져 있어도 넣음).
// - 방 구성원의 초록 점(presence=1 전체 집합)은 이 규칙과 상관없이 그대로예요.
// 폰도 @app/lib/onlineCount.js 로 그대로 써요. 그래서 window·room 같은 Electron 전용 값은 쓰지 않고 api 를 인자로 받아요.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { knowsMember } from './spaces.js';

/** 사건을 잠깐 모아 한 번만 다시 받는 시간(ms). 서버를 다시 켜 모두가 한꺼번에 붙을 때 요청이 넘치지 않게 해요. */
export const ONLINE_WAIT_MS = 500;

/** 지금 워크스페이스의 구성원 목록 주소(접속 여부 포함). 전체 워크스페이스는 내가 속한 모든 워크스페이스(채널을 모두 함께 보여 주므로). */
export const onlinePath = (space) => (space?.isDefault ? '/api/online?all=1&members=1' : space?.id ? `/api/online?spaceId=${space.id}&members=1` : '/api/online?members=1');

/** 받은 목록이 어느 워크스페이스의 것인지 가리는 값(워크스페이스를 고르기 전이면 ''). */
export const onlineKey = (space) => (space ? (space.isDefault ? 'all' : `s:${space.id}`) : '');

/**
 * 서버 응답을 사람 목록으로. members=1 을 모르는 옛 서버는 접속 중인 사람만 주므로(members 표시 없음) 모두 접속 중으로 봐요.
 * @returns {{ people: Array<object>, legacy: boolean }}
 */
export function readOnline(r) {
  const users = Array.isArray(r?.users) ? r.users : [];
  if (r?.members === true) return { people: users.map((u) => ({ ...u, online: !!u.online })), legacy: false };
  return { people: users.map((u) => ({ ...u, online: true })), legacy: true };
}

const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ko');

/**
 * 보일 줄: 나 → 접속 중 → 접속 안 함, 묶음 안에서는 이름순. people 이 아직 없으면 null.
 * me 를 주면(연결돼 있을 때만) 나는 늘 접속 중이고, 서버 목록에 빠져 있어도 맨 위에 넣어요.
 */
export function onlineRows(people, me = null) {
  if (!Array.isArray(people)) return null;
  const meId = me?.id ?? null;
  const mine = meId == null ? null : people.find((u) => u.id === meId);
  const self = meId == null ? null
    : { ...(mine || { id: me.id, name: me.name, title: me.title, email: me.email, statusText: me.statusText, tone: me.tone, photoV: me.photoV }), online: true };
  const rest = people.filter((u) => u.id !== meId);
  const on = rest.filter((u) => u.online).sort(byName);
  const off = rest.filter((u) => !u.online).sort(byName);
  return [...(self ? [self] : []), ...on, ...off];
}

/** 접속 수·전체 수(목록 머리와 막대 배지가 같은 값을 씀). */
export function onlineCounts(rows) {
  const list = rows || [];
  return { online: list.filter((u) => u.online).length, total: list.length };
}

/**
 * 이 사람의 사건이 지금 워크스페이스와 상관있을 수 있는지. 전체 워크스페이스는 사건이 오는 사람(워크스페이스를 함께 쓰는 사람) 모두,
 * 팀 워크스페이스는 그 구성원이거나 아직 모르는 사람(방금 들어온 사람: 구성원 목록이 낡았을 수 있음)일 때만.
 */
export function presenceTouches(space, spaces, userId) {
  if (!space || space.isDefault) return true;
  return (space.memberIds || []).includes(userId) || !knowsMember(spaces, userId);
}

/**
 * 공간 바뀜 알림(spaces.changed)이 지금 보는 범위와 상관있는지. 전체 워크스페이스는 내 워크스페이스 가운데 하나일 때,
 * 팀 워크스페이스는 그 워크스페이스일 때만. 사건에 spaceId 가 없으면(옛 서버·내 계정 범위가 바뀜) 늘 상관있다고 봐요.
 * 새로 들어간 워크스페이스는 아직 내 목록에 없어 여기서 빠지지만, 내 워크스페이스 목록이 바뀌면 set 이 다시 받아요(전체 보기).
 */
export function spacesEventTouches(space, spaces, spaceId) {
  if (spaceId == null || !space) return true;
  if (space.isDefault) return (spaces || []).some((s) => s.id === spaceId);
  return space.id === spaceId;
}

/** 받기에 실패했을 때 다시 받는 간격(ms): 점점 늘리고, 이 횟수만큼 실패하면 멈춰요(다시 연결·워크스페이스 바꿈·알림이 오면 다시 받음). */
export const ONLINE_RETRY_MS = [2000, 5000, 15000, 30000, 60000];

/**
 * 구성원·접속 목록 받기(화면 없이 시험할 수 있게 따로 둠). onChange({ key, people, legacy }) 로 새 목록을 알려요(legacy: members=1 을 모르는 옛 서버).
 * - set({ space, spaces, ready }): 워크스페이스가 바뀌면 바로 다시 받아요. ready 가 아니면(끊김·화면이 뒤에 있음) 받지 않고 기억해 뒀다가 ready 가 되면 받아요.
 * - presence(userId, online): 목록 안 사람이면 접속 여부만 바로 고쳐요. 모르는 사람이 접속하면(방금 들어온 구성원) 잠깐 모아 다시 받아요.
 *   받는 중에 온 사건은 받은 목록 위에 다시 얹어요(늦게 온 목록이 방금 바뀐 접속 여부를 덮지 않게).
 * - refresh(): 다시 연결·워크스페이스 바뀜 알림. wait 동안 모아 한 번만 받아요.
 * - 받는 동안·실패하면 지난 목록을 그대로 둬요(숫자가 0 으로 깜빡이지 않게). 받는 중에 또 받을 일이 생기면 끝난 뒤 한 번 더 받아요.
 * - 받는 사이 워크스페이스를 바꿨으면 늦게 온 옛 목록은 버려요.
 * - 받기에 실패하면 retry 간격(점점 길게)으로 다시 받고, 다 쓰면 멈춰요. 성공하거나 워크스페이스를 바꾸면 처음 간격부터 다시 세요.
 * - spacesChanged(spaceId): 공간 바뀜 알림이 지금 보는 범위면 잠깐 모아 다시 받아요(spacesEventTouches).
 * - 전체 워크스페이스를 보는 동안 내 워크스페이스 목록(번호)이 바뀌면(새로 들어감·빠짐) 다시 받아요.
 */
const spaceSig = (spaces) => (spaces || []).map((s) => s.id).sort((a, b) => a - b).join(',');
export function createOnlineFeed({ api, onChange = () => {}, wait = ONLINE_WAIT_MS, retry = ONLINE_RETRY_MS } = {}) {
  let ctx = { space: null, spaces: [], ready: false, key: '', sig: '' };
  let data = { key: '', people: null, legacy: false };
  let legacy = false;
  let timer = null;
  let busy = false;
  let again = false;
  let dirty = true;
  let dead = false;
  let heard = new Map(); // 받는 동안 온 접속 사건(userId → online)
  let fails = 0; // 이어서 실패한 수(다시 받기 간격을 고름)
  let retrying = false; // 지금 걸린 timer 가 실패 뒤 다시 받기인지(다른 일로 받을 때는 긴 간격을 기다리지 않게)
  const clear = () => { if (timer) clearTimeout(timer); timer = null; retrying = false; };
  const publish = (next) => { data = next; onChange(next); };
  const schedule = () => {
    if (dead) return;
    if (!ctx.ready) { dirty = true; return; }
    if (retrying) clear();
    if (!timer) timer = setTimeout(run, wait);
  };
  const run = () => {
    clear();
    if (dead) return;
    if (!ctx.ready || !ctx.key) { dirty = true; return; }
    if (busy) { again = true; return; }
    busy = true;
    dirty = false;
    heard = new Map();
    const key = ctx.key;
    const path = onlinePath(ctx.space);
    let asked;
    try { asked = Promise.resolve(api('GET', path)); } catch (e) { asked = Promise.reject(e); }
    asked
      .then((r) => {
        if (dead || key !== ctx.key) return;
        const read = readOnline(r);
        legacy = read.legacy;
        const people = read.people.map((u) => (heard.has(u.id) ? { ...u, online: heard.get(u.id) } : u));
        fails = 0;
        publish({ key, people, legacy });
      }, () => {
        if (dead || key !== ctx.key) return;
        dirty = true;
        // 몇 초 뒤 다시(점점 길게, 횟수 한도). 그 사이 다른 일로 받기가 잡혀 있으면 그쪽을 따라요.
        const ms = retry[fails];
        fails += 1;
        if (ms != null && !timer) { timer = setTimeout(run, ms); retrying = true; }
      })
      .finally(() => {
        busy = false;
        if (again && !dead) { again = false; run(); }
      });
  };
  return {
    set({ space = null, spaces = [], ready = false } = {}) {
      const key = onlineKey(space);
      const sig = spaceSig(spaces);
      if (key !== ctx.key) { dirty = true; fails = 0; clear(); }
      else if (key === 'all' && ctx.sig && sig !== ctx.sig) dirty = true;
      ctx = { space, spaces: spaces || [], ready: !!ready, key, sig };
      if (ctx.ready && dirty && (!timer || retrying)) run();
    },
    presence(userId, online) {
      if (dead || userId == null) return;
      const on = !!online;
      if (busy) heard.set(userId, on);
      const people = data.key === ctx.key ? data.people : null;
      // 옛 서버는 접속 중인 사람만 주므로 목록을 다시 받아야 맞아요.
      if (legacy) { if (presenceTouches(ctx.space, ctx.spaces, userId)) schedule(); return; }
      const at = people ? people.findIndex((u) => u.id === userId) : -1;
      if (at >= 0) {
        if (people[at].online !== on) publish({ ...data, people: people.map((u, i) => (i === at ? { ...u, online: on } : u)) });
        return;
      }
      // 목록에 없는 사람: 숨긴 계정·다른 워크스페이스 사람이면 무시, 아직 모르는 사람이 접속했으면 새 구성원일 수 있어 다시 받아요.
      if (on && !knowsMember(ctx.spaces, userId) && presenceTouches(ctx.space, ctx.spaces, userId)) schedule();
    },
    // 다시 연결·당겨서 새로 고침은 새 시도예요: 다시 받기 횟수를 처음부터 세요(한도를 다 쓴 뒤에도 다시 실패하면 또 다시 받게).
    refresh() { fails = 0; schedule(); },
    spacesChanged(spaceId) { if (spacesEventTouches(ctx.space, ctx.spaces, spaceId)) schedule(); },
    stop() { dead = true; clear(); },
  };
}

/**
 * 화면용 훅: 지금 워크스페이스의 구성원·접속 목록.
 * - rows: 보일 줄(나 → 접속 중 → 접속 안 함), 아직 받지 못했으면 null. 워크스페이스를 막 바꿨으면 받을 때까지 지난 워크스페이스의 줄이에요(fresh 가 false).
 * - online·total: 접속 수·전체 수(받기 전이거나 워크스페이스를 막 바꿔 아직 받지 못했으면 null).
 * - presence·refresh·spacesChanged 는 늘 같은 함수예요(사건 처리기에 그대로 넘겨요).
 * me 는 연결돼 있을 때만 넘겨요(나는 늘 접속 중으로 셈). account(내 계정 번호)가 바뀌면(로그아웃·계정 전환) 지난 계정의 목록을 버리고 새로 받아요.
 */
export function useSpaceOnline({ api, space = null, spaces = [], ready = false, me = null, account = null, wait = ONLINE_WAIT_MS }) {
  const [got, setGot] = useState({ key: '', people: null, legacy: false });
  const apiRef = useRef(api);
  apiRef.current = api;
  const feed = useRef(null);
  useEffect(() => {
    setGot({ key: '', people: null, legacy: false });
    const f = createOnlineFeed({ api: (...args) => apiRef.current(...args), onChange: setGot, wait });
    feed.current = f;
    return () => { f.stop(); if (feed.current === f) feed.current = null; };
  }, [wait, account]);
  useEffect(() => { feed.current?.set({ space, spaces, ready }); }, [space, spaces, ready, wait, account]);
  const presence = useCallback((userId, online) => feed.current?.presence(userId, online), []);
  const refresh = useCallback(() => feed.current?.refresh(), []);
  const spacesChanged = useCallback((spaceId) => feed.current?.spacesChanged(spaceId), []);
  // 내 정보는 줄에 보이는 값만 봐요(내 계정 객체가 다른 일로 새로 만들어져도 줄을 다시 만들지 않게).
  const self = useMemo(() => (me ? { id: me.id, name: me.name, title: me.title, email: me.email, statusText: me.statusText, tone: me.tone, photoV: me.photoV } : null),
    [me?.id, me?.name, me?.title, me?.email, me?.statusText, me?.tone, me?.photoV]);
  const rows = useMemo(() => onlineRows(got.people, self), [got.people, self]);
  const counts = useMemo(() => (rows ? onlineCounts(rows) : null), [rows]);
  // 워크스페이스를 막 바꿨으면 받을 때까지 숫자도 비워요(지난 워크스페이스의 수를 새 워크스페이스 이름 옆에 보이지 않게). 같은 워크스페이스를 다시 받는 동안은 지난 수 그대로.
  const fresh = !!space && got.key === onlineKey(space);
  // legacy: members=1 을 모르는 옛 서버라 목록이 접속 중인 사람만이에요(전체 수를 모름: 머리는 예전 '접속 중 N명').
  return { rows, online: fresh ? counts?.online ?? null : null, total: fresh ? counts?.total ?? null : null, fresh, legacy: fresh && !!got.legacy, presence, refresh, spacesChanged };
}
