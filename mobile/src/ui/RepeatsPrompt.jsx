import React, { useEffect, useState } from 'react';
import { agentLabel } from '@app/lib/format.js';
import { stopsAsk } from '@app/lib/roomExit.js';
import { useT } from '@app/lib/i18n.jsx';
import { ConfirmSheet } from './parts.jsx';

// 하려는 일이 Mac 에 남은 되풀이나 백그라운드 작업(jobs)을 멈추게 할 때의 물음(bridge/remote.js #orAsk 가 부름, what: 하려던 일). Mac 의 확인 창과 같은 글이에요.
export default function RepeatsPrompt({ room }) {
  useT(); // 언어를 바꾸면 다시 그려요
  const [asked, setAsked] = useState(null);
  useEffect(() => {
    let last = null;
    const ask = (n, jobs, what, { ai = '', ...more } = {}) => new Promise((resolve) => {
      last?.(false); // 묻는 것은 한 번에 하나
      last = resolve;
      setAsked({ what, stops: { jobs, repeats: n }, more: { ...more, name: agentLabel(ai) }, answer: (ok) => { if (last === resolve) last = null; setAsked(null); resolve(ok); } });
    });
    room.askStopRepeats = ask;
    return () => {
      if (room.askStopRepeats === ask) delete room.askStopRepeats;
      last?.(false);
      setAsked(null);
    };
  }, [room, room.epoch]);
  if (!asked) return null;
  const { title, go } = stopsAsk(asked.what, asked.stops, asked.more);
  return <ConfirmSheet open title={title} confirm={go} danger={false} onClose={() => asked.answer(false)} onConfirm={() => asked.answer(true)} />;
}
