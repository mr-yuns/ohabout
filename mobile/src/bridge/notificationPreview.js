import { toBase64url } from '@core/e2ee.mjs';
import { getLocale, onLocaleChange } from '@core/i18n/index.mjs';
import { validNotificationSession } from './push.js';

// 알림 확장에 개인·서명 열쇠는 건네지 않습니다. 현재 로그인과 참여 중인 방의 열쇠만
// OS 보호 저장소에 복사합니다. 순서를 직렬화해 로그아웃 뒤 늦은 쓰기가 남지 않게 합니다.
export class NativeNotificationPreview {
  constructor(plugin = null) {
    this.plugin = plugin;
    this.pending = Promise.resolve();
    this.version = 0;
    this.generation = 0;
    this.last = null; // 마지막 update 인자: 언어가 바뀌면 같은 값으로 다시 저장해 알림 확장이 새 언어를 쓰게 함
    if (plugin) onLocaleChange(() => { if (this.last) this.update(this.last); });
  }

  update(args) {
    const { serverUrl, token, userId, notificationSession, vault } = args;
    if (!this.plugin || !token || !userId || !validNotificationSession(notificationSession) || !vault.unlocked) return Promise.resolve(false);
    this.last = args;
    const generation = this.generation;
    const keys = {};
    for (const [roomId, versions] of vault.roomKeys) {
      if (!vault.rooms.get(roomId)?.joined) continue;
      for (const [version, key] of versions) keys[`${roomId}:${version}`] = toBase64url(key);
    }
    // locale: 앱에서 고른 언어. 앱이 꺼져 있을 때 네이티브가 알림 글(대체 문구·사진 N장 등)의 언어를 고르는 데 씁니다(ios PreviewText, android PreviewText).
    const session = { serverUrl, token, userId, notificationSession, keys, locale: getLocale() };
    return this.pending = this.pending.catch(() => {}).then(async () => {
      if (generation !== this.generation) return false;
      try {
        const result = await this.plugin.setSession({ session });
        if (generation !== this.generation) return false;
        this.version = result?.version === 1 ? 1 : 0;
        return this.version === 1;
      } catch {
        // 잠깐의 실패(키체인이 잠시 잠김 등)로 미리보기 판을 0 으로 내리지 않아요: 내리면 서버가 본문 미리보기 없이 보내요.
        // 판을 내리는 것은 로그아웃·열쇠 지우기(clear)와 네이티브가 0 이라고 답할 때만이에요.
        return false;
      }
    });
  }

  clear() {
    this.last = null;
    this.generation++;
    this.version = 0;
    if (!this.plugin) return Promise.resolve();
    return this.pending = this.pending.catch(() => {}).then(() => this.plugin.clearSession());
  }
}
