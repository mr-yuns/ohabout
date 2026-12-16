// 앱 맨 위 안내 띠(components/AppNotice.jsx)의 상태. Mac 과 폰 앱이 함께 써요.
// 소유자 결정(2026-12-15): 연결·새로고침 문제는 화면마다 붉은 글 + [다시 시도] 대신 앱 맨 위 띠 하나로 알려요.
// 띠는 한 줄 설명 + ↻ 아이콘이고, ↻ 를 누르면 지금 보이는 화면을 아래로 당긴 것처럼 새로 읽어요(끊겨 있으면 다시 연결도 해 봐요).
//
// 여기서는 '새로 읽지 못함'만 모아요. 연결 상태는 앱(App.jsx·MobileApp.jsx)이 따로 넘기고, 끊김이 실패보다 앞서요(noticeOf).
// - 당겨서 새로고침(lib/usePullRefresh.js·폰 usePull)이 실패하면 reportFail, 다음에 성공하면 clearFail 해요.
// - 목록을 처음부터 못 불러온 화면은 useScreenFail(실패 중인지, 다시 읽기) 로 알리고, 화면에는 중립 빈 화면만 둬요.
// - ↻ 는 retryFails() 로 실패한 것을 모두 다시 읽어요(각자 성공하면 스스로 지워져요).
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { t as tNow } from '../../core/i18n/index.mjs';

const fails = new Map(); // key(아무 값) → { retry, text, at }
const subs = new Set();
let seq = 0;
let snap = null;
let snapReady = false;

function emit() {
  snapReady = false;
  for (const fn of subs) fn();
}

/** 실패를 띠에 올려요. 같은 key 로 다시 부르면 바꿔요. retry: ↻ 를 누를 때 다시 읽는 함수, text: 띠 글(없으면 '새로고침하지 못했어요.'). */
export function reportFail(key, { retry = null, text = '' } = {}) {
  const had = fails.get(key);
  seq += 1;
  fails.set(key, { retry, text, at: had?.at ?? seq });
  if (!had || had.text !== text) emit();
}

/** 그 실패를 띠에서 내려요(다시 읽어 성공했거나 화면이 사라짐). */
export function clearFail(key) {
  if (fails.delete(key)) emit();
}

/** 지금 띠에 보일 실패(가장 나중에 생긴 것) 또는 null. 바뀌지 않는 동안 같은 값을 돌려줘요. */
export function currentFail() {
  if (!snapReady) {
    let last = null;
    for (const f of fails.values()) if (!last || f.at > last.at) last = f;
    snap = last ? { text: last.text, count: fails.size } : null;
    snapReady = true;
  }
  return snap;
}

export function subscribeFails(fn) {
  subs.add(fn);
  return () => { subs.delete(fn); };
}

/** ↻: 실패한 것을 모두 다시 읽어요. 모두 끝나면 풀리는 Promise. */
export function retryFails() {
  const jobs = [];
  for (const f of fails.values()) {
    if (typeof f.retry !== 'function') continue;
    try { jobs.push(Promise.resolve(f.retry())); } catch (err) { jobs.push(Promise.reject(err)); }
  }
  return Promise.allSettled(jobs);
}

/** 시험용: 모두 비워요. */
export function resetFails() {
  fails.clear();
  emit();
}

/** 띠에 보일 실패를 지켜봐요(바뀌면 다시 그림). */
export function useFailNotice() {
  return useSyncExternalStore(subscribeFails, currentFail, () => null);
}

/**
 * 화면을 처음부터 불러오지 못했을 때(보일 내용이 없음) 띠로 알려요. failed 가 참인 동안만 띠에 있고, 화면이 사라지면 내려요.
 * retry: ↻ 를 누르면 부를 다시 읽기. text: 띠 글(없으면 '새로고침하지 못했어요.').
 */
export function useScreenFail(failed, retry = null, text = '') {
  const key = useRef(null);
  if (!key.current) key.current = {};
  const latest = useRef(retry);
  latest.current = retry;
  useEffect(() => {
    if (!failed) return undefined;
    const k = key.current;
    reportFail(k, { retry: () => latest.current?.(), text: typeof failed === 'string' ? failed : text });
    return () => clearFail(k);
  }, [failed, text]);
}

/** 오래 끊겼을 때 띠의 한 줄: 연결 상태({ status, reason }, core/connection.mjs)의 까닭. Mac·폰이 같은 글을 써요. */
export function connText(conn = {}) {
  if (conn.status === 'connecting') return tNow('nav.app.conn.connecting');
  const known = ['limited', 'busy', 'timeout', 'unavailable', 'offline'];
  return tNow(`nav.app.conn.${known.includes(conn.reason) ? conn.reason : 'lost'}`);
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
