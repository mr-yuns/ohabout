// 앱 맨 위 안내 띠(components/AppNotice.jsx)와 '불러오지 못한 자리'의 상태. Mac 과 폰 앱이 함께 써요.
// 띠는 서버와 끊겼을 때만 떠요: 단추 없이 "연결하고 있어요" 한 줄(카카오톡처럼). 앱이 스스로 다시 붙고, 붙으면 아래 자리들도 스스로 다시 읽어요.
// 읽기만 실패한 것은 그 자리에서 알려요(LoadFail·FailRow, Mac ui.jsx·폰 parts.jsx). 화면 하나에 알리는 곳 하나, 다시 하는 단추도 하나예요.
// - 실패한 자리는 useFailSpot(다시 읽기) 로 여기 올라요. 다시 붙으면 noteConn 이 모두 다시 읽어요(retryFails). 끊긴 동안 못 받아 빈 자리(LoadFail, 묶음을 통째로 못 받은 FailRow)는 단추 대신 "연결되면 보여 드려요"이고(useConnDown), 다른 내용 옆의 한 줄(later·beside)은 숨어요(useHideDown).
// - 연결은 됐는데 읽기만 실패한 자리는 누르지 않아도 조용히 다시 읽어 봐요(again, 10초 → 30초 → 1분마다). 서버가 돌아왔는데 실패 글이 남아 있지 않게요. 도는 표시도 알림도 없고, 읽었을 때만 화면이 바뀌어요.
// - 당겨서 새로고침(lib/usePullRefresh.js·폰 usePull)의 실패는 내용이 이미 보이는 채라 짧은 알림 줄이고(notePullFail → onPullFail), 같은 간격으로 조용히 다시 읽어요.
// - useScreenFail: 화면 어느 한 곳의 일이 아닌 실패(열쇠 맞추기를 멈춤)만. 띠에 까닭과 글자 단추 [다시 시도] 하나로 알려요. 새 화면은 LoadFail·FailRow 로 알려요.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { t as tNow } from '../../core/i18n/index.mjs';

const fails = new Map(); // key(아무 값) → { retry, again, text, spot, hush, at, tries, timer, missed }
export const AGAIN_MS = [10_000, 30_000, 60_000]; // 조용히 다시 읽는 사이(마지막 값으로 되풀이)
export const LATE_TRIES = 2; // 보이던 것이 그대로 있는 자리(FailRow later)는 스스로 이만큼(40초쯤) 더 읽어 보고도 안 될 때만 말해요(D-24)
const LATE_MS = 50; // 읽어서 자리가 사라질 틈: 글이 번쩍 보였다 사라지지 않게
const subs = new Set();
let seq = 0;
let snap = null;
let snapReady = false;

function emit() {
  snapReady = false;
  for (const fn of subs) fn();
}

/** 조용히 다시 읽기: 읽으면 내리고, 못 읽으면(던지거나 false) 더 뜸하게 되풀이해요. 앱이 뒤에 있거나 끊긴 동안은 읽지 않아요(끊김은 다시 붙을 때 retryFails 가 읽어요).
 * 여러 자리·여러 사람의 창이 같은 때에 몰리지 않게 사이를 조금씩 달리해요(×0.8~1.2). */
function readAgain(key, fail, gap = AGAIN_MS[Math.min(fail.tries, AGAIN_MS.length - 1)]) {
  clearTimeout(fail.timer);
  fail.timer = setTimeout(async () => {
    let ok = false;
    fail.missed = typeof document !== 'undefined' && document.hidden;
    if (up && !fail.missed && fail.again) {
      fail.tries += 1;
      try { ok = (await fail.again()) !== false; } catch { /* 아직 못 읽음 */ }
    }
    if (fails.get(key) !== fail) return; // 그사이 내려감(자리는 읽고 나면 스스로 사라져요)
    if (fail.late && fail.tries >= LATE_TRIES) setTimeout(() => { if (fails.get(key) === fail && fail.late) { const say = fail.late; fail.late = null; say(); } }, LATE_MS);
    if (ok && !fail.spot) clearFail(key);
    else if (fail.again) readAgain(key, fail);
    else fail.timer = 0;
  }, gap * (0.8 + Math.random() * 0.4));
  fail.timer.unref?.();
}

