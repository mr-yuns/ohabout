// 화면 테마(docs/design/principles.md 2장): 밝기(시스템 따르기·밝게·어둡게)와 강조색. 계정에 저장해 맥과 함께 씁니다(core/settings.mjs 의 theme).
// 폰의 웹 화면은 기기 밝기(prefers-color-scheme)를 앱이 덮어쓸 수 없어서, 앱이 둘을 보고 <html data-theme="light|dark"> 를 정하고
// CSS(mobile.css)는 그 속성으로 어두운 화면 값을 고릅니다. 강조색은 data-accent(파랑은 기본이라 두지 않음, 직접 고른 색은 core/accent.mjs 가 변수도 꽂음).
import { useEffect } from 'react';
import { Capacitor, SystemBars, SystemBarsStyle, registerPlugin } from '@capacitor/core';
import { cleanTheme } from '@core/settings.mjs';
import { applyAccent, applyTint } from '@core/accent.mjs';

const darkQuery = () => globalThis.window?.matchMedia?.('(prefers-color-scheme: dark)');
// 마지막으로 그린 테마(이 기기 사본). 켤 때 로그인·계정 설정을 받기 전부터 고른 밝기로 그려 반대 색이 번쩍이지 않게 합니다.
const LAST_KEY = 'ohabout.theme.last';
export function lastTheme() {
  try { return cleanTheme(JSON.parse(globalThis.localStorage?.getItem(LAST_KEY) || 'null')); } catch { return cleanTheme(null); }
}
function rememberTheme(theme) {
  try { globalThis.localStorage?.setItem(LAST_KEY, JSON.stringify(cleanTheme(theme))); } catch { /* 남기지 못해도 이번 실행은 그대로 */ }
  rememberLaunchTheme(cleanTheme(theme).mode);
}

// iOS 앱이 다음 실행 때 웹 화면을 그리기 전 바탕색을 앱 테마로 맞추게 밝기 설정(light·dark·system)을 기기에 남겨요
// (SceneDelegate.swift 의 OhaboutLaunchTheme). 웹 화면이 그리기 전이라 localStorage 는 읽을 수 없어요.
let launchPlugin = null;
let launchMode = null;
export function rememberLaunchTheme(mode, platform = Capacitor.getPlatform?.()) {
  if (platform !== 'ios' || mode === launchMode) return;
  launchMode = mode;
  launchPlugin ||= registerPlugin('OhaboutTheme');
  Promise.resolve().then(() => launchPlugin.setLaunchTheme({ mode })).catch(() => { launchMode = null; });
}

/** 실제로 그릴 밝기: '시스템 따르기'면 기기 밝기를 따릅니다. */
export function resolveMode(theme, systemDark) {
  const { mode } = cleanTheme(theme);
  return mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;
}

/** <html> 에 밝기·강조색을 적고, 그린 밝기를 돌려줍니다. */
export function applyTheme(theme, doc = globalThis.document) {
  const root = doc?.documentElement;
  if (!root) return 'light';
  const { accent, custom, tint } = cleanTheme(theme);
  const mode = resolveMode(theme, !!darkQuery()?.matches);
  root.dataset.theme = mode;
  applyAccent(root, accent, custom);
  applyTint(root, tint); // 색 입히기: 앱 전체면 data-tint="full"(theme/tokens.css)
  return mode;
}

// 상태 표시줄 글자색: 어두운 화면에는 밝은 글자(Dark 모양), 밝은 화면에는 어두운 글자(Light 모양).
function syncSystemBars(mode) {
  if (!Capacitor.isNativePlatform?.()) return;
  SystemBars.setStyle({ style: mode === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
}

/** 테마가 바뀌거나, '시스템 따르기'인 동안 기기 밝기가 바뀌면 다시 그립니다. */
export function useTheme(theme) {
  // theme 이 없으면(로그인 전·계정 설정을 받기 전) 마지막으로 그린 테마를 씁니다. 받으면 그 값을 기기에도 남깁니다.
  const key = JSON.stringify(theme ? cleanTheme(theme) : lastTheme());
  useEffect(() => {
    const t = JSON.parse(key);
    if (theme) rememberTheme(t);
    const sync = () => syncSystemBars(applyTheme(t));
    sync();
    const mq = darkQuery();
    mq?.addEventListener?.('change', sync);
    return () => mq?.removeEventListener?.('change', sync);
  }, [key, !!theme]); // eslint-disable-line react-hooks/exhaustive-deps
}
