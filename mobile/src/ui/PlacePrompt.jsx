// 찍은 위치를 빼지 못한 사진·동영상을 그대로 붙일지·보낼지 묻는 창(core/content.mjs askPlaces). 함께 고른 파일은 한 번에 묻고 이름을 보여 줘요. Mac 의 확인 창과 같은 글.
import React, { useEffect, useRef, useState } from 'react';
import { placeNames } from '@core/placeAsk.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { ConfirmSheet } from './parts.jsx';

export default function PlacePrompt({ room }) {
  const { t } = useT();
  const [asks, setAsks] = useState([]); // 답을 기다리는 것들 { answer, names, attaching }
  const last = useRef(null); // 닫히는 동안 글이 바뀌지 않게
  if (asks.length) [last.current] = asks;
  const { epoch } = room;
  useEffect(() => {
    const ask = ({ names, attaching }) => new Promise((answer) => { setAsks((cur) => [...cur, { answer, names, attaching }]); });
    room.askPlace = ask;
    return () => { if (room.askPlace === ask) room.askPlace = null; setAsks((cur) => { cur.forEach((x) => x.answer(false)); return []; }); };
  }, [room, epoch]);
  const answer = (ok) => { asks[0]?.answer(ok); setAsks((cur) => cur.slice(1)); };
  const { names = [], attaching } = last.current || {};
  return (
    <ConfirmSheet open={asks.length > 0} onClose={() => answer(false)} title={t(attaching ? 'core.content.placeAttachAsk' : 'core.content.placeLeft', { n: names.length })} note={placeNames(names)}
      confirm={t(attaching ? 'core.content.placeAttach' : 'core.content.placeSend')} danger={false} onConfirm={() => answer(true)} />
  );
}
