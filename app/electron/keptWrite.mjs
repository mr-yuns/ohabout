// 이 Mac 에만 두는 것(다시 알림·스레드 숨김)을 설정 파일에 적는 길. 디스크가 가득 차 적지 못해도 사람이 한 일을 버리지 않아요.
// store.set 은 적기 전에 메모리부터 바꾸고, 못 적은 것은 다음에 무엇이든 적을 때 함께 적혀요. 그래서 여기서 멈추지 않으면 앱을 끌 때까지는 그대로 쓰여요.
// 끄면 사라질 수 있으니 사람이 누른 것(press)은 그것마다 한 번만 onLost 로 알리고, 앱이 스스로 적는 것은 기록만 남겨요(북마크와 같음, core/bookmarkSync.mjs).
import * as appLog from './appLog.mjs';

export class KeptWrite {
  #told = new Set();

  constructor({ store, key, onLost = () => {} }) {
    Object.assign(this, { store, key, onLost });
  }

  /** press: 사람이 누른 것의 이름(글·스레드마다). 없으면 조용히. 알림은 누른 화면의 말 다음에 보이게 한 박자 뒤에 가요. */
  set(value, press = '') {
    try {
      this.store.set(this.key, value);
      this.#told.clear();
    } catch (e) {
      if (!press) return appLog.warn('config', `${this.key} 를 적지 못했어요`, e); // hangul-ok: log
      if (this.#told.has(press)) return;
      this.#told.add(press);
      setTimeout(() => this.onLost(e), 0);
    }
  }
}
