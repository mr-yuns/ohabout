// 홈 화면 아이콘 고르기(설정 › 화면). 고른 값은 기기가 기억하고(ios SceneDelegate.swift · android OhaboutAppIconPlugin.java), 앱 안의 표지는 @app/lib/appIcon.js 가 따라가요.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { cleanAppIcon } from '@core/appIcon.mjs';
import { currentAppIcon, showAppIcon } from '@app/lib/appIcon.js';

let plugin = null;
const native = () => (Capacitor.isNativePlatform?.() ? (plugin ||= registerPlugin('OhaboutAppIcon')) : null);

/** 켤 때: 기기에 실제로 걸린 아이콘에 맞춰요. 기기가 답하지 못하면 마지막 값 그대로. */
export async function syncAppIcon(from = native()) {
  try { const out = await from?.get(); if (out?.icon) showAppIcon(out.icon); } catch { /* 마지막 값 그대로 */ }
}

/** 아이콘을 바꿔요. 기기가 바꾸지 못하면 앱 안의 표지도 되돌리고 던져요. */
export async function pickAppIcon(id, to = native()) {
  const before = currentAppIcon(), next = cleanAppIcon(id);
  showAppIcon(next);
  try { await to?.set({ icon: next }); } catch (e) { showAppIcon(before); throw e; }
}
