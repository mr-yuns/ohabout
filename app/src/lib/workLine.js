// 화면 밖 일꾼에게 그림을 한 번에 하나씩 맡기는 줄(Mac 큰 그림 줄이기 imageShrink.js, 폰 붙인 사진 mobile/src/bridge/thumbWork.js).
// 큰 그림은 푸는 동안 한 장에 1GB 넘게 들어 함께 풀면 메모리가 치솟아요. 한꺼번에 넘기면 차례를 바꿀 수 없어서 맡길 것은 여기 두고, 앞의 것이 끝날 때마다 골라요.
/** 기다리는 사이 쓸 데가 없어져 하지 않은 일 */
export const NOT_NEEDED = 'not_needed';

/**
 * start(일): 일을 시켜 답(약속)을 돌려줌 · stop(): 멎은 일을 끊음 · ms: 한 장의 시간 한도. 넘으면 그 장만 실패로 하고 다음으로 가요
 * → (일, rank) => 답. rank(): 작을수록 먼저(같으면 온 차례대로), 0 보다 작으면 이제 쓸 데가 없음(하지 않고 버림)
 */
export function workLine({ start, stop, ms }) {
  let line = [];
  let live = null;
  const next = () => {
    if (live) return;
    const all = line;
    line = [];
    let best = null;
    for (const x of all) {
      x.at = x.rank();
      if (x.at < 0) { x.reject(Object.assign(new Error(NOT_NEEDED), { code: NOT_NEEDED })); continue; }
      line.push(x);
      if (!best || x.at < best.at) best = x;
    }
    if (!best) return;
    line.splice(line.indexOf(best), 1);
    live = best;
    const done = (tell, value) => { if (live !== best) return; clearTimeout(timer); live = null; tell(value); next(); };
    const timer = setTimeout(() => { stop(); done(best.reject, new Error('stuck')); }, ms);
    Promise.resolve().then(() => start(best.job)).then((v) => done(best.resolve, v), (e) => done(best.reject, e));
  };
  return (job, rank = () => 0) => new Promise((resolve, reject) => { line.push({ job, rank, resolve, reject }); next(); });
}
