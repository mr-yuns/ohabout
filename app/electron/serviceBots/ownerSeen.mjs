// 이 Mac 이 "주인이 저장한 것"으로 확인한 봇 설정·트리거 지시문을 기억해요(내용이 아니라 해시만).
// 비밀번호를 다시 정하면 새 기기는 봇 설정에 주인 서명을 하지 못해요(core/keyCarry.mjs takeCarry: 옮겨 온 서명을 맞춰 볼 값이 없음).
// 그때도 내용이 전에 이 Mac 에서 서명이 맞던 것과 같으면 묻지 않고 그대로 돌리고, 달라졌을 때만 한 번 물어요(runner.mjs #ownerCheck).
//   줄 하나 = 'svcbot:번호' · 'svctrig:번호' → { ok: 마지막으로 확인한 내용, rev: 그 판, top: 본 가장 큰 판, no: 주인이 허용하지 않은 내용, quiet: 이때까지는 묻지 않음 }
// 마지막 내용 하나만 기억해, 서버가 예전에 쓰던 다른 설정으로 되돌려 놓아도 그대로 돌지 않아요. 주인 서명이 맞는 옛 판을 다시 줘도 같아요(전에 허락했던
// 더 넓은 권한으로 되돌아가지 않게). 서버를 백업으로 되돌리면 판이 정말 낮아질 수 있는데, 그때는 안전 모드로 돌고 이 Mac 에서 다시 저장하면 풀려요.
// 허용하지 않은 뒤 하루는 내용이 또 달라도 묻지 않아요. 실행마다 조금씩 바꿔 넣어 허용할 때까지 계속 묻게 하지 못하게요(그동안은 다시 저장하라는 알림만).
import { ownedMark } from '../../core/sealed.mjs';

const QUIET_MS = 24 * 3600e3;

const memory = () => { const m = new Map(); return { get: (key) => m.get(key), set: (key, v) => m.set(key, v) }; };

export class OwnerSeen {
  /** @param {{ get:(key:string) => {ok?:string, no?:string, quiet?:number}|undefined, set:(key:string, v:object) => void }} [store] main.mjs 는 앱 설정 저장소(서버·사용자마다) */
  constructor(store = memory(), now = Date.now) { Object.assign(this, { store, now }); }

  #get(key) { try { return this.store.get(key) || {}; } catch { return {}; } }

  /**
   * openOwned 가 푼 값을 주인이 저장한 것으로 봐도 되는지. 서명이 맞으면 그 내용을 기억해요.
   * @param {{ value:any, signed:boolean, bad:boolean }} o @param {number} rev 그 값의 판
   * @returns {'yes'|'no'|'changed'|'new'} yes 주인 것 · no 아님(주인이 허용하지 않았거나 서명이 틀림. 묻지 않음) · changed 기억과 다름 · new 기억이 없음
   */
  of(key, o, rev) {
    const seen = this.#get(key), mark = ownedMark(key, o.value);
    // top 까지는 이미 지나간 번호라, 되돌려진 뒤 다시 저장해 판이 낮아졌어도(allow) 그 사이 판의 다른 내용은 한 번 물어요.
    if (o.signed && (seen.ok === mark || !(rev <= Math.max(seen.rev || 0, seen.top || 0)))) {
      this.#keep(key, mark, Math.max(seen.rev || 0, rev));
      return 'yes';
    }
    if (seen.ok === mark) return 'yes';
    if (rev <= (seen.rev || 0) || seen.no === mark || o.bad || (seen.quiet > this.now() && seen.quiet <= this.now() + QUIET_MS)) return 'no';
    return seen.ok ? 'changed' : 'new';
  }

  /** 주인이 이 Mac 에서 저장했거나 확인 카드에서 허용한 내용 */
  allow(key, value, rev) { this.#keep(key, ownedMark(key, value), rev); }

  #keep(key, ok, rev) {
    const seen = this.#get(key), top = Math.max(seen.top || 0, rev);
    if (seen.ok !== ok || seen.rev !== rev || seen.top !== top) this.store.set(key, { ok, rev, top });
  }

  refuse(key, value) { this.store.set(key, { ...this.#get(key), no: ownedMark(key, value), quiet: this.now() + QUIET_MS }); }
}