/** 뒤에 있느라 건너뛴 자리를 앱이 앞으로 나오면 기다리지 않고 바로 읽어요. */
function readMissed() {
  if (document.hidden) return;
  let i = 0;
  for (const [key, fail] of fails) if (fail.missed) readAgain(key, fail, SPREAD_MS * i++);
}

/** 실패를 올려요. 같은 key 로 다시 부르면 바꾸고, 조용히 다시 읽던 횟수와 차례는 이어 가요(글이 바뀔 때마다 처음 간격으로 돌아가 자주 읽지 않게).
 * retry: 사람이 누르거나 다시 붙었을 때 다시 읽는 함수, again: 표시 없이 다시 읽는 함수, text: 띠 글(없으면 '새로고침하지 못했어요.'),
 * spot: 제자리에서 알리므로 띠에는 올리지 않음, hush: 알림 줄로 이미 알려 아무 데도 올리지 않음, late: 스스로 읽어 보고도(LATE_TRIES) 안 될 때 한 번 부름(그때까지는 아무 말도 하지 않는 자리). */
export function reportFail(key, { retry = null, again = null, text = '', spot = false, hush = false, late = null } = {}) {
  const had = fails.get(key);
  const was = had?.text;
  const fail = Object.assign(had || { at: (seq += 1), tries: 0, timer: 0, missed: false }, { retry, again, text, spot, hush, late });
  fails.set(key, fail);
  if (again && !fail.timer) readAgain(key, fail);
  if (!had || was !== text) emit();
}

/** 그 실패를 띠에서 내려요(다시 읽어 성공했거나 화면이 사라짐). */
export function clearFail(key) {
  clearTimeout(fails.get(key)?.timer);
  if (fails.delete(key)) emit();
}

/** 지금 띠에 보일 실패(가장 나중에 생긴 것) 또는 null. 제자리에서 알리는 것(spot)과 알림 줄로 알린 것(hush)은 띠에 올리지 않아요. 바뀌지 않는 동안 같은 값을 돌려줘요. */
export function currentFail() {
  if (!snapReady) {
    let last = null;
    let count = 0;
    for (const f of fails.values()) if (!f.spot && !f.hush) { count += 1; if (!last || f.at > last.at) last = f; }
    snap = last ? { text: last.text, count } : null;
    snapReady = true;
  }
  return snap;
}

export function subscribeFails(fn) {
  subs.add(fn);
  return () => { subs.delete(fn); };
}

// 여러 자리가 한꺼번에 다시 읽을 때: 첫 자리는 바로, 나머지는 조금씩 사이를 두고 읽어요(창·사람마다 다르게 흩뜨려 서버에 몰리지 않게).
const SPREAD_MS = 150;
const SPREAD_MAX_MS = 1200;

/** 실패한 것을 모두 다시 읽어요(다시 붙었을 때·띠의 [다시 시도]). 기다리는 사이 사라진 자리는 건너뛰어요. 모두 끝나면 풀리는 Promise. */
export function retryFails(random = Math.random) {
  const run = (key) => fails.get(key)?.retry?.();
  const keys = [...fails].filter(([, f]) => typeof f.retry === 'function').map(([key]) => key);
  return Promise.allSettled(keys.map((key, i) => {
    if (i) return new Promise((done) => setTimeout(done, Math.min(SPREAD_MAX_MS, SPREAD_MS * i) * (0.5 + random()))).then(() => run(key));
    try { return Promise.resolve(run(key)); } catch (err) { return Promise.reject(err); }
  }));
}

/** 시험용: 모두 비워요. */
export function resetFails() {
  for (const f of fails.values()) clearTimeout(f.timer);
  fails.clear();
  up = true; live = true; turn += 1; pullAt = 0; reconnect = null; limitedAt = -Infinity;
  setDown(false);
  emit();
}

// ---------- 끊김: 실패한 자리들이 함께 보는 값
const BACK_MAX_MS = 5000; // 다시 붙은 뒤 이만큼 안에 다시 읽지 못하면 단추를 돌려줘요
let up = true;
let down = false;
let turn = 0;
const downSubs = new Set();
function setDown(next) {
  if (down === next) return;
  down = next;
  for (const fn of downSubs) fn();
}

