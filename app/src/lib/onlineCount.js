// 현재 접속자: 지금 워크스페이스의 구성원 목록과 접속 수·전체 수를 정하는 규칙(Mac 막대 OnlineButton·폰 접속자 수·시트·다이렉트 메시지 줄의 점 공용, 시험: test/onlineCount.test.mjs).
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
import { cardName, cardTitle } from '../../core/myName.mjs';
import { knowsMember } from './spaces.js';
import { createPager } from './pager.js';
import { filterPeople } from './people.js';
import { keepPeople } from './profiles.js';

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

/**
 * 접속 알림에 실린 이름 가운데 지금 보는 목록에 맞는 것(서버 GET /api/online 이 줄마다 고르는 이름과 같게).
 * name 은 서버가 아는 관계로 정한 이름(같은 회사이거나 회사 워크스페이스를 함께 쓰면 진짜 이름)이라 회사 워크스페이스와 내 워크스페이스 모두(all=1)에 맞고,
 * 회사 것이 아닌 팀에서는 회사 밖에서 보이는 이름(outName, 둘이 다를 때만 실림)이에요.
 */
export const presenceName = (space, ev) => (space && !space.isDefault && space.companyPlace !== true ? ev?.outName ?? ev?.name : ev?.name) || '';

/** 접속 목록에 넣을 나(서버 목록에 내가 빠졌을 때만 씀): 같은 규칙으로 고른 이름·직함. */
export const selfIn = (space, me) => (space?.companyPlace === true || (space?.isDefault && me.companyPlace === true)
  ? { name: cardName(me), title: cardTitle(me) } : { name: me.name, title: me.title });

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

/** 쪽 하나의 사람 수(설계 6장: 앱 기본 30, 서버 최대 100). `ids=` 로 한 번에 묻는 사람 수의 한도는 100이에요. */
export const ONLINE_PAGE = 30;
const IDS_MAX = 100;

const nameOrder = new Intl.Collator('ko').compare;
/**
 * 쪽으로 받는 서버의 줄 순서(설계 8.1): 나 → 접속 중 → 접속 안 함, 묶음 안은 이름(Intl.Collator('ko')) 다음 번호.
 * 서버 명단과 같은 비교라 받은 줄·실시간으로 옮긴 줄을 같은 자리에 둬요.
 */
export const onlineOrder = (selfId) => {
  const group = (u) => (u.id === selfId ? 0 : u.online ? 1 : 2);
  return (a, b) => group(a) - group(b) || nameOrder(String(a.name || ''), String(b.name || '')) || a.id - b.id;
};

/** 쪽으로 받는 서버의 접속 사건이 지금 범위의 사람인지(설계 H1): 전체 보기는 함께 쓰는 공간이 있으면, 팀 보기는 그 공간이 있으면. 모르면(필드 없음) 받은 줄의 사람만. */
const presenceInScope = (ctx, ev, known) => {
  const ids = Array.isArray(ev?.spaceIds) ? ev.spaceIds : null;
  if (!ids) return known;
  return ctx.key === 'all' ? ids.length > 0 : ids.includes(ctx.space?.id);
};

const onlineUsers = (list) => (Array.isArray(list) ? list.map((u) => ({ ...u, online: !!u.online })) : []);

