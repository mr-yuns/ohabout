// Mac 과 함께 쓰는 사용자 설정(즐겨찾는 사람·대화 그룹, app/core/settings.mjs): 서버가 기준이고, 이 폰에는 오프라인 때 쓰는 사본을 둡니다.
// 시작·앞으로 나올 때·소켓이 붙을 때 서버 값을 받아 맞추고, 바꾸면 서버에 올리며(키마다 한 번에 하나, core/settingsWriter.mjs.
// 올리기 전에 '올리지 못함'을 바탕으로 한 서버 시각과 함께 남기고 답을 받으면 지움(답을 기다리다 앱이 꺼져도 남게). 못 올렸으면 스스로 다시 맞춤(잠시 뒤, 다시 연결될 때, 또 고칠 때): 먼저 읽어 합친 뒤 올림. 서버가 받지 않는 값이면 설정마다 한 번 알리고, 방금 바꾼 것만 되돌림),
// 테마·언어처럼 값이 하나뿐인 설정은 사람이 마지막에 고른 것이 이기고(고른 때를 함께 기억),
// 다른 기기가 바꾸면 실시간(settings.changed)으로 받습니다. 맞추는 규칙은 app/core/settingsSync.mjs(Mac 과 같음).
import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_GAME_REFEREE, DEFAULT_LANGUAGE, DEFAULT_THEME, LIST_KEYS, SETTING_KEYS, cleanSetting } from '@core/settings.mjs';
import { changedSince, dirtyMap, editOf, heardClock, learnClock, pairedSettings, planSync, putBody, readAgain, readClock, relearn, rememberSent, takeChange } from '@core/settingsSync.mjs';
import { canRestore, createKeyedWriter, createRetry, notStored, refusedValues, valueRefused } from '@core/settingsWriter.mjs';

// gameReferee: 옛 앱의 게임 심판 허용(새 앱은 bot.others 를 쓰고 두 키를 함께 맞춰요, Mac 과 같음)
// bot: 사람의 봇 설정 { others, platform, chain }(others·chain 은 옛 앱이 읽는 값, 부르기는 늘 켜짐). 아직 정한 적 없으면 null 이에요.
// onboarding: 처음 설정 진행(core/onboarding.mjs). 서버에 아직 없으면 null — 있어야 "기존 계정"과 "새 계정"을 가를 수 있어요.
export const EMPTY = { favoritePeople: [], chatGroups: [], theme: DEFAULT_THEME, gameReferee: DEFAULT_GAME_REFEREE, bot: null, onboarding: null, language: DEFAULT_LANGUAGE };
const cacheKey = (userId) => `shared.${userId}`;

/** 기기 사본: { values, dirty: { 키: 바탕 서버 updatedAt }, picked: { 키: 올리지 못한 값을 고른 때 ms }, sent: { 키: 보냈지만 결과를 모르는 값(rememberSent) }, was: { 키: 못 올린 목록을 고치기 직전에 보던 것 } }. 옛 사본(dirty 가 키 목록, picked·sent·was 없음)도 읽습니다. */
export function readCache(prefs, userId) {
  try {
    const saved = JSON.parse(prefs?.get(cacheKey(userId)) || 'null');
    const values = { ...EMPTY };
    for (const key of SETTING_KEYS) {
      if ((key === 'bot' || key === 'onboarding') && saved?.values?.[key] == null) continue; // 정한 적 없는 봇 설정·처음 설정 진행은 null 로 둬요
      const c = cleanSetting(key, saved?.values?.[key]); if (c.ok) values[key] = c.value;
    }
    const dirty = dirtyMap(saved?.dirty);
    const kept = (name, ok) => Object.fromEntries(Object.keys(dirty).filter((key) => ok(saved[name]?.[key])).map((key) => [key, saved[name][key]]));
    return { values, dirty, picked: kept('picked', (v) => typeof v === 'number' && v > 0), sent: kept('sent', Array.isArray), was: kept('was', Array.isArray) };
  } catch { return { values: { ...EMPTY }, dirty: {}, picked: {}, sent: {}, was: {} }; }
}
/** @returns {boolean} 적었는지. 폰 저장소는 가득 차도 던지지 않아서(bridge/platform.js) 읽어 봐요. 적지 못해도 이번 실행에서는 그대로 */
const writeCache = (prefs, userId, values, dirty, picked, sent, was) => {
  const text = JSON.stringify({ values, dirty, picked, sent, was: Object.fromEntries(Object.entries(was).filter(([key]) => key in dirty)) });
  try { prefs?.set(cacheKey(userId), text); return !prefs || prefs.get(cacheKey(userId)) === text; } catch { return false; }
};
/** 서버가 받지 않는다고 알린 설정을 계정마다 이 폰에 남기는 곳(앱을 다시 켜도 또 알리지 않게) */
const refusedStore = (prefs, who) => {
  const name = () => `sharedRefused.${who()}`;
  const read = () => { try { return JSON.parse(prefs?.get(name()) || '{}') || {}; } catch { return {}; } };
  const write = (next) => { try { prefs?.set(name(), JSON.stringify(next)); } catch { /* 이번 실행에서 한 번 더 알릴 뿐 */ } };
  return { get: (key) => read()[key], set: (key, text) => write({ ...read(), [key]: text }), delete: (key) => { const { [key]: had, ...rest } = read(); if (had !== undefined) write(rest); } };
};

