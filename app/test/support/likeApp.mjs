/** 가짜 승인도 진짜 앱(main.mjs waitForApproval)처럼: 멈추면 오류가 아니라 'deny' 로 끝나고, 이미 멈춘 뒤면 묻지 않고 'deny' 예요. */
export const likeApp = (ask) => async (req) => {
  const { signal } = req;
  if (signal?.aborted) return 'deny';
  let stop;
  const stopped = new Promise((done) => { stop = () => done('deny'); signal?.addEventListener('abort', stop, { once: true }); });
  try { return await Promise.race([ask(req), stopped]); } finally { signal?.removeEventListener('abort', stop); }
};