/**
 * 구성원·접속 목록 받기(화면 없이 시험할 수 있게 따로 둠). onChange(data) 로 새 목록을 알려요.
 * - 쪽으로 받는 서버(응답에 paged): data = { key, people, paged: true, online, selfIn, selfListed, total, hasMore, loadingMore, moreFailed }
 *   people 은 받은 줄(서버 순서), online·total 은 서버가 센 수(online 은 접속 사건으로 고쳐 감, selfIn: 그 수에 내가 들었는지, selfListed: 받은 줄에 내가 있는지).
 *   쪽을 모르는 서버: data = { key, people, legacy, paged: false }(예전처럼 한 번에 모두, legacy: members=1 도 모르는 옛 서버).
 * - set({ space, spaces, ready }): 워크스페이스가 바뀌면 바로 다시 받아요. ready 가 아니면(끊김·화면이 뒤에 있음) 받지 않고 기억해 뒀다가 ready 가 되면 받아요.
 * - presence(userId, online, ev): 받은 줄 안 사람이면 접속 여부를 고쳐요. 쪽 모드에서는 묶음 자리로 옮기고(받은 범위 밖으로 밀리면 빼요),
 *   아직 받지 않은 사람이 접속하면 숫자를 고치고, 사건의 이름으로 받은 범위 안일 때만 그 사람 줄을 `ids=` 로 받아 끼워요(ev.spaceIds·listed 로 범위·숨김을 가려요).
 *   한 번 알게 된 줄(받은 줄·`ids=` 결과, 없으면 없다는 것)은 첫 쪽부터 다시 받을 때까지 기억해 거듭 묻지 않아요.
 *   쪽을 모르는 서버는 예전 규칙이에요: 모르는 사람이 접속하면(방금 들어온 구성원) 잠깐 모아 다시 받아요.
 *   받는 중에 온 사건은 받은 목록 위에 다시 얹어요(늦게 온 목록이 방금 바뀐 접속 여부를 덮지 않게). 쪽 모드 첫 쪽에는 목록에 보이는 범위 안 사람의 사건만 얹어요.
 * - more(): 다음 쪽 하나를 받아요(쪽 모드, 화면이 끝 가까이 스크롤했을 때만 불러요). 받는 중·끝까지 받음·첫 쪽을 받는 중이면 하지 않아요.
 *   실패하면 스스로 다시 받지 않고 moreFailed 를 켜요(화면은 끝에 한 줄, 누르면 more() 로 그 쪽만 다시). 서버가 reset 을 주면 첫 쪽부터 다시 받아요.
 * - refresh(): 다시 연결·당겨서 새로 고침. wait 동안 모아 한 번만 받아요.
 * - spacesChanged(spaceId)·spaceMembers(ev): 공간·구성원 바뀜 알림이 지금 보는 범위면 잠깐 모아 첫 쪽부터 다시 받아요(spacesEventTouches, 설계 8.4 P5 할 일).
 *   팀 보기에서 그 공간을 빠진 사람(ev.left)은 받은 줄에서 바로 빼요.
 * - 다시 받는 동안·실패하면 지난 목록·숫자를 그대로 둬요(숫자가 0 으로 깜빡이지 않게). 쪽 모드는 첫 쪽 뒤에 받아 둔 줄도 다음 쪽을 받을 때까지 남겨요(pager 정렬 목록).
 *   받는 중에 또 받을 일이 생기면 끝난 뒤 한 번 더 받아요. 첫 쪽부터 다시 받으면 받는 중이던 다음 쪽은 버려요.
 * - 받는 사이 워크스페이스를 바꿨으면 늦게 온 옛 목록은 버려요.
 * - 첫 쪽 받기에 실패하면 retry 간격(점점 길게)으로 다시 받고, 다 쓰면 멈춰요. 성공하거나 워크스페이스를 바꾸면 처음 간격부터 다시 세요.
 * - 전체 워크스페이스를 보는 동안 내 워크스페이스 목록(번호)이 바뀌면(새로 들어감·빠짐) 다시 받아요.
 * self: 내 계정 번호(쪽 순서에서 나는 맨 앞).
 */
