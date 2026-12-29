// 채널·워크스페이스를 나가거나 삭제할 때, 새 작업을 시작할 때, 보내는 자료를 모두 철회할 때의 확인 창: 이 Mac 에서 끊기는 하던 일(나가기·삭제)·백그라운드 작업·되풀이가 있으면 함께 말해요(없으면 그대로).
// rooms: 떠나는 채널 번호(하나 또는 여럿) · space: 떠나는 워크스페이스 번호(그 안의 채널은 Mac 이 찾아 세요: 화면은 채널을 나눠 받아 모두 알지 못함). ai: 그 플랫폼의 것만. consent: 보내는 자료를 모두 철회.
// 나머지 값은 Confirm 과 같고, onConfirm 은 창이 말한 수를 받아요.
// 수를 받은 뒤에 창을 띄워 읽는 사이 글이 바뀌지 않게 하고, 오래 걸리면 창을 먼저 띄워 다 셀 때까지 동작 단추를 처리 중으로 두고, 글이 붙은 바로 뒤의 누름도 받지 않아요(ui.jsx ConfirmCard).
import React, { useEffect, useState } from 'react';
import { Confirm } from '../ui.jsx';
import { withStops } from '../lib/roomExit.js';

const SOON_MS = 200;

export function ExitConfirm({ rooms = [], space = null, ai, consent = false, title, onConfirm, ...rest }) {
  const [stops, setStops] = useState(undefined);
  const [late, setLate] = useState(false);
  const ids = [rooms].flat().join();
  useEffect(() => {
    let live = true;
    const done = (x) => { if (live) setStops(x || null); };
    const timer = setTimeout(() => setLate(true), SOON_MS);
    Promise.resolve(consent ? window.room.aiConsentStops() : space ? window.room.aiSpaceStops(space) : ids ? window.room.aiRoomStops(ids.split(',').map(Number), ...(ai ? [ai] : [undefined, true])) : null).then(done, () => done(null));
    return () => { live = false; clearTimeout(timer); };
  }, [ids, space, ai, consent]);
  const wait = stops === undefined;
  return wait && !late ? null : <Confirm title={withStops(title, stops)} wait={wait} onConfirm={() => onConfirm(stops)} {...rest} />;
}
