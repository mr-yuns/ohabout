// 큰 사진·동영상·파일을 줄이는 일의 차례·진행·그만두기(폰과 공용). 줄이는 부품은 work 로 받아요: Mac lib/videoFit.js, 폰 bridge/videoFit.js.
//   · 붙인 파일 하나(key)에 일은 하나예요: 입력칸에서 줄이던 것을 보내면 보낼 줄이 그 일을 이어받아요. 같은 갈래(lane)끼리는 한 번에 하나씩 차례로 해요: 사진이 동영상을 기다리지 않게 갈래를 나눠요.
//   · 그만두면 부품의 답을 기다리지 않고 바로 끝나요.
import { useSyncExternalStore } from 'react';

const cancelled = () => Object.assign(new Error(''), { code: 'cancelled' });

/**
 * work(blob, 번호, { key, or, at }) → 새 File. or(약속): 그만두면 바로 끝나는 약속, at(0~1): 어디까지 했는지. 번호는 할 때마다 새것
 * lane(blob): 갈래의 이름 · same(blob): 줄일 것이 없으면 참인 약속. 앞의 일을 기다리지 않고 바로 그 파일로 끝나요 · stop(번호): 부품에 그만두라고 하고 쓴 것을 치움 · problem(오류, 이름) → 사람에게 보일 오류 · onNames([[key, 이름]]): 하는 중인 것이 바뀜
 */
export function createFits({ work, stop, problem, lane = () => '', same = null, onNames = () => {} }) {
  const jobs = new Map(); // key → { name, part, stop, done }
  const fns = new Set();
  const tell = () => { for (const fn of [...fns]) fn(); };
  const named = () => onNames([...jobs].map(([key, j]) => [key, j.name]));
  const queues = new Map(); // 갈래 → 앞의 일
  const part = (keys) => {
    const parts = keys.map((key) => jobs.get(key)?.part).filter((x) => x != null);
    return parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : null;
  };
  const on = (fn) => { fns.add(fn); return () => fns.delete(fn); };
  const api = {
    /** 파일 하나를 한도 안으로 줄여요. 같은 key 로 이미 하는 중이면 그 약속. → 새 File */
    fit(blob, key) {
      if (jobs.has(key)) return jobs.get(key).done;
      const job = { name: blob.name, part: 0, stopped: false };
      const id = crypto.randomUUID();
      let fail;
      const over = new Promise((_, no) => { fail = no; });
      over.catch(() => {});
      const or = (p) => Promise.race([p, over]);
      const at = (now) => { if (!job.stopped && now - job.part >= 0.02) { job.part = Math.min(1, now); tell(); } };
      const end = () => { job.over = true; if (jobs.get(key) === job) { jobs.delete(key); tell(); if (!job.quiet) named(); } };
      job.stop = (quiet = false) => { if (job.stopped) return; job.stopped = true; job.quiet = quiet; stop(id); end(); fail(cancelled()); };
      const mine = lane(blob);
      const run = (queues.get(mine) || Promise.resolve()).then(() => { if (job.stopped) throw cancelled(); return job.over ? blob : work(blob, id, { key, or, at }); });
      queues.set(mine, run.then(() => {}, () => {}));
      job.done = or(same ? same(blob).then((x) => (x ? blob : run)) : run).then((file) => { end(); return file; }, (e) => { end(); throw problem(e, blob.name); });
      job.done.catch(() => {});
      jobs.set(key, job);
      tell();
      named();
      return job.done;
    },
    /** 이 파일들(key)만 그만두기 */
    stop: (keys) => { for (const key of keys) jobs.get(key)?.stop(); },
    /** 로그인이 바뀜: 모두 그만둠. 하던 이름(onNames)은 그대로 둬, 같은 계정으로 돌아오면 알릴 수 있어요 */
    stopAll: () => { for (const job of [...jobs.values()]) job.stop(true); },
    /** 이 파일들 가운데 줄이는 중인 것이 어디까지 왔는지(0~1, 여럿이면 평균). 없으면 null */
    part,
    /** 그리기: 이 파일들의 고리만 다시 그려요 */
    use: (keys) => { const now = () => part(keys); return useSyncExternalStore(on, now, now); },
  };
  return api;
}
