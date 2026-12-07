// 화면의 언어 제공자. 메인 프로세스가 풀어 준 실제 언어('ko'|'en')를 받아 번역기에 적고, 바뀌면 아래 화면을 다시 그립니다.
import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { createI18n } from '../../core/i18n/index.mjs';

const Ctx = createContext(createI18n('ko'));

/** 제공자가 쓰는 언어 값('ko'|'en'). 그 밖의 값은 ko. */
export const pickLocale = (locale) => (locale === 'en' ? 'en' : 'ko');

/** <html lang> 을 맞춥니다(효과에서 부름). */
export function applyHtmlLang(next, doc = document) { doc.documentElement.lang = next; }

/**
 * locale: 실제 언어. 'auto' 는 화면이 풀지 않아요(앞에서 풀어서 넘김).
 * 순수하게 값만 내려요. 번역기를 직접 쓰는 곳(core/i18n 의 t)이 따라가도록 core 의 setLocale 은
 * 언어를 받는 자리(Mac main.jsx, 폰 main.jsx)에서 그리기 전에 부릅니다.
 */
export function I18nProvider({ locale, children }) {
  const next = pickLocale(locale);
  const value = useMemo(() => createI18n(next), [next]);
  useEffect(() => { applyHtmlLang(next); }, [next]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** { t, locale, plural, date, number, ... }: 언어가 바뀌면 이 훅을 쓰는 화면이 다시 그려져요. */
export const useT = () => useContext(Ctx);