const spaceSig = (spaces) => (spaces || []).map((s) => s.id).sort((a, b) => a - b).join(',');
export function createOnlineFeed({ api, onChange = () => {}, wait = ONLINE_WAIT_MS, retry = ONLINE_RETRY_MS, self = null, limit = ONLINE_PAGE } = {}) {
  let ctx = { space: null, spaces: [], ready: false, key: '', sig: '' };
  let data = { key: '', people: null, legacy: false, paged: false };
  let mode = ''; // 지금 목록을 받은 서버의 방식: 'paged'(쪽) · 'full'(members=1 한 번에) · 'legacy'(접속 중인 사람만)
  let timer = null;
  let busy = false;
  let again = false;
  let dirty = true;
  let dead = false;
  let heard = new Map(); // 받는 동안 온 접속 사건(userId → { on, ev })
  let fails = 0; // 이어서 실패한 수(다시 받기 간격을 고름)
  let retrying = false; // 지금 걸린 timer 가 실패 뒤 다시 받기인지(다른 일로 받을 때는 긴 간격을 기다리지 않게)
  // 쪽 모드
  let pager = null; // 지금 범위(pagerKey)의 쪽 받기
  let pagerKey = '';
  let onlineSet = new Set(); // 범위 안 목록에 보이는 접속 중인 사람(첫 쪽의 onlineIds + 접속 사건)
  let total = 0;
  let moreFailed = false;
  let asking = new Set(); // 줄을 `ids=` 로 받을 사람(아직 받지 않은 사람이 접속함)
  let askTimer = null;
  let rowsOf = new Map(); // 이번 차례에 알게 된 사람 줄(userId → 줄, `ids=` 로 물었는데 없으면 null). 자리 비움·돌아옴이 오가도 거듭 묻지 않게요.
  let runs = 0; // 첫 쪽부터 다시 받은 횟수(그 앞에 부른 다음 쪽의 늦은 결과를 버려요)
  const order = onlineOrder(self);
  const clear = () => { if (timer) clearTimeout(timer); timer = null; retrying = false; };
  const publish = (next) => { data = next; onChange(next); };
  const publishPaged = () => {
    if (dead || mode !== 'paged' || !pager?.started || pagerKey !== ctx.key) return;
    publish({ key: pagerKey, people: pager.items, legacy: false, paged: true, online: onlineSet.size, onlineIds: [...onlineSet], selfIn: onlineSet.has(self),
      selfListed: pager.items.some((u) => u.id === self), total, runs,
      hasMore: !pager.done, loadingMore: pager.loading && !busy, moreFailed });
  };
  const schedule = () => {
    if (dead) return;
    if (!ctx.ready) { dirty = true; return; }
    if (retrying) clear();
    if (!timer) timer = setTimeout(run, wait);
  };
  // 쪽 받기: 첫 쪽(cursor 없음)에 쪽을 모르는 서버면 예전 목록을 그대로 실어 돌려줘요(full).
  const pageOf = (space) => async (cursor) => {
    const base = `${onlinePath(space)}&limit=${limit}`;
    const r = keepPeople(await api('GET', cursor ? `${base}&cursor=${encodeURIComponent(cursor)}` : base));
    if (cursor == null && r?.paged !== true) return { items: [], next: null, hasMore: false, full: readOnline(r) };
    if (r?.reset) throw Object.assign(new Error('reset'), { reset: true });
    return { items: onlineUsers(r?.users), next: r?.next ?? null, hasMore: !!r?.hasMore, late: onlineUsers(r?.late), r };
  };
  // 받기로 정한 쪽의 쪽 밖 값(방식·숫자). 목록 줄은 pager 가 합쳐요. 지금 pager 의 쪽이 아니면(A→B→A 처럼 빨리 바꿔 버린 pager) 쓰지 않아요.
  const onPage = (key, mine) => (page, { fresh }) => {
    if (dead || key !== ctx.key || mine() !== pager) return;
    if (page.full) {
      mode = page.full.legacy ? 'legacy' : 'full';
      const people = page.full.people.map((u) => (heard.has(u.id) ? { ...u, online: heard.get(u.id).on } : u));
      publish({ key, people, legacy: page.full.legacy, paged: false });
      return;
    }
    mode = 'paged';
    if (fresh) {
      const ids = Array.isArray(page.r?.onlineIds) ? page.r.onlineIds : [];
      onlineSet = new Set(ids);
      // 받는 동안 온 사건 가운데 이 목록에 보이는 범위 안 사람만 다시 얹어요(숨긴 계정·다른 공간 사람은 세지 않음).
      for (const [id, { on, ev }] of heard) {
        if (ev?.listed === false || !presenceInScope(ctx, ev, ids.includes(id) || page.items.some((u) => u.id === id))) continue;
        if (on) onlineSet.add(id); else onlineSet.delete(id);
      }
    }
    if (Number.isSafeInteger(page.r?.total)) total = page.r.total;
  };
  const run = () => {
    clear();
    if (dead) return;
    if (!ctx.ready || !ctx.key) { dirty = true; return; }
    if (busy) { again = true; return; }
    busy = true;
    dirty = false;
    heard = new Map();
    rowsOf = new Map();
    runs += 1;
    moreFailed = false;
    const key = ctx.key;
    if (pagerKey !== key || !pager) {
      pagerKey = key;
      const made = createPager({ fetchPage: pageOf(ctx.space), cmp: order, onPage: onPage(key, () => made), onChange: publishPaged });
      pager = made;
    }
    const p = pager;
    p.reset()
      .then((ok) => {
        if (dead || key !== ctx.key) return;
        if (ok) { fails = 0; return; }
        if (!p.error) return;
        dirty = true;
        // 몇 초 뒤 다시(점점 길게, 횟수 한도). 그 사이 다른 일로 받기가 잡혀 있으면 그쪽을 따라요.
        const ms = retry[fails];
        fails += 1;
        if (ms != null && !timer) { timer = setTimeout(run, ms); retrying = true; }
      })
      .finally(() => {
        busy = false;
        publishPaged();
        if (again && !dead) { again = false; run(); }
      });
  };
  // 아직 받지 않은 사람이 접속: 그 사람 줄을 잠깐 모아 `ids=` 로 받아, 받은 범위 안이면 정렬 자리에 끼워요(pager.upsert).
  const flushAsk = () => {
    askTimer = null;
    if (dead || mode !== 'paged' || !pager || !ctx.ready) { asking = new Set(); return; }
    const ids = [...asking].slice(0, IDS_MAX);
    asking = new Set([...asking].slice(IDS_MAX));
    if (asking.size) askTimer = setTimeout(flushAsk, wait);
    const p = pager;
    const key = ctx.key;
    const at = runs; // 물은 차례: 그사이 첫 쪽부터 다시 받았으면 결과를 새 차례의 기억(rowsOf)에 쓰지 않아요
    let asked;
    try { asked = Promise.resolve(api('GET', `${onlinePath(ctx.space)}&ids=${ids.join(',')}`)); } catch (e) { asked = Promise.reject(e); }
    asked.then((r) => {
      if (dead || p !== pager || key !== ctx.key) return;
      const got = new Map(onlineUsers(keepPeople(r)?.users).map((u) => [u.id, u]));
      // 없으면 이 범위에서 보이지 않는 사람: 다시 묻지 않아요. 지난 차례의 물음이면 '없음'이 낡았을 수 있어(구성원 바뀜 등) 기억하지 않아요.
      if (at === runs) for (const id of ids) rowsOf.set(id, got.get(id) || null);
      for (const u of got.values()) {
        if (onlineSet.has(u.id) && !p.items.some((x) => x.id === u.id)) p.upsert({ ...u, online: true });
      }
    }, () => {}); // 받지 못하면 다음 쪽(late)이나 다시 받을 때 나와요
  };
  const askRow = (userId) => {
    asking.add(userId);
    if (!askTimer) askTimer = setTimeout(flushAsk, wait);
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
    presence(userId, online, ev = null) {
      if (dead || userId == null) return;
      const on = !!online;
      if (mode === 'paged' && pagerKey === ctx.key && pager) {
        if (ev?.listed === false) return; // 목록에 보이지 않는 사람(숨긴 계정)
        const row = pager.items.find((u) => u.id === userId);
        if (!presenceInScope(ctx, ev, !!row)) return;
        if (busy) heard.set(userId, { on, ev });
        const had = onlineSet.has(userId);
        if (on) onlineSet.add(userId); else onlineSet.delete(userId);
        if (row) rowsOf.set(userId, row);
        if (row && row.online !== on) pager.upsert({ ...row, online: on }); // 묶음을 옮겨요(받은 범위 밖으로 밀리면 빠짐)
        else if (had !== on) publishPaged();
        if (!row && on && !had) {
          // 아직 받지 않은 사람이 접속: 이미 아는 줄이면 그 줄로 끼우고, 모르면 이름으로 받은 범위 안일 때만 `ids=` 로 물어요(범위 밖이면 내려 받을 때 나와요).
          const known = rowsOf.get(userId);
          const evName = presenceName(ctx.space, ev);
          if (known) pager.upsert({ ...known, ...(evName ? { name: evName } : {}), online: true });
          else if (known === undefined && (!evName || pager.inRange({ id: userId, name: evName, online: true }))) askRow(userId);
        }
        return;
      }
      if (busy) heard.set(userId, { on, ev });
      const people = data.key === ctx.key ? data.people : null;
      // 옛 서버는 접속 중인 사람만 주므로 목록을 다시 받아야 맞아요.
      if (mode === 'legacy') { if (presenceTouches(ctx.space, ctx.spaces, userId)) schedule(); return; }
      const at = people ? people.findIndex((u) => u.id === userId) : -1;
      if (at >= 0) {
        if (people[at].online !== on) publish({ ...data, people: people.map((u, i) => (i === at ? { ...u, online: on } : u)) });
        return;
      }
      // 목록에 없는 사람: 숨긴 계정·다른 워크스페이스 사람이면 무시, 아직 모르는 사람이 접속했으면 새 구성원일 수 있어 다시 받아요.
      if (on && !knowsMember(ctx.spaces, userId) && presenceTouches(ctx.space, ctx.spaces, userId)) schedule();
    },
    more() {
      if (dead || mode !== 'paged' || busy || !pager || pagerKey !== ctx.key || !ctx.ready || pager.loading || pager.done) return false;
      moreFailed = false;
      const p = pager;
      const at = runs;
      return p.more().then((ok) => {
        // 그사이 첫 쪽부터 다시 받기 시작했으면 이 결과는 버려요(다시 받기가 실패해도 끝의 실패 표시와 재시도 타이머가 함께 뜨지 않게).
        if (ok || dead || p !== pager || at !== runs || !p.error) return;
        if (p.error.reset) { run(); return; } // 서버가 첫 쪽부터 다시 받으라고 함(받아 둔 줄·숫자는 그대로 두고 합쳐요)
        moreFailed = true;
        publishPaged();
      });
    },
    // 찾기: 아직 받지 않은 쪽의 사람도 찾게 서버에 물어요(q=). q 를 모르는 옛 서버가 준 전체 목록도 같은 규칙으로 걸러요.
    async search(text) { return filterPeople(readOnline(keepPeople(await api('GET', `${onlinePath(ctx.space)}&q=${encodeURIComponent(text)}`))).people, text); },
    // 다시 연결·당겨서 새로 고침은 새 시도예요: 다시 받기 횟수를 처음부터 세요(한도를 다 쓴 뒤에도 다시 실패하면 또 다시 받게).
    refresh() { fails = 0; schedule(); },
    spacesChanged(spaceId) { if (spacesEventTouches(ctx.space, ctx.spaces, spaceId)) schedule(); },
    spaceMembers(ev) {
      if (dead || !ev || !spacesEventTouches(ctx.space, ctx.spaces, ev.spaceId)) return;
      if (mode === 'paged' && pager && pagerKey === ctx.key && ctx.key === `s:${ev.spaceId}` && Array.isArray(ev.left)) {
        for (const id of ev.left) { onlineSet.delete(id); pager.remove(id); }
        publishPaged();
      }
      schedule();
    },
    stop() { dead = true; clear(); if (askTimer) clearTimeout(askTimer); askTimer = null; },
  };
}

