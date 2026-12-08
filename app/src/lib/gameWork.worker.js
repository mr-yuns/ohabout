// 게임 계산 일꾼(Web Worker, Mac·폰 공용). 화면(메인 스레드)을 막지 않게 오래 걸리는 계산을 여기서 해요(lib/gameWork.js 가 부름).
// - race: 구슬 경주를 끝까지 굴려 그리기 기록을 만들어요(lib/marble.js raceOf 와 같은 계산).
// - verify: 끝난 게임을 처음부터 다시 계산해 서버 결과와 맞춰 봐요(공정성 확인, core/games verifyFairness).
// 같은 엔진·같은 뽑기라 메인 스레드에서 계산한 것과 결과가 같아요.
import { verifyFairness } from '../../core/games/index.mjs';
import { computeRace, raceTransfer } from './raceCalc.js';

self.onmessage = ({ data }) => {
  const { id, kind, arg } = data || {};
  try {
    if (kind === 'race') {
      const out = computeRace(arg);
      self.postMessage({ id, out }, raceTransfer(out));
    } else if (kind === 'verify') {
      const check = verifyFairness(arg);
      // 뽑기 목록(draws)은 화면에 보이지 않아 보내지 않아요.
      self.postMessage({ id, out: { status: check.status, reason: check.reason } });
    } else self.postMessage({ id, error: `알 수 없는 일: ${kind}` }); // hangul-ok: developer error, never shown
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) });
  }
};
