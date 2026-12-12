// 폰 껍데기(Capacitor)와 이어 붙이기: 플러그인을 골라 폰 다리(session.js)를 만듭니다. 시험에서는 이 파일 대신 가짜를 넘깁니다.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Clipboard } from '@capacitor/clipboard';
import { Device } from '@capacitor/device';
import { PushNotifications } from '@capacitor/push-notifications';
import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { MobileRoom } from './session.js';
import { secureStore } from './secure.js';
import { openBackend, dropBackend } from './idb.js';
import { PushFlow } from './push.js';
import { NativeNotificationPreview } from './notificationPreview.js';
import { BadgeSync } from './badge.js';
import { roomShim } from './shim.js';

// Android 는 google-services.json 을 넣고 빌드했을 때만 알림을 씁니다(없이 register 를 부르면 앱이 멈춤). vite.config.js 가 빌드 때 정합니다.
/* global __ANDROID_PUSH__ */
const ANDROID_PUSH = typeof __ANDROID_PUSH__ !== 'undefined' && __ANDROID_PUSH__ === true;

const prefs = {
  get: (k) => { try { return localStorage.getItem(`ohabout.${k}`); } catch { return null; } },
  set: (k, v) => { try { if (v) localStorage.setItem(`ohabout.${k}`, v); else localStorage.removeItem(`ohabout.${k}`); } catch {} },
};

/** 기기의 언어 목록과 지역(자동 언어를 풀 때 쓰는 입력, app/core/i18n/locale.mjs resolveLocale). */
export function deviceLocaleInput() {
  let region = '';
  try {
    const loc = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale);
    region = loc.region || loc.maximize().region || '';
  } catch { /* 지역을 못 읽으면 비워 둠 */ }
  const languages = typeof navigator !== 'undefined' && Array.isArray(navigator.languages) ? [...navigator.languages] : [];
  return { languages, region };
}

export function createRoom({ onPushOpen }) {
  const platform = Capacitor.getPlatform();
  const native = Capacitor.isNativePlatform();
  // 앱 아이콘 배지는 iOS 앱에서만 맞춥니다(ios/App/App/OhaboutBadgePlugin.swift). Android 의 숫자는 알림 창의 알림에서 나옵니다.
  const ios = native && platform === 'ios';
  const badge = new BadgeSync({ plugin: ios ? registerPlugin('OhaboutBadge') : null, enabled: ios });
  const preview = new NativeNotificationPreview(native ? registerPlugin('OhaboutNotificationPreview') : null);
  const push = new PushFlow({
    preview,
    plugin: native ? PushNotifications : null,
    platform,
    enabled: platform === 'ios' || (platform === 'android' && ANDROID_PUSH),
    onOpen: onPushOpen,
    onReceive: () => badge.sync(),
  });
  const room = new MobileRoom({
    secure: secureStore({ plugin: SecureStorage, native }),
    prefs, openBackend, dropBackend, push, badge, preview,
    deviceName: async () => {
      const info = await Device.getInfo();
      const name = info.name && info.name !== info.model ? info.name : '';
      return name || (platform === 'ios' ? 'iPhone' : info.model || 'Android');
    },
  });
  window.room = roomShim({
    openUrl: (url) => (native ? Browser.open({ url }) : window.open(url, '_blank', 'noopener,noreferrer')),
    // 앱 밖 주소로 옮기면 Capacitor 가 기기의 메일 앱으로 넘깁니다(웹에서는 브라우저가 메일 프로그램을 엶).
    openMail: (url) => { window.location.href = url; },
    copy: (string) => Clipboard.write({ string }),
  });
  return { room, push, prefs, platform, native, App };
}
