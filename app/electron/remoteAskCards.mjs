// 폰 AI에게 묻기(remoteAi.mjs ask.*)가 받은 답의 카드와 확인된 번호를 이 Mac 이 폰마다 적어 두는 곳(main.mjs remoteAsk).
//   · ask.card: 폰은 카드 번호만 보내고, 실행은 여기 적은 카드 그대로(mayRunRemote 인 것만)
//   · 이어 묻기: 폰은 카드 번호와 앞선 묻기 번호만 보내고, 앞선 카드·확인된 번호는 여기 적은 그 폰의 기록으로만 다시 만들어요(폰이 보낸 내용은 믿지 않음)
// 다시 만든 값은 Mac 화면의 ask:start 와 같은 askPrior(ipcGuard.mjs)로 정리해요(카드 8장, 번호 50개 등 같은 한도).
import { actionById } from '../core/appActions.mjs';
import { askPrior } from './ipcGuard.mjs';

export const REMOTE_CARDS_MAX = 64;
export const REMOTE_KNOWN_MAX = 16;

/** 폰이 누를 수 있는 카드: 이 Mac 의 설정을 바꾸는 C·D(계정 설정인 밝기·강조색은 폰이 계정 설정 길로 바꿔요) */
export const mayRunRemote = (card) => ['C', 'D'].includes(card?.kind) && !!actionById(card.action) && !actionById(card.action).account;

export function createRemoteAskCards() {
  const cards = new Map(); // `${폰}:${카드 번호}` → { card, record, applying }
  const known = new Map(); // `${폰}:${묻기 번호}` → 확인된 번호
  return {
    /** 폰에 보낸 답 하나: 카드(모두)와 그 답의 확인된 번호를 그 폰의 것으로. 오래된 것부터 버려요 */
    keep(sid, list, run = null, knownIds = null) {
      if (!sid) return;
      for (const c of Array.isArray(list) ? list : []) {
        if (!['B', 'C', 'D'].includes(c?.kind) || typeof c.id !== 'string' || typeof c.action !== 'string') continue;
        cards.set(`${sid}:${c.id}`, { card: c, record: null, applying: null });
      }
      if (typeof run === 'string' && knownIds && typeof knownIds === 'object') known.set(`${sid}:${run}`, knownIds);
      while (cards.size > REMOTE_CARDS_MAX) cards.delete(cards.keys().next().value);
      while (known.size > REMOTE_KNOWN_MAX) known.delete(known.keys().next().value);
    },
    /** 그 폰에 보낸 카드 하나(다른 폰의 것은 찾지 못함) */
    get: (sid, id) => (sid ? cards.get(`${sid}:${id}`) || null : null),
    drop: (sid, id) => { cards.delete(`${sid}:${id}`); },
    /**
     * 이어 묻기의 앞선 카드·확인된 번호. ref = { cards: [번호], runs: [묻기 번호, 오래된 것부터] }(remoteAi.mjs askPriorRef).
     * 확인된 번호는 Mac 화면처럼 그것이 있는 마지막 답의 것. 참조가 없으면(옛 폰) null 이라 지금처럼 앞선 카드 없이 물어요.
     */
    prior(sid, ref) {
      if (!sid || !ref) return null;
      const ids = [...(ref.runs || [])].reverse().map((id) => known.get(`${sid}:${id}`)).find(Boolean);
      return askPrior({ cards: (ref.cards || []).map((id) => cards.get(`${sid}:${id}`)?.card).filter(Boolean), known: ids });
    },
    clear() { cards.clear(); known.clear(); },
  };
}
