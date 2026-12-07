// 기기 보관소: 로그인 토큰·개인 열쇠·서명 열쇠·대화 보관소 열쇠를 iOS 키체인·Android 키스토어에 둡니다(docs/mobile-design.md 4.4).
// 플러그인은 @aparajita/capacitor-secure-storage 입니다.
//   · iOS: 키체인 항목. "이 기기에서 잠금이 풀려 있을 때만"(kSecAttrAccessibleWhenUnlockedThisDeviceOnly)으로 두어 iCloud 로 옮겨 가지 않고,
//     잠긴 폰에서는 읽히지 않습니다.
//   · Android: 키스토어가 만든 AES-GCM 열쇠로 잠가 앱 전용 SharedPreferences 에 둡니다.
// 웹(개발용 vite 화면)에서는 플러그인이 값을 localStorage 에 평문으로 두므로 쓰지 않고 메모리에만 둡니다(앱을 다시 열면 다시 로그인).

const PREFIX = 'ohabout.';
// KeychainAccess.whenUnlockedThisDeviceOnly (플러그인의 enum 값 1)
const WHEN_UNLOCKED_THIS_DEVICE = 1;

/**
 * @param {object} o
 * @param {object} [o.plugin] SecureStorage 플러그인(없거나 native 가 false 면 메모리에만 둠)
 * @param {boolean} [o.native] 폰 앱(iOS·Android)에서 도는지
 * @returns {{ native: boolean, get(key: string): Promise<string|null>, set(key: string, value: string): Promise<void>, remove(key: string): Promise<void> }}
 */
export function secureStore({ plugin = null, native = false } = {}) {
  if (!plugin || !native) {
    const memory = new Map();
    return {
      native: false,
      get: async (key) => (memory.has(key) ? memory.get(key) : null),
      set: async (key, value) => { memory.set(key, String(value)); },
      remove: async (key) => { memory.delete(key); },
    };
  }
  let ready = null;
  const prepare = () => (ready ||= plugin.setKeyPrefix(PREFIX).catch((e) => { ready = null; throw e; }));
  return {
    native: true,
    async get(key) {
      await prepare();
      const value = await plugin.get(key, false, false);
      return typeof value === 'string' ? value : null;
    },
    async set(key, value) {
      await prepare();
      // set(key, data, convertDate, sync, access): iCloud 동기화 끔, 이 기기·잠금 해제 때만
      await plugin.set(key, String(value), false, false, WHEN_UNLOCKED_THIS_DEVICE);
    },
    async remove(key) {
      await prepare();
      await plugin.remove(key, false);
    },
  };
}
