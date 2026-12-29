// 오래 걸리는 게임 계산(구슬 경주 굴리기·공정성 다시 계산)을 화면 밖 일꾼(gameWork.worker.js)에 맡겨요(Mac·폰 공용).
// 예전에는 [보기]·[다시 보기]·결과 카드를 그리는 순간 메인 스레드에서 경주를 끝까지 굴려, 그동안 앱 전체가 멈췄어요.
// 일꾼을 만들 수 없는 곳(시험의 Node, 일꾼을 막는 환경)이나 일꾼이 실패하면, 화면을 한 번 그린 뒤(다음 차례에) 이 자리에서 계산해요.
import { verifyFairness } from '../../core/games/index.mjs';
import { computeRace } from './raceCalc.js';
import { TrustedWorker } from './workerUrl.js';

const LOCAL = {
  race: (arg) => computeRace(arg),
  verify: (arg) => ({ status: verifyFairness(arg).status }),
};

let worker = null;
let broken = false;
let seq = 0;
const pending = new Map(); // 번호 → { kind, arg, resolve, reject }

// 이 자리에서 계산: 지금 그리는 화면(창·불러오는 중 표시)이 먼저 보이게 다음 차례로 미뤄요.
function runHere(kind, arg) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try { resolve(LOCAL[kind](arg)); } catch (e) { reject(e); }
    }, 0);
  });
}

function giveUp() {
  broken = true;
  try { worker?.terminate(); } catch { /* 이미 끝남 */ }
  worker = null;
  const left = [...pending.values()];
  pending.clear();
  for (const p of left) runHere(p.kind, p.arg).then(p.resolve, p.reject);
}

function getWorker() {
  if (broken || typeof globalThis.Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    const Worker = TrustedWorker;
    worker = new Worker(new URL('./gameWork.worker.js', import.meta.url), { type: 'module' });
  } catch {
    broken = true;
    return null;
  }
  worker.onmessage = ({ data }) => {
    const p = pending.get(data?.id);
    if (!p) return;
    pending.delete(data.id);
    if (data.error) p.reject(new Error(data.error));
    else p.resolve(data.out);
  };
  // 일꾼 파일을 불러오지 못함 등: 남은 일은 이 자리에서 계산해요.
  worker.onerror = (e) => { e?.preventDefault?.(); giveUp(); };
  return worker;
}

/**
 * 일꾼에 일을 맡겨요. kind: 'race'(구슬 경주 기록) | 'verify'(공정성 다시 계산)
 * @returns {Promise<any>}
 */
export function runGameWork(kind, arg) {
  if (!LOCAL[kind]) return Promise.reject(new Error(`알 수 없는 일: ${kind}`)); // hangul-ok: developer error, never shown
  const w = getWorker();
  if (!w) return runHere(kind, arg);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { kind, arg, resolve, reject });
    try { w.postMessage({ id, kind, arg }); } catch { pending.delete(id); runHere(kind, arg).then(resolve, reject); }
  });
}

/** 시험용: 일꾼 없이 이 자리에서만 계산하게 해요. */
export function _noWorker() { broken = true; worker = null; }
