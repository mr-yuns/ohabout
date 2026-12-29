// 사다리 게임(폰): 방 본문에 보이는 사다리 카드(LadderCard)와 만들기 시트(LadderSheet, 게임 고르기 › 사다리, 결정 41). 카드와 만들기 칸은 Mac 과 같은 LadderParts.jsx 를 써요.
// 사다리(참가자·결과·가로줄)는 만든 사람의 앱이 정해 글과 함께 잠가 올리고(core/ladder.mjs, core/content.mjs), 서버는 사다리인지도 몰라요.
import React, { useEffect, useRef, useState } from 'react';
import { LADDER_MIN } from '@core/ladder.mjs';
import { ladderPeople, ladderRequest, ladderRows, ladderStart } from '@app/lib/ladder.js';
import { LadderFace, LadderForm } from '@app/components/LadderParts.jsx';
import { cidKeeper } from '@app/lib/outbox.js';
import { gameCid } from '@app/lib/gameDrafts.js';
import { cardPosted } from '@app/lib/postedCard.js';
import { useT } from '@app/lib/i18n.jsx';
import { Busy, Sheet, SheetFooter, askClose, errorText, haptic } from './parts.jsx';
import './ladder.css';

export const LadderCard = ({ ladder }) => <LadderFace ladder={ladder} phone haptic={haptic} />;

/**
 * 사다리 만들기 시트(Mac LadderDialog 와 같은 칸·같은 검사·같은 요청). 참가자는 대화 구성원으로 채워 두고, 당첨은 한 명이에요.
 * draft·post·cidOf·onPosted: AI 제안 미리보기(ActivityPreview)에서 열 때. 고치지 않고 올리면 미리보기와 같은 전송 번호예요.
 * kept: 쓰던 값(lib/ladder.js 의 상태), onKeep(값): 쓰는 대로 넘겨요. 처음 모습 그대로면 null.
 */
export function LadderSheet({ open, room, roomId, members = [], me, draft = null, kept = null, onKeep = null, post = null, cidOf = null, onPosted = null, onBack = null, onClose }) {
  const { t } = useT();
  const [s, setS] = useState(() => ladderStart({ draft, members, me }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false); // 올리는 동안 나가는 길을 꺼요(게임 설정 시트와 같음)
  const cid = useRef(null);
  const clean = useRef('');
  const people = ladderPeople(members, me);
  const textOf = (v) => JSON.stringify([v.title, ladderRows(v, people)]);
  useEffect(() => {
    if (!open) return;
    clean.current = textOf(ladderStart({ draft, members, me }));
    cid.current = cidOf || (onKeep ? gameCid(me?.id, roomId, 'ladder') : cidKeeper());
    setS(ladderStart({ kept, draft, members, me })); setError('');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = ladderRows(s, people);
  // 쓴 내용: 처음 채워 둔 모습(AI 제안을 채운 창이면 그 제안)과 다를 때. 쓰던 값(kept)을 채워 연 창은 처음부터 쓴 내용이 있어요.
  const dirty = textOf(s) !== clean.current;
  useEffect(() => { if (open) onKeep?.(textOf(s) !== clean.current ? { ...s, rows } : null); }, [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    const { ladder, error: problem } = ladderRequest({ title: s.title, rows }, t);
    if (problem) { setError(problem); return; }
    setError('');
    const content = dirty ? [s.title, rows] : 'draft';
    setBusy(true);
    try {
      const body = { kind: 'chat', body: '', ladder, clientId: cid.current(content) };
      await (post ? post(body) : room.api('POST', `/api/rooms/${roomId}/messages`, body));
      haptic('ok');
      onPosted?.();
      if (!post) cardPosted(roomId);
      onClose();
    } catch (e) { cid.current.failed(content, e); setError(errorText(e)); throw e; } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} dirty={dirty} locked={busy} onClose={onClose} title={t('games.names.ladder')}>
      {open ? <LadderForm s={s} set={(v) => { setS((cur) => ({ ...cur, ...v })); setError(''); }} people={people} meName={me?.name} phone haptic={haptic} /> : null}
      <SheetFooter>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="sheet-actions">
          {onBack ? <button type="button" className="btn text lg" disabled={busy} onClick={() => { haptic('tap'); onBack(); }}>{t('games.gameUi.setup.back')}</button>
            : <button type="button" className="btn text lg" disabled={busy} onClick={(e) => { haptic('tap'); askClose(e); }}>{t('common.cancel')}</button>}
          <Busy className="btn primary lg ladder-post" disabled={rows.length < LADDER_MIN} onClick={save}>{t('chat.ladder.post')}</Busy>
        </div>
      </SheetFooter>
    </Sheet>
  );
}
