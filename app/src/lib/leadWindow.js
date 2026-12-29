// 같은 앱의 여러 창 가운데 한 창만 맡을 일(서버에 설정 올리기, lib/sharedPrefs.js). 주 창이 있으면 늘 주 창이고, 주 창이 닫히면 남은 별도 창 하나가 이어받아요.
// Web Locks 를 써요: 창이 닫히면(먹통이 돼 꺼져도) 자물쇠가 저절로 풀려 다음 창에 넘어가요. 멈추기만 한 창은 쥔 채로 있고, 주 창이 열릴 때만 가져가요(그 창은 깨어난 뒤에 알아요). Web Locks 가 없으면 주 창만 맡아요. 시험: test/leadWindow.test.mjs
/** @param {{ main: boolean, onLead?: () => void, locks?: LockManager }} o onLead: 별도 창이 이어받았을 때 · @returns {() => boolean} 지금 이 창이 맡는지 */
export function leadWindow({ main, onLead = () => {}, locks = globalThis.navigator?.locks }) {
  let lead = main;
  const ask = () => locks.request('ohabout-shared-settings', { steal: main }, () => {
    if (!main) { lead = true; onLead(); }
    return new Promise(() => {}); // 창이 닫힐 때까지
  }).catch((e) => {
    if (main) return;
    lead = false;
    if (e?.name === 'AbortError') void ask(); // 주 창이 다시 열려 가져감: 또 줄을 서요
  });
  if (locks) void ask();
  return () => lead;
}