let reconnect = null; // 앱이 넘겨 준 다시 붙기(아래로 당기거나 ⌘R 로 새로 읽을 때 붙어 있지 않으면 불러요)
let live = true;
/** 앱이 서버와의 연결을 알려요(로그인 전이면 true). 끊겼다가 다시 붙으면 실패한 자리를 모두 다시 읽고, 다 읽을 때까지 "연결되면 보여 드려요"를 둬서 단추가 잠깐 보였다 사라지지 않게 해요.
 * connected: 읽기가 되는지(다른 기기의 연결이 많아 실시간 연결만 막힌 limited 는 읽기는 되므로 true), socket: 실시간 연결까지 붙어 있는지. */
export function noteConn(connected, reconnectNow = null, socket = connected) {
  reconnect = reconnectNow;
  live = !!socket;
  if (up === !!connected) return;
  up = !!connected;
  turn += 1;
  const mine = turn;
  if (!up) { setDown(true); return; }
  const back = () => { if (mine === turn) setDown(false); };
  if (!fails.size) { back(); return; }
  const cap = setTimeout(back, BACK_MAX_MS);
  retryFails().then(() => { clearTimeout(cap); back(); });
}

const LIMITED_GAP_MS = 30_000; // 다른 기기의 연결이 많아 서버가 막은 동안은 드물게
let limitedAt = -Infinity;
/** 사람이 새로 읽기를 시켰을 때(당기기·⌘R) 끊겨 있으면 기다리지 않고 바로 다시 붙어 봐요. 띠에 단추가 없어도 길이 남아 있게요.
 * 서버가 막은 동안(limited, 읽기는 됨)은 안 쓰는 창을 닫고 온 것일 수 있어 해 보되, 잇달아 당겨도 30초에 한 번만이에요. */
export function reconnectIfDown(now = Date.now()) {
  if (live) return;
  if (up) { if (now - limitedAt < LIMITED_GAP_MS) return; limitedAt = now; }
  reconnect?.();
}

const TOUCH_GAP_MS = 5000; // 만질 때마다 본체를 부르지 않게(그 안에서 더 드물게 하는 것은 core/connection.mjs reconnectNow)

/**
 * 앱이 앞으로 나오면 뒤에 있느라 건너뛴 자리도 바로 읽어요(readMissed).
 * 스스로 다시 붙는 때를 앞당겨요(띠에 단추가 없으니 꼭 함께 써요, Mac·폰 같음).
 * - 인터넷이 돌아오면(online) 다음 차례를 기다리지 않고 바로: networkBack
 * - 붙지 못한 채로 사람이 앱을 만지면(누르기·글쇠) 바로: touch. 오래 끊겨 간격이 길어졌어도 돌아온 사람은 기다리지 않아요.
 *   그래도 못 붙으면 계속 만져도 간격은 늘어나요(core/connection.mjs reconnectNow). 서버가 막은 동안(limited)은 서버가 정한 시간을 기다려요.
 */
export function useAutoReconnect({ networkBack, touch }) {
  const latest = useRef(null);
  latest.current = { networkBack, touch };
  useEffect(() => {
    let at = 0;
    const back = () => { latest.current.networkBack?.(); };
    const touched = () => {
      if (live || up || Date.now() - at < TOUCH_GAP_MS) return;
      at = Date.now();
      latest.current.touch?.();
    };
    window.addEventListener('online', back);
    document.addEventListener('pointerdown', touched, true);
    document.addEventListener('keydown', touched, true);
    document.addEventListener('visibilitychange', readMissed);
    return () => {
      window.removeEventListener('online', back);
      document.removeEventListener('pointerdown', touched, true);
      document.removeEventListener('keydown', touched, true);
      document.removeEventListener('visibilitychange', readMissed);
    };
  }, []);
}

// 당겨서 새로고침이 실패함: 보이던 내용은 그대로라 자리마다 줄을 그리지 않고 짧은 알림 줄 하나로만 알려요(앱이 onPullFail 로 받아 토스트로).
// 끊긴 동안(띠가 알림)과 이미 '불러오지 못했어요'가 보이는 화면에서는 알리지 않고, 여러 칸을 한꺼번에 읽다 실패해도 한 번만 알려요.
const PULL_FAIL_GAP_MS = 1000;
const pullSubs = new Set();
let pullAt = 0;
/** 사람이 보는 화면에 '불러오지 못했어요'가 있는지. 뒤에 깔린 화면(다른 탭·아래 층)의 것은 보이지 않으니 세지 않아요. */
function spotShown() {
  if (![...fails.values()].some((f) => f.spot && !f.late)) return false; // 아직 말하지 않은 자리는 세지 않아요
  const rows = [...(globalThis.document?.querySelectorAll?.('.load-fail, .fail-row') || [])];
  return !rows.length || rows.some((el) => !el.closest('[hidden], [inert], [aria-hidden="true"]'));
}
export function notePullFail(now = Date.now()) {
  if (down || spotShown() || now - pullAt < PULL_FAIL_GAP_MS) return;
  pullAt = now;
  for (const fn of pullSubs) fn();
}
export function onPullFail(fn) {
  pullSubs.add(fn);
  return () => { pullSubs.delete(fn); };
}

