import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

// 지금 내 Mac 에 묻지 못하는 까닭의 짧은 말(사전 키). 폰의 어느 화면에서나 같은 까닭은 같은 말로 해요.
//   폰 사용 꺼짐: 켜져 있지만 Mac 설정에서 "폰에서 쓰기"를 끔 · Mac 없음: 이 계정으로 Mac 앱을 쓴 적이 없음 · Mac 꺼짐
//   켜져 있는데 답을 받지 못했을 뿐이면 꺼졌다고 하지 않고 "Mac이 응답하지 않아요."
// sid 를 주면 그 Mac 을 말해요(다른 Mac 이 켜져 있어도 그 Mac 은 꺼짐)
export function macWhy(remote, sid = '') {
  if (remote?.mac && (!sid || remote.mac.sid === sid)) return remote.phoneUseOff ? 'mobile.aiParts.phoneOff' : 'mobile.me.rulesMacNoAnswer';
  return remote?.macs?.length ? 'mobile.aiParts.macOffShort' : 'mobile.aiParts.noMacShort';
}
/** 띠(MacBanner)가 보이지 않는 시트 안에 둘 그 말(사전 키). 물을 수 있으면 '': 다시 이어져 지금 모습을 새로 받는 사이도 꺼진 것이 아니에요 */
export const macGone = (remote) => (remote?.mac && !remote.phoneUseOff ? '' : macWhy(remote));

/** 이 계정으로 Mac 앱을 쓴 적이 없는지(할 일이 꺼진 Mac 을 켜기가 아니라 Mac 연결). 목록을 받기 전에는 아직 몰라 거짓이에요 */
export const neverMac = (remote) => remote?.listed === true && !remote.macs.length;
/** 아직 받지 못한 내 Mac 목록이 곧 오는지. 서버와 오래 끊겼거나 실시간 연결이 막혔으면(remote.stuck) 기다려도 오지 않아 거짓이에요 */
export const macsComing = (remote) => remote?.listed === false && !remote.stuck;
const useMacList = (remote, see) => useSyncExternalStore(useCallback((fn) => { remote?.on?.('macs', fn); return () => remote?.off?.('macs', fn); }, [remote]), see, see);
export const useNeverMac = (remote) => useMacList(remote, () => neverMac(remote));
/** 지금 아는 Mac 이 없는지. 목록을 아직 받지 못한 것도 없는 것으로 봐요 */
export const useNoMacYet = (remote) => useMacList(remote, () => typeof remote?.listed === 'boolean' && !remote.macs.length);
/** on 인 동안 내 Mac 목록을 기다려요. 받았거나, 오지 않을 것이거나, ms 가 지나면 참 */
export function useMacsReady(remote, on, ms) {
  const wait = useMacList(remote, () => macsComing(remote)) && on;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!wait) return undefined;
    const timer = setTimeout(() => setLate(true), ms);
    return () => { clearTimeout(timer); setLate(false); };
  }, [wait, ms]);
  return !wait || late;
}
