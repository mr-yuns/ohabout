// Mac 과 함께 쓰는 사용자 설정(즐겨찾는 사람·대화 그룹, app/core/settings.mjs): 서버가 기준이고, 이 폰에는 오프라인 때 쓰는 사본을 둡니다.
// 시작·앞으로 나올 때·소켓이 붙을 때 서버 값을 받아 맞추고, 바꾸면 서버에 올리며(키마다 한 번에 하나, core/settingsWriter.mjs.
// 올리지 못하면 바탕으로 한 서버 시각과 함께 표시해 뒀다가 다시 올림: 그 사이 서버가 바뀌었으면 합쳐서),
// 다른 기기가 바꾸면 실시간(settings.changed)으로 받습니다. 맞추는 규칙은 app/core/settingsSync.mjs(Mac 과 같음).
import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_GAME_REFEREE, DEFAULT_LANGUAGE, DEFAULT_THEME, SETTING_KEYS, cleanSetting } from '@core/settings.mjs';
import { acceptChange, dirtyMap, pairedSettings, planSync, sameSetting } from '@core/settingsSync.mjs';
import { createKeyedWriter } from '@core/settingsWriter.mjs';

// gameReferee: 옛 앱의 게임 심판 허용(새 앱은 bot.others 를 쓰고 두 키를 함께 맞춰요, Mac 과 같음)
// bot: 사람의 봇 설정 { others }("다른 사람이 내 봇 부르기"의 기본값). 아직 정한 적 없으면 null 이고 옛 gameReferee.allow 를 따라요(core/settings.mjs botOthersOf).
// onboarding: 처음 설정 진행(core/onboarding.mjs). 서버에 아직 없으면 null — 있어야 "기존 계정"과 "새 계정"을 가를 수 있어요.
export const EMPTY = { favoritePeople: [], chatGroups: [], theme: DEFAULT_THEME, gameReferee: DEFAULT_GAME_REFEREE, bot: null, onboarding: null, language: DEFAULT_LANGUAGE };
const cacheKey = (userId) => `shared.${userId}`;

/** 기기 사본: { values, dirty: { 키: 바탕 서버 updatedAt } }. 옛 사본(dirty 가 키 목록)도 읽습니다. */
export function readCache(prefs, userId) {
  try {
    const saved = JSON.parse(prefs?.get(cacheKey(userId)) || 'null');
    const values = { ...EMPTY };
    for (const key of SETTING_KEYS) {
      if ((key === 'bot' || key === 'onboarding') && saved?.values?.[key] == null) continue; // 정한 적 없는 봇 설정·처음 설정 진행은 null 로 둬요
      const c = cleanSetting(key, saved?.values?.[key]); if (c.ok) values[key] = c.value;
    }
    return { values, dirty: dirtyMap(saved?.dirty) };
  } catch { return { values: { ...EMPTY }, dirty: {} }; }
}
const writeCache = (prefs, userId, values, dirty) => { try { prefs?.set(cacheKey(userId), JSON.stringify({ values, dirty })); } catch { /* 저장하지 못해도 이번 실행에서는 그대로 */ } };

/**
 * @returns {{ values: typeof EMPTY, set: (key: string, value: any) => Promise<void>, ready: boolean, loaded: boolean }}
 */