/**
 * 화면용 훅: 지금 워크스페이스의 구성원·접속 목록.
 * - rows: 보일 줄(나 → 접속 중 → 접속 안 함), 아직 받지 못했으면 null. 워크스페이스를 막 바꿨으면 받을 때까지 지난 워크스페이스의 줄이에요(fresh 가 false).
 * - online·total: 접속 수·전체 수(받기 전이거나 워크스페이스를 막 바꿔 아직 받지 못했으면 null).
 * - presence·refresh·spacesChanged·spaceMembers·more 는 늘 같은 함수예요(사건 처리기·화면에 그대로 넘겨요).
 * - 쪽으로 받는 서버면 online·total 은 서버가 센 수(접속 사건으로 고쳐 감)이고, hasMore·loadingMore·moreFailed 로 목록 끝 상태를 알려요
 *   (화면은 끝 가까이 스크롤할 때만 more(), moreFailed 면 끝에 한 줄, 누르면 more()). 쪽을 모르는 서버는 예전처럼 받은 줄로 세요.
 * me 는 연결돼 있을 때만 넘겨요(나는 늘 접속 중으로 셈). account(내 계정 번호)가 바뀌면(로그아웃·계정 전환) 지난 계정의 목록을 버리고 새로 받아요.
 */
export function useSpaceOnline({ api, space = null, spaces = [], ready = false, me = null, account = null, wait = ONLINE_WAIT_MS }) {
  const [got, setGot] = useState({ key: '', people: null, legacy: false });
  const apiRef = useRef(api);
  apiRef.current = api;
  const feed = useRef(null);
  useEffect(() => {
    setGot({ key: '', people: null, legacy: false });
    const f = createOnlineFeed({ api: (...args) => apiRef.current(...args), onChange: setGot, wait, self: account });
    feed.current = f;
    return () => { f.stop(); if (feed.current === f) feed.current = null; };
  }, [wait, account]);
  useEffect(() => { feed.current?.set({ space, spaces, ready }); }, [space, spaces, ready, wait, account]);
  const presence = useCallback((userId, online, ev) => feed.current?.presence(userId, online, ev), []);
  const refresh = useCallback(() => feed.current?.refresh(), []);
  const spacesChanged = useCallback((spaceId) => feed.current?.spacesChanged(spaceId), []);
  const spaceMembers = useCallback((ev) => feed.current?.spaceMembers(ev), []);
  const more = useCallback(() => feed.current?.more() ?? false, []);
  const search = useCallback(async (text) => await feed.current?.search(text) ?? [], []);
  // 내 정보는 줄에 보이는 값만 봐요(내 계정 객체가 다른 일로 새로 만들어져도 줄을 다시 만들지 않게).
  const self = useMemo(() => (me ? { id: me.id, ...selfIn(space, me), email: me.email, statusText: me.statusText, tone: me.tone, photoV: me.photoV } : null),
    [me?.id, me?.name, me?.title, me?.realName, me?.realTitle, me?.open, me?.companyPlace, space?.isDefault, space?.companyPlace, me?.email, me?.statusText, me?.tone, me?.photoV]);
  const rows = useMemo(() => onlineRows(got.people, self), [got.people, self]);
  // 쪽 모드: 서버가 센 수(나는 연결돼 있으면 늘 접속 중). 내가 이 범위 목록에 없으면(onlineRows 가 맨 위에 넣음) 전체 수에도 나를 더해요
  // (접속 수가 전체 수를 넘지 않게, 예전 한 번에 받는 목록과 같은 셈). 쪽을 모르는 서버: 받은 줄로 세요.
  const counts = useMemo(() => (!rows ? null : got.paged
    ? { online: got.online + (self && !got.selfIn ? 1 : 0), total: got.total + (self && !got.selfListed ? 1 : 0) }
    : onlineCounts(rows)),
  [rows, got.paged, got.online, got.selfIn, got.selfListed, got.total, self]);
  // 워크스페이스를 막 바꿨으면 받을 때까지 숫자도 비워요(지난 워크스페이스의 수를 새 워크스페이스 이름 옆에 보이지 않게). 같은 워크스페이스를 다시 받는 동안은 지난 수 그대로.
  const fresh = !!space && got.key === onlineKey(space);
  // 지금 접속 중인 사람 번호: 쪽 모드에서는 아직 받지 않은 줄의 사람도 들어 있어요(폰 다이렉트 메시지 목록의 점)
  const onlineIds = useMemo(() => new Set(got.onlineIds || (got.people || []).filter((u) => u.online).map((u) => u.id)), [got.onlineIds, got.people]);
  // legacy: members=1 을 모르는 옛 서버라 목록이 접속 중인 사람만이에요(전체 수를 모름: 머리는 예전 '접속 중 N명').
  const paged = fresh && !!got.paged;
  return { rows, onlineIds, online: fresh ? counts?.online ?? null : null, total: fresh ? counts?.total ?? null : null, fresh, legacy: fresh && !!got.legacy,
    paged, hasMore: paged && !!got.hasMore, loadingMore: paged && !!got.loadingMore, moreFailed: paged && !!got.moreFailed,
    runs: got.runs || 0, presence, refresh, spacesChanged, spaceMembers, more, search };
}