/** 지금 끊겨 있는지(실패한 자리가 단추 대신 "연결되면 보여 드려요"를 보일지). */
export function useConnDown() {
  return useSyncExternalStore((fn) => { downSubs.add(fn); return () => { downSubs.delete(fn); }; }, () => down, () => false);
}

/** 불러오지 못한 자리(LoadFail·FailRow)가 화면에 있는 동안 다시 읽는 길을 올려 둬요. 띠에는 뜨지 않고, 다시 붙으면 바로, 붙어 있으면 간격을 두고 조용히 다시 읽어요(readAgain).
 * 돌려주는 값: 지금 말해도 되는지. later(보이던 것이 그대로 있는 자리)면 스스로 읽어 보고도 안 될 때부터 참. off: 다시 읽지 않는 자리(서버와 상관없는 이 Mac 의 파일, 다시 해도 같은 실패). */
export function useFailSpot(retry, off = false, later = false) {
  const latest = useRef(retry);
  latest.current = retry;
  const [told, setTold] = useState(false);
  useEffect(() => {
    if (off) return undefined;
    const k = {};
    const read = () => latest.current?.();
    reportFail(k, { retry: read, again: read, spot: true, late: later ? () => setTold(true) : null });
    return () => { clearFail(k); setTold(false); };
  }, [off, later]);
  return off || !later || told;
}

/** 끊긴 동안(down) 다른 내용 옆의 실패 한 줄(FailRow later·beside)은 숨겨요: 맨 위 띠가 이미 알리고, 다시 붙으면 스스로 읽어요. 글쇠로 가 있던 초점이 그 단추에 있을 때만 떠날 때까지 둬요.
 * 돌려주는 값: [숨길지, 단추에 붙일 속성]. */
export function useHideDown(down) {
  const ref = useRef(null);
  const [, left] = useState(0);
  const hide = down && !(ref.current && ref.current === document.activeElement);
  return [hide, { ref, onBlur: down ? () => left((n) => n + 1) : undefined }];
}

/** 실패한 자리를 화면 읽기가 나타난 때 한 번만 말하게 하는 속성. 그 뒤 끊김·다시 붙음으로 글이 바뀌어도 되풀이해 말하지 않아요. on: 지금 화면에 있는지. */
export function useSayOnce(on = true) {
  const [said, setSaid] = useState(false);
  useEffect(() => {
    if (!on) return undefined;
    const timer = setTimeout(() => setSaid(true), SAID_MS);
    timer.unref?.();
    return () => { clearTimeout(timer); setSaid(false); };
  }, [on]);
  return { role: 'alert', 'aria-live': said ? 'off' : undefined };
}
const SAID_MS = 1000;

/** 받지 못한 사진이 다시 붙은 뒤 스스로 한 번 더 받게 해요(사람이 사진마다 ↻ 를 누르지 않게). 화면에 보이는 것만, 여럿이면 사이를 흩뜨려서요.
 * 화면 밖의 것은 스크롤해 보일 때 받아요. 그래도 못 받으면 그 자리의 ↻ 로 남고, 다음에 끊겼다 붙을 때까지 스스로 하지 않아요.
 * ref: 사진 자리의 요소, failed: 다시 받아 볼 수 있는 실패인지, read: 다시 받기. 돌려주는 값: 지금 끊겨 있는지(↻ 를 감춤). */
