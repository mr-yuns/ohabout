// 구슬 경주 계산 한 번(메인 스레드·일꾼 공용). 씨앗·salt·게임 번호·설정이 같으면 어디서 돌려도 같은 기록이에요.
import { makeRand } from '../../core/games/random.mjs';
import { simulate } from '../../core/games/marble/engine.mjs';

/** 일꾼에 넘길 값(게임 전체 대신 계산에 쓰는 것만) */
export const raceInput = (game) => ({
  seed: game.seed, salt: game.salt || '', gameId: game.id, map: game.config?.map, n: game.config?.count, rule: game.config?.rule || 'first',
});

/** 경주 하나를 끝까지 계산해 그리기 기록과 함께 돌려줘요. */
export function computeRace({ seed, salt, gameId, map, n, rule }) {
  const rand = makeRand({ seed, salt, gameId, step: 0 });
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const sim = simulate({ map, n, rule, rand, record: true });
  return { sim, simMs: (typeof performance !== 'undefined' ? performance.now() : 0) - t0 };
}

/** 일꾼에서 넘길 때 복사 대신 옮길 큰 배열들 */
export function raceTransfer(out) {
  const rec = out?.sim?.rec;
  return rec ? [rec.pos?.buffer, rec.ticks?.buffer, rec.rates?.buffer].filter(Boolean) : [];
}