const NOT_FOUND_YET = { key: '', users: [], failed: false };
const FIND_WAIT_MS = 280; // 사람 고르기의 찾기와 같게
/**
 * 접속자 목록에서 찾기(Mac 막대 창·폰 시트가 같이 씀): 이름·직함·이메일.
 * 다 받은 목록이면 받은 줄에서 바로 거르고, 남은 쪽이 있으면 서버에도 물어요(답이 올 때까지는 받은 줄 가운데 맞는 사람을 먼저 보여요).
 * 접속 점은 서버가 찾은 줄에도 지금 접속 목록(onlineIds)으로 그려요. scope: 워크스페이스가 바뀌면 다시 찾게 하는 값, ready: 연결돼 있음.
 * runs: 목록을 첫 쪽부터 다시 받은 횟수. 구성원·이름이 바뀌어 다시 받으면 찾은 줄도 다시 물어요(그동안 지난 줄은 그대로).
 * @returns {{ text: string, rows: Array<object>|null, loading: boolean, failed: boolean, retry: () => Promise<void> }}
 */
export function useOnlineFind({ rows, hasMore = false, onlineIds, search, query = '', scope = null, runs = 0, ready = true, meId = null }) {
  const text = query.trim();
  const ask = !!text && hasMore;
  const key = `${meId}:${scope}:${text}`;
  const [got, setGot] = useState(NOT_FOUND_YET);
  const turn = useRef(0); // 찾는 말이 바뀌면 늦게 온 답을 버려요
  const run = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const users = await search(text);
      if (mine === turn.current) setGot({ key, users, failed: false });
    } catch { if (mine === turn.current) setGot((last) => ({ key, users: last.key === key ? last.users : [], failed: true })); }
  }, [search, text, key]);
  useEffect(() => {
    if (!ask || !ready) return undefined;
    const timer = setTimeout(run, FIND_WAIT_MS);
    return () => { turn.current += 1; clearTimeout(timer); };
  }, [ask, ready, run, runs]);
  useEffect(() => { if (!text) setGot(NOT_FOUND_YET); }, [text]); // 다음에 같은 말을 찾을 때 지난 답이 먼저 보이지 않게
  const answered = got.key === key;
  const shown = useMemo(() => {
    if (!text || !rows) return rows;
    const local = filterPeople(rows, text);
    if (!ask || !answered) return local;
    const known = new Set(local.map((u) => u.id));
    const found = got.users.filter((u) => !known.has(u.id)).map((u) => ({ ...u, online: u.id === meId || onlineIds.has(u.id) }));
    return [...local, ...found].sort(onlineOrder(meId));
  }, [text, rows, ask, answered, got.users, onlineIds, meId]);
  return { text, rows: shown, loading: ask && !answered, failed: ask && answered && got.failed, retry: run };
}
