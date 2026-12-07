// 화면의 언어 제공자. 메인 프로세스가 풀어 준 실제 언어(등록된 언어 팩 코드)를 받아 번역기에 적고, 바뀌면 아래 화면을 다시 그립니다.
import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { createI18n } from '../../core/i18n/index.mjs';
import { DEFAULT_LOCALE, LANGUAGE_SETTINGS, isLocale } from '../../core/i18n/locale.mjs';
import { packMeta } from '../../core/i18n/packs.mjs';

const Ctx = createContext(createI18n('ko'));

/** 제공자가 쓰는 언어 값: 등록된 언어 팩 코드. 그 밖의 값('auto' 등)은 기준 언어 en(core 의 createI18n·setLocale 과 같은 규칙). */
export const pickLocale = (locale) => (isLocale(locale) ? locale : DEFAULT_LOCALE);

/** <html lang> 과 <html dir>(팩의 meta.dir: ltr·rtl)을 맞춥니다(효과에서 부름). */
export function applyHtmlLang(next, doc = document) {
  doc.documentElement.lang = next;
  doc.documentElement.dir = packMeta(next)?.dir === 'rtl' ? 'rtl' : 'ltr';
}

/**
 * 언어 고르기 목록(Mac 설정·폰 "나" 화면이 같이 씀): 자동 + 등록된 모든 언어 팩.
 * 언어 이름은 사전이 아니라 팩의 meta.name(그 언어 글자로 쓴 이름)이고, 번역 중인 팩(status 'beta')은 beta 가 참이에요.
 * 자동(value 'auto')의 이름은 화면 언어의 t('common.languageAuto') 로 그려요.
 */
export const languageChoices = () => LANGUAGE_SETTINGS.map((value) => {
  if (value === 'auto') return { value, name: '', dir: 'ltr', beta: false };
  const meta = packMeta(value);
  return { value, name: meta.name, dir: meta.dir === 'rtl' ? 'rtl' : 'ltr', beta: meta.status === 'beta' };
});

/** 언어 설정값의 이름: 등록된 언어면 그 팩의 meta.name, 아니면(자동) 지금 화면 언어의 "자동" 글. */
export const languageName = (setting, t) => (isLocale(setting) ? packMeta(setting).name : t('common.languageAuto'));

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