/**
 * onRefused(error): 서버가 받지 않는 값이거나 합치니 한도를 넘을 때, 설정마다 한 번(전부터 쌓인 것은 이 폰에 둬요). 방금 바꾼 것을 저장된 값으로 되돌릴 때는 늘 알려요
 *   올리지 못했는데 이 폰에도 적지 못했을 때(저장소가 가득 참)도 설정마다 한 번: 앱을 끄면 사라져요
 * @returns {{ values: typeof EMPTY, set: (key: string, value: any) => Promise<void>, ready: boolean, loaded: boolean }}
 */
export function useSharedSettings({ room, enabled, userId, onRefused = null }) {
  const [values, setValues] = useState(EMPTY);
  const [readyFor, setReadyFor] = useState(null); // 이 계정의 사본을 읽었는지(읽기 전 값은 빈 기본값이라 테마 등에 쓰지 않음)
  const [loadedFor, setLoadedFor] = useState(null); // 이 계정의 서버 설정을 받았는지(처음 설정이 필요한지 판단할 때: 서버에 onboarding 이 정말 없는지 알려면 받은 뒤여야 함)
  const valuesRef = useRef(EMPTY);
  const dirty = useRef({});
  const picked = useRef({}); // 올리지 못한 값을 사람이 고른 때
  const sent = useRef({}); // 보냈지만 결과를 모르는 값
  const was = useRef({}); // 올리는 중이거나 못 올린 목록을 고치기 직전에 보던 것(서버에 이미 담긴 데까지)
  const sentBefore = useRef({}); // 올리는 중인 것을 보내기 앞의 { sent, offline: 그때 이미 인터넷이 없었는지 }(서버가 저장하지 않은 것이 분명하면 sent 를 되돌림)
  const fresh = useRef(new Set()); // 표시(dirty)가 있어도 아직 실패한 적 없는 키(처음 올리는 중)
  const shown = useRef(values); // 지금 화면이 보이는 값(valuesRef 는 다시 그리기 전에도 새것)
  shown.current = values;
  const heard = useRef({}); // 올리는 중이라 미뤄 둔 알림(다 올린 뒤 다시 봄)
  const hearRef = useRef(null);
  const over = useRef(new Set()); // 합치니 한도를 넘어 이 폰에만 있는 키
  const meta = useRef({});
  const clock = useRef(null); // 재 둔 서버 시계(core/settingsSync.mjs learnClock)
  const loadRef = useRef(null);
  const retry = useRef(null);
  if (!retry.current) retry.current = createRetry(() => loadRef.current?.());
  const userRef = useRef(userId);
  userRef.current = userId;
  const refused = useRef(null);
  if (!refused.current) refused.current = refusedValues(refusedStore(room.prefs, () => userRef.current));
  const refusedRef = useRef(onRefused);
  refusedRef.current = onRefused;
  const written = useRef(true); // 마지막으로 고친 사본을 이 폰에 적었는지
  const warned = useRef(new Set()); // 올리지도 적지도 못했다고 알린 키(서버와 맞을 때까지 한 번. 사람이 고친 것만)
  const save = useCallback((owner) => { written.current = writeCache(room.prefs, owner, valuesRef.current, dirty.current, picked.current, sent.current, was.current); }, [room]);
  /** 사람이 고친 것을 올리지 못함: 이 폰에도 적지 못했으면 알려요. 앱이 스스로 올리려던 것(고른 때가 없음)과 서버가 받지 않는다고 이미 알린 것은 빼요 */
  const warn = useCallback(() => {
    const lost = written.current ? [] : Object.keys(dirty.current).filter((key) => picked.current[key] && !warned.current.has(key) && !refused.current.told(key));
    lost.forEach((key) => warned.current.add(key));
    if (lost.length) refusedRef.current?.({ key: 'nav.app.saveFailed' });
  }, []);
  const apply = useCallback((patch, owner = userRef.current) => {
    if (owner !== userRef.current) return;
    valuesRef.current = { ...valuesRef.current, ...patch };
    setValues(valuesRef.current);
    save(owner);
  }, [room, save]);
  /** 서버와 맞음: 올리지 못함·거절 표시를 지워요(기기 사본은 이어지는 apply 가 씀) */
  const settle = useCallback((key) => { delete dirty.current[key]; delete picked.current[key]; delete sent.current[key]; delete was.current[key]; fresh.current.delete(key); refused.current.drop(key); warned.current.delete(key); }, []);
  // 키마다 한 번에 하나만 올리고, 올리는 동안 돌아온 내 알림은 무시합니다. owner: 쓰기를 시작할 때의 계정(그 사이 계정이 바뀌면 표시를 남기지 않음).
  const writer = useRef(null);
  if (!writer.current) {
    writer.current = createKeyedWriter({
      send: (key, value, ctx) => {
        const body = putBody(key, value, { ...ctx, was: was.current[key], sent: sent.current[key], clock: clock.current });
        sentBefore.current[key] = { sent: sent.current[key], offline: globalThis.navigator?.onLine === false };
        sent.current[key] = rememberSent(key, sent.current[key], value, Date.now(), was.current[key]);
        save(ctx.owner);
        const asked = Date.now(); const began = performance.now();
        return room.api('PUT', `/api/me/settings/${key}`, body).then((r) => { if (ctx.owner === userRef.current) clock.current = relearn(clock.current, asked, began, r?.now); return r; });
      },
      onResult: (key, r, { latest, owner, value }) => {
        if (owner !== userRef.current) return;
        meta.current[key] = r.updatedAt;
        if (!latest) { if (LIST_KEYS.includes(key)) { was.current[key] = value; sent.current[key] = []; save(owner); } return; } // 이어 올릴 값은 방금 담긴 것에서 더 고친 것
        retry.current.done();
        settle(key);
        apply({ [key]: r.value }, owner); // 서버가 정리해 돌려준 값
      },
      onError: (key, e, { owner, base, at, value, latest }) => {
        if (owner !== userRef.current) { if (key in dirty.current) loadRef.current?.(); return; } // 앞 계정의 실패: 기다리던 지금 계정의 고침은 다시 맞춰 올려요
        const stop = latest && valueRefused(e); // 다시 올려도 받지 않아요: 멈추고 한 번 알려요
        const undo = stop && canRestore({ waiting: key in dirty.current && !fresh.current.has(key), base });
        if (stop) { refused.current.add(key, value); if (undo || refused.current.first(key)) refusedRef.current?.(e); }
        if (undo) { for (const map of [dirty, picked, sent, was]) delete map.current[key]; fresh.current.delete(key); save(owner); loadRef.current?.(); return; }
        fresh.current.delete(key);
        if (!(key in dirty.current)) dirty.current[key] = base || '';
        if (at) picked.current[key] = at;
        sent.current[key] = !LIST_KEYS.includes(key) ? rememberSent(key, sent.current[key], value) : notStored(e, sentBefore.current[key].offline) ? sentBefore.current[key].sent || [] : (sent.current[key] || []).map((x) => ({ ...x, by: Date.now() }));
        save(owner);
        if (stop) { if (heard.current[key]) loadRef.current?.(); return; } // 그 사이 다른 기기가 바꾼 것은 다시 읽어 봐요
        if (valueRefused(e)) loadRef.current?.(); // 그 사이 더 고친 값은 바로 올려 봐요
        else { retry.current.failed(e); warn(); }
      },
      onIdle: (key) => { const m = heard.current[key]; delete heard.current[key]; if (m && !(key in dirty.current)) hearRef.current?.(m); }, // 올리지 못했으면 다시 할 때 함께 맞춰요(곧바로 또 올리는 되풀이가 없게)
    });
  }
  const put = useCallback((key, value, at, before) => {
    const base = meta.current[key] || '';
    if (!(key in dirty.current)) { dirty.current[key] = base; fresh.current.add(key); if (LIST_KEYS.includes(key)) was.current[key] = before || []; }
    if (at) picked.current[key] = at;
    return writer.current.write(key, value, { owner: userRef.current, base, at });
  }, []);
  const load = useCallback(async () => {
    try {
      const owner = userRef.current;
      let asked; let began; let before; let reply; let got; let waiting;
      let tries = 0;
      do {
        tries += 1;
        asked = Date.now(); began = performance.now();
        before = { ...meta.current };
        reply = await room.api('GET', '/api/me/settings');
        got = Date.now();
        if (owner !== userRef.current) return;
        clock.current = learnClock(clock.current, readClock(asked, reply.now, got), performance.now(), began);
        waiting = Object.fromEntries(Object.entries(dirty.current).filter(([key]) => !writer.current.busy(key))); // 올리는 중인 키는 빼고(그 답을 기다림)
      } while (readAgain(tries, asked, Object.keys(waiting).map((key) => sent.current[key]), got));
      const { settings, now: serverNow } = reply;
      const plan = planSync({ server: settings, local: valuesRef.current, dirty: waiting, picked: picked.current, sent: sent.current, was: was.current, known: changedSince(before, meta.current), clock: readClock(asked, serverNow, got) });
      meta.current = { ...meta.current, ...plan.meta };
      const idle = (obj) => Object.fromEntries(Object.entries(obj).filter(([key]) => !writer.current.busy(key))); // 올리는 중인 키는 서버 값으로 덮지 않음
      const toApply = idle(plan.apply);
      for (const key of plan.settled) if (key in toApply) settle(key);
      over.current = new Set([...Object.keys(plan.over), ...plan.skipped.filter((key) => over.current.has(key))]);
      for (const [key, e] of Object.entries(plan.over)) if (refused.current.first(key)) refusedRef.current?.(e);
      for (const [key, list] of Object.entries(idle(plan.was))) if (key in dirty.current) { was.current[key] = list; sent.current[key] = plan.sent[key]; } // 이제 이 폰의 목록은 서버의 지금 목록에서 더 고친 것
      if (Object.keys(toApply).length) apply(toApply);
      for (const [key, value] of Object.entries(idle(plan.upload))) if (!refused.current.has(key, value)) put(key, value, picked.current[key], plan.was[key]);
      setLoadedFor(userRef.current);
    } catch (e) { if (Object.keys(dirty.current).length) { retry.current.failed(e); warn(); } /* 못 올린 것이 없으면 연결이 돌아올 때 다시 맞춥니다 */ }
  }, [room, apply, put, settle, warn]);
  loadRef.current = load;

  useEffect(() => {
    if (!enabled || !userId) return undefined;
    const cached = readCache(room.prefs, userId);
    valuesRef.current = cached.values;
    dirty.current = cached.dirty;
    picked.current = cached.picked;
    sent.current = cached.sent;
    was.current = cached.was;
    heard.current = {};
    fresh.current.clear();
    warned.current.clear();
    written.current = true; // 방금 이 폰에서 읽은 것
    over.current = new Set();
    refused.current.restart(); // 앱을 켜면 받지 않았던 값도 조용히 한 번 다시 올려 봐요
    meta.current = {};
    clock.current = null;
    setValues(cached.values);
    setReadyFor(userId);
    load();
    const onEvent = (m) => {
      if (m?.type === 'hello') { load(); return; }
      if (m?.type === 'settings.changed') clock.current = heardClock(clock.current, Date.parse(m.chosenAt || m.updatedAt));
      if (m?.type === 'settings.changed' && writer.current.busy(m.key)) { if (!(heard.current[m.key]?.updatedAt >= m.updatedAt)) heard.current[m.key] = m; return; } // 내 쓰기가 돌아온 것이거나 그 사이 다른 기기가 바꾼 것: 다 올린 뒤에 가려요
      const ch = takeChange(meta.current, m, { waiting: m?.key in dirty.current, at: picked.current[m?.key], sent: sent.current[m?.key], clock: clock.current });
      if (!ch) return;
      if (ch.merge) { load(); return; } // 이 폰에만 있는 변경이 있으면 덮지 않고 합쳐요
      meta.current[ch.key] = ch.updatedAt;
      if (ch.key in dirty.current) settle(ch.key); // 다른 기기에서 나중에 고른 값을 따라요
      apply({ [ch.key]: ch.value });
    };
    hearRef.current = onEvent;
    room.on('event', onEvent);
    room.on('foreground', load);
    return () => { hearRef.current = null; room.off('event', onEvent); room.off('foreground', load); retry.current.stop(); };
  }, [enabled, userId, room, load, apply, settle]);

  const set = useCallback(async (key, value) => {
    const checked = cleanSetting(key, value);
    if (!checked.ok) { refusedRef.current?.(checked); return; }
    // 봇 설정과 옛 게임 심판 설정은 함께 맞춰요(옛 앱이 같은 뜻으로 읽게, core/settingsSync.mjs pairedSettings)
    const paired = pairedSettings(key, checked.value, valuesRef.current);
    const before = valuesRef.current[key];
    const edits = Object.entries({ [key]: editOf(key, shown.current[key], before, checked.value), ...paired }); // 화면이 아직 옛것이어도 고친 것만 지금 값에 얹음
    apply(Object.fromEntries(edits));
    // 못 올린 것이 있는 키는 바로 올리지 않고, 먼저 읽어 다른 기기 것과 합친 뒤 올려요
    const at = Date.now();
    const late = edits.filter(([k]) => k in dirty.current && !fresh.current.has(k) && !writer.current.busy(k));
    for (const [k] of late) picked.current[k] = at;
    if (late.length) save(userRef.current);
    await Promise.all([late.length ? load() : null, ...edits.filter((edit) => !late.includes(edit)).map(([k, v]) => put(k, v, at, before))]);
  }, [apply, put, load, save]);
  return { values, set, ready: !!userId && readyFor === userId, loaded: !!userId && loadedFor === userId };
}