export function useBackRead(ref, failed, read, off = false) {
  const down = useConnDown() && !off;
  const latest = useRef(read);
  latest.current = read;
  const wait = useRef(false); // 끊긴 동안 실패한 채였는지
  useEffect(() => {
    if (!failed) { wait.current = false; return undefined; }
    if (down) { wait.current = true; return undefined; }
    if (!wait.current) return undefined;
    let timer = 0;
    let seen = null;
    const go = () => { seen?.disconnect(); timer = setTimeout(() => { wait.current = false; void latest.current?.(); }, Math.random() * SPREAD_MAX_MS); };
    if (typeof IntersectionObserver === 'function' && ref.current) {
      seen = new IntersectionObserver((list) => { if (list.some((x) => x.isIntersecting)) go(); });
      seen.observe(ref.current);
    } else go();
    return () => { clearTimeout(timer); seen?.disconnect(); };
  }, [ref, failed, down]);
  return down;
}

/** 읽지 못했지만 사람이 할 일이 없는 것(연결한 플랫폼 확인·선명한 사진 등): 화면에는 아무 말도 하지 않고 같은 간격으로 조용히 다시 읽어요. failed 가 거짓이 되면 그만둬요. */
export function useQuietRetry(failed, retry) {
  const latest = useRef(retry);
  latest.current = retry;
  const on = !!failed;
  useEffect(() => {
    if (!on) return undefined;
    const k = {};
    const read = () => latest.current?.();
    reportFail(k, { retry: read, again: async () => { await read(); return false; }, hush: true });
    return () => clearFail(k);
  }, [on]);
}

/** 띠에 보일 실패를 지켜봐요(바뀌면 다시 그림). */
export function useFailNotice() {
  return useSyncExternalStore(subscribeFails, currentFail, () => null);
}

/**
 * 화면 전체에 걸린 실패를 띠로 알려요(keysHeld). failed 가 참인 동안만 띠에 있고, 화면이 사라지면 내려요.
 * retry: 띠의 [다시 시도]를 누르면 부를 다시 읽기. text: 띠 글(없으면 '새로고침하지 못했어요.').
 * again: 표시 없이 다시 읽는 함수(있으면 화면이 실패를 벗어날 때까지 10초·30초·1분마다 불러요). 띠는 failed 가 거짓이 되면 내려가요.
 */
export function useScreenFail(failed, retry = null, text = '', again = null) {
  const key = useRef(null);
  if (!key.current) key.current = {};
  const latest = useRef(null);
  latest.current = { retry, again };
  const on = !!failed;
  const auto = !!again;
  const line = typeof failed === 'string' ? failed : text;
  useEffect(() => (on ? () => clearFail(key.current) : undefined), [on]);
  useEffect(() => {
    if (on) reportFail(key.current, { retry: () => latest.current.retry?.(), again: auto ? async () => { await latest.current.again?.(); return false; } : null, text: line });
  }, [on, auto, line]); // 글만 바뀌면 같은 실패로 이어 가요
}

/** 끊겼을 때 띠의 한 줄: 연결 상태({ status, reason }, core/connection.mjs)의 까닭. Mac·폰이 같은 글을 써요. */
export function connText(conn = {}) {
  if (conn.status === 'connecting') return tNow('nav.app.conn.connecting');
  if (conn.reason === 'offline' && globalThis.navigator?.onLine === false) return tNow('nav.app.conn.noInternet'); // 이 기기의 인터넷이 끊긴 것은 서버 탓으로 말하지 않아요
  const line = { outdated: 'outdated', limited: 'limited', offline: 'offline', busy: 'unavailable', timeout: 'unavailable', unavailable: 'unavailable' }[conn.reason]; // 서버 쪽 까닭 셋은 사람이 할 일이 같아(기다리면 붙음) 한 가지로 말해요
  return tNow(`nav.app.conn.${line || 'lost'}`);
}

/**
 * 띠에 보일 것(순수 함수, 시험용으로 내보냄). 끊김이 새로고침 실패보다 앞서요.
 * conn: '' | 'soft'(잠깐 끊겨 다시 연결하는 중) | 'long'(오래 못 붙음, note 에 까닭), fail: currentFail() 값.
 * 돌려주는 값: { kind: 'conn' | 'fail', tone: 'soft' | 'warn', text } 또는 null(띠 없음). text 가 비면 화면이 기본 글을 넣어요.
 */
export function noticeOf({ conn = '', note = '', fail = null } = {}) {
  if (conn) return { kind: 'conn', tone: conn === 'long' ? 'warn' : 'soft', text: conn === 'long' ? note : '' };
  if (fail) return { kind: 'fail', tone: 'warn', text: fail.text || '' };
  return null;
}
