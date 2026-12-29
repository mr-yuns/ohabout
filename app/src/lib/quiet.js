// 단추에서 부르는 동작이 실패를 이미 알리고(토스트) 다시 던질 때, 받는 곳이 없어 "처리 안 된 거절"로 남지 않게 삼킵니다.
// 결과를 기다려 화면을 바꾸는 곳(고치기 칸·판정 카드 등)은 이 함수를 쓰지 않고 직접 try/catch 로 받습니다.
// 실패를 삼킨 Promise 를 돌려주므로, 처리 중 표시를 하는 단추(IconButton·BusyButton)는 끝날 때까지 돌아가는 모양을 보입니다.
export function quiet(p) {
  if (p && typeof p.then === 'function') return p.then(undefined, () => {});
  return undefined;
}