export function useSharedSettings({ room, enabled, userId, onNotice = null }) {
  const [values, setValues] = useState(EMPTY);
  const [readyFor, setReadyFor] = useState(null); // 이 계정의 사본을 읽었는지(읽기 전 값은 빈 기본값이라 테마 등에 쓰지 않음)
  const [loadedFor, setLoadedFor] = useState(null); // 이 계정의 서버 설정을 받았는지(처음 설정이 필요한지 판단할 때: 서버에 onboarding 이 정말 없는지 알려면 받은 뒤여야 함)
  const valuesRef = useRef(EMPTY);
  const dirty = useRef({});
  const meta = useRef({});
  const userRef = useRef(userId);
  userRef.current = userId;
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;
  const apply = useCallback((patch, owner = userRef.current) => {
    if (owner !== userRef.current) return;
    valuesRef.current = { ...valuesRef.current, ...patch };
    setValues(valuesRef.current);
    writeCache(room.prefs, owner, valuesRef.current, dirty.current);
  }, [room]);
  // 키마다 한 번에 하나만 올리고, 올리는 동안 돌아온 내 알림은 무시합니다. owner: 쓰기를 시작할 때의 계정(그 사이 계정이 바뀌면 표시를 남기지 않음).
  const writer = useRef(null);
  if (!writer.current) {
    writer.current = createKeyedWriter({
      send: (key, value, ctx) => room.api('PUT', `/api/me/settings/${key}`, { value, ...(ctx.base ? { baseUpdatedAt: ctx.base } : {}) }),
      onResult: (key, r, { latest, owner }) => {
        if (owner !== userRef.current) return;
        meta.current[key] = r.updatedAt;
        if (!latest) return;
        delete dirty.current[key];
        apply({ [key]: r.value }, owner); // 서버가 정리해 돌려준 값
      },
      onError: (key, e, { owner, base }) => {
        if (owner !== userRef.current) return;
        if (!(key in dirty.current)) dirty.current[key] = base || '';
        writeCache(room.prefs, owner, valuesRef.current, dirty.current);
      },
    });
  }
  const put = useCallback((key, value) => writer.current.write(key, value, { owner: userRef.current, base: meta.current[key] || '' }), []);
  const load = useCallback(async () => {
    try {
      const { settings } = await room.api('GET', '/api/me/settings');
      const plan = planSync({ server: settings, local: valuesRef.current, dirty: dirty.current });
      meta.current = { ...meta.current, ...plan.meta };
      const idle = (obj) => Object.fromEntries(Object.entries(obj).filter(([key]) => !writer.current.busy(key))); // 올리는 중인 키는 서버 값으로 덮지 않음
      const toApply = idle(plan.apply);
      if (Object.keys(toApply).length) apply(toApply);
      for (const [key, value] of Object.entries(idle(plan.upload))) put(key, value);
      setLoadedFor(userRef.current);
      // 옛 게임 심판 허용을 꺼 두어 "다른 사람이 내 봇 부르기"도 꺼진 채로 옮겨 왔으면 한 번만 알려요(Mac 과 같은 글).
      if (plan.notices?.includes('botOthersOff')) {
        const key = `botOthersMoved.${userRef.current}`;
        let shown = false;
        try { shown = room.prefs?.get(key) === '1'; room.prefs?.set(key, '1'); } catch { /* 표시만 못 남김 */ }
        if (!shown) noticeRef.current?.();
      }
    } catch { /* 연결이 돌아오면 다시 맞춥니다 */ }
  }, [room, apply, put]);

  useEffect(() => {
    if (!enabled || !userId) return undefined;
    const cached = readCache(room.prefs, userId);
    valuesRef.current = cached.values;
    dirty.current = cached.dirty;
    meta.current = {};
    setValues(cached.values);
    setReadyFor(userId);
    load();
    const onEvent = (m) => {
      if (m?.type === 'hello') { load(); return; }
      const ch = acceptChange(meta.current, m);
      if (!ch || writer.current.busy(ch.key)) return; // 올리는 중인 키의 알림은 내 쓰기가 돌아온 것
      meta.current[ch.key] = ch.updatedAt;
      if (!sameSetting(writer.current.latest(ch.key), ch.value)) apply({ [ch.key]: ch.value });
    };
    room.on('event', onEvent);
    room.on('foreground', load);
    return () => { room.off('event', onEvent); room.off('foreground', load); };
  }, [enabled, userId, room, load, apply]);

  const set = useCallback(async (key, value) => {
    const checked = cleanSetting(key, value);
    if (!checked.ok) return;
    // 봇 설정과 옛 게임 심판 설정은 함께 맞춰요(옛 앱이 같은 뜻으로 읽게, core/settingsSync.mjs pairedSettings)
    const paired = pairedSettings(key, checked.value, valuesRef.current);
    apply({ [key]: checked.value, ...paired });
    await Promise.all([put(key, checked.value), ...Object.entries(paired).map(([k, v]) => put(k, v))]);
  }, [apply, put]);
  return { values, set, ready: !!userId && readyFor === userId, loaded: !!userId && loadedFor === userId };
}
