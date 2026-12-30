import React, { useEffect, useState } from 'react';
import { agentLabel } from '@app/lib/format.js';
import { stopsAsk } from '@app/lib/roomExit.js';
import { useT } from '@app/lib/i18n.jsx';
import { ConfirmSheet } from './parts.jsx';

/**
 * 보내던 요청이 기다리는 물음 하나(room[slot] = ask(q) → Promise<boolean>). 묻는 것은 한 번에 하나이고, 새 물음이 뜨거나 화면을 떠나거나 로그인이 바뀌면 앞의 것은 false.
 * → { q, answer(ok) } | null
 */
export function useAsked(room, slot) {
  const [asked, setAsked] = useState(null);
  useEffect(() => {
    let last = null;
    const ask = (q) => new Promise((resolve) => {
      last?.(false);
      last = resolve;
      setAsked({ q, answer: (ok) => { if (last === resolve) last = null; setAsked(null); resolve(ok); } });
    });
    room[slot] = ask;
    return () => {
      if (room[slot] === ask) delete room[slot];
      last?.(false);
      setAsked(null);
    };
  }, [room, room.epoch, slot]);
  return asked;
}

// 하려는 일이 Mac 에 남은 되풀이나 백그라운드 작업(jobs)을 멈추게 할 때의 물음(bridge/remote.js #orAsk 가 부름, what: 하려던 일). Mac 의 확인 창과 같은 글이에요.
export default function RepeatsPrompt({ room }) {
  useT(); // 언어를 바꾸면 다시 그려요
  const asked = useAsked(room, 'askStopRepeats');
  if (!asked) return null;
  const { n, jobs, what, more: { ai = '', ...more } = {} } = asked.q;
  const { title, go } = stopsAsk(what, { jobs, repeats: n }, { ...more, name: agentLabel(ai) });
  return <ConfirmSheet open title={title} confirm={go} danger={false} onClose={() => asked.answer(false)} onConfirm={() => asked.answer(true)} />;
}
