// 채널을 열었을 때 안 읽은 글이 많으면 머리 아래에 뜨는 "안 읽은 메시지 N개 · 요약"(Mac 의 MissedStrip 과 같은 조건·같은 말).
// 요약은 내 Mac 의 봇이 하고(원격 room.summarize), 결과는 나만 보는 작업 공간에 남아요. 켜진 Mac 이 없으면 권하지 않아요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { missedOf } from '@app/lib/missed.js';
import { useT } from '@app/lib/i18n.jsx';
import { useMacs } from './AiParts.jsx';
import { askSummary } from './catchUp.js';
import { Icon, IconButton, Spinner, errorText, haptic } from './parts.jsx';

const NO_REMOTE = { macs: [], on() {}, off() {} };
const done = new Map(); // `계정:채널` → 요약했거나 닫은 때의 마지막 글(그 앞은 다시 권하지 않음)

/** lastId: 그 채널의 마지막 글(목록이 아는 것. 안 읽은 글이 많으면 읽은 쪽에 없어요) → { chip: 줄(없으면 null), read(방을 읽은 답, 이 화면이 읽음으로 알린 곳): 권할지 새로 정함 } */
export function useMissed({ room, roomId, userId, archived, lastId = 0, toast, onOpen }) {
  const { t } = useT();
  const { mac, live, off } = useMacs(room.remote || NO_REMOTE);
  const [missed, setMissed] = useState(null); // { roomId, afterId, count, last, ai }
  const [busy, setBusy] = useState(false);
  const here = useRef(''); // 이 화면이 보고 있는 채널(나갔으면 빈 값)
  useEffect(() => { here.current = roomId; return () => { here.current = ''; }; }, [roomId]);
  const key = `${userId}:${roomId}`;
  // 그사이 읽음이 됐으면(null) 떠 있는 줄은 그대로 둬요(Mac 과 같음)
  const read = useCallback((out, readTo = 0) => {
    if (out?.me?.userId !== userId) return;
    const m = missedOf(out, { count: out.unreadCount || 0, readTo, doneTo: done.get(key) || 0, meId: userId });
    if (m) setMissed({ ...m, roomId, last: out.messages?.at(-1)?.id || 0, ai: out.me.ai });
  }, [roomId, userId, key]);
  const over = () => { done.set(key, Math.max(done.get(key) || 0, missed.last, lastId)); setMissed(null); };
  const run = async () => {
    if (busy) return;
    haptic('tap');
    setBusy(true);
    try {
      const out = await askSummary(room, { roomId, ai: missed.ai, afterId: missed.afterId });
      if (!out) return;
      over();
      if (here.current === roomId) onOpen(); // 기다리는 사이 채널을 나갔으면 작업 공간을 열지 않아요
      if (out.held) toast(t('chat.room.summaryHeld', { n: out.held }));
    } catch (e) {
      haptic('bad');
      toast(errorText(e), 'bad');
    } finally { setBusy(false); }
  };
  const shown = missed?.roomId === roomId && missed.ai && missed.ai !== 'none' && !archived && mac && live && !off && onOpen;
  return { read, chip: shown ? (
    <div className="room-chips missed-strip">
      <button type="button" className="missed-chip" aria-busy={busy || undefined} onClick={run}>
        <span className="missed-icon" aria-hidden="true"><Icon.Chat size={16} /></span>
        <span className="missed-text">{t('chat.room.unreadN', { n: missed.count })}</span>
        {busy ? <Spinner small /> : <span className="missed-go">{t('chat.room.summarize')}</span>}
      </button>
      <IconButton icon="Close" size={16} label={t('chat.room.summaryClose')} onClick={over} />
    </div>
  ) : null };
}
