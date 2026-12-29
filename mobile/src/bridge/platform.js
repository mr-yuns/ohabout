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
import { keepDisk } from './fileKeep.js';
import { PushFlow } from './push.js';
import { NativeNotificationPreview } from './notificationPreview.js';
import { BadgeSync } from './badge.js';
import { roomShim } from './shim.js';
import { cleanShared } from './shareFile.js';

// Android 는 google-services.json 을 넣고 빌드했을 때만 알림을 씁니다(없이 register 를 부르면 앱이 멈춤). vite.config.js 가 빌드 때 정합니다.
/* global __ANDROID_PUSH__ */
const ANDROID_PUSH = typeof __ANDROID_PUSH__ !== 'undefined' && __ANDROID_PUSH__ === true;

const prefs = {
  get: (k) => { try { return localStorage.getItem(`ohabout.${k}`); } catch { return null; } },
  set: (k, v) => { try { if (v) localStorage.setItem(`ohabout.${k}`, v); else localStorage.removeItem(`ohabout.${k}`); } catch {} },
};

// 기기 언어 입력은 앱 코드보다 먼저 읽는 시작부(main.jsx)도 쓰므로 가벼운 파일에 따로 둬요.
export { deviceLocaleInput } from './deviceLocale.js';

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
    prefs, openBackend, dropBackend, disk: keepDisk(), push, badge, preview,
    deviceName: async () => {
      const info = await Device.getInfo();
      const name = info.name && info.name !== info.model ? info.name : '';
      return name || (platform === 'ios' ? 'iPhone' : info.model || 'Android');
    },
  });
  // [다른 앱으로 열기]의 임시 파일(shareFile.js, 감사 P2-6): 앱을 켤 때 오래된 것을, 로그아웃·계정 전환·세션 끝 때는 모두 지워요
  cleanShared();
  room.on('user', (user) => { if (!user) cleanShared({ all: true }); });
  window.room = roomShim({
    openUrl: (url) => (native ? Browser.open({ url }) : window.open(url, '_blank', 'noopener,noreferrer')),
    // 앱 밖 주소로 옮기면 Capacitor 가 기기의 메일 앱으로 넘깁니다(웹에서는 브라우저가 메일 프로그램을 엶).
    openMail: (url) => { window.location.href = url; },
    copy: (string) => Clipboard.write({ string }),
  });
  return { room, push, prefs, platform, native, App };
}
