// 화면의 언어 제공자. 메인 프로세스가 풀어 준 실제 언어('ko'|'en')를 받아 번역기에 적고, 바뀌면 아래 화면을 다시 그립니다.
import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { createI18n, setLocale } from '../../core/i18n/index.mjs';

const Ctx = createContext(createI18n('ko'));

/** locale: 메인이 정한 실제 언어. 'auto' 는 화면이 풀지 않아요(메인이 기준). */
export function I18nProvider({ locale, children }) {
  const next = locale === 'en' ? 'en' : 'ko';
  setLocale(next); // 아래 화면이 그려지기 전에 맞춰야 번역기를 직접 쓰는 곳(core/i18n 의 t)도 같은 언어를 써요. 같은 값이면 아무 일도 하지 않음.
  const value = useMemo(() => createI18n(next), [next]);
  useEffect(() => { document.documentElement.lang = next; }, [next]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** { t, locale, plural, date, number, ... }: 언어가 바뀌면 이 훅을 쓰는 화면이 다시 그려져요. */
export const useT = () => useContext(Ctx);
