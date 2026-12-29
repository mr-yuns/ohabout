// 봇의 "하는 일"에 사람이 적은 글을, 적은 그때 이 앱의 메모리에 받아 둬요.
// 봇 설정 저장은 그 창에서 방금 사람이 누른 것만 받아서(main.mjs needSvcBotInput), 적고 한참 뒤에 창을 닫거나 앱을 끄거나 알림을 눌러 떠나면 적던 글이 사라졌어요.
// 그래서 적을 때(그때는 방금 누름) 받아 두고, 늦게 온 저장은 받아 둔 글과 글자까지 같을 때만 받아요. 다른 설정이 그대로인지는 ipc.mjs saveSettings 가 서버의 지금 설정과 견줘요.
// 창마다 자리는 하나예요: 새 글이 앞 글을 바꾸고, 저장에 한 번 쓰면 없어져요. 디스크와 기록에는 남기지 않아요.
import { PURPOSE_MAX } from './policy.mjs';

export class TypedPurpose {
  #held = new Map(); // 창(webContents) → { who, botId, text }

  /** 받아 둬요. who: 지금 계정(로그인마다 달라요). 너무 긴 글은 받지 않고 앞 글도 없애요. */
  hold(contents, who, botId, text) {
    this.#held.delete(contents);
    if (!contents || !who || typeof text !== 'string' || text.length > PURPOSE_MAX) return false;
    this.#held.set(contents, { who, botId, text });
    return true;
  }

  /** 받아 둔 바로 그 글이면 그것(used 에 넘겨요), 아니면 null */
  find(contents, who, botId, text) {
    const held = this.#held.get(contents);
    return held && held.who === who && held.botId === botId && held.text === text ? held : null;
  }

  /** 아직 그 글을 받아 둔 채인지(기다리는 사이 로그아웃·화면 다시 읽기로 없앴거나 새 글로 바뀌었으면 아니에요) */
  has(contents, held) { return this.#held.get(contents) === held; }

  /** 저장에 썼으면 없애요. 그사이 새로 받아 둔 글은 그대로 둬요. */
  used(contents, held) { if (held && this.has(contents, held)) this.#held.delete(contents); }

  /** 창이 사라지거나 화면을 다시 읽음 */
  drop(contents) { this.#held.delete(contents); }

  /** 봇을 삭제함 */
  dropBot(botId) { for (const [contents, held] of this.#held) if (held.botId === botId) this.#held.delete(contents); }

  /** 로그아웃·계정 바꾸기 */
  clear() { this.#held.clear(); }
}
