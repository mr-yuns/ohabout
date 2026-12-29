// 사다리 게임(#12): 입력칸의 "사다리 게임" 단추로 여는 만들기 창(LadderDialog)과, 방 본문에 보이는 사다리 카드(LadderCard). 카드와 만들기 칸은 폰과 같이 쓰는 LadderParts.jsx 에 있어요.
// 사다리(참가자·결과·가로줄)는 만들 때 이 Mac 에서 정해 글과 함께 잠가 올립니다(core/ladder.mjs, core/content.mjs).
import React, { useEffect, useState } from 'react';
import { BusyButton, Modal } from '../ui.jsx';
import { cidKeeper } from '../lib/outbox.js';
import { gameCid } from '../lib/gameDrafts.js';
import { cardPosted } from '../lib/postedCard.js';
import { ladderHold, ladderPeople, ladderRequest, ladderRows, ladderStart } from '../lib/ladder.js';
import { useT } from '../lib/i18n.jsx';
import { LadderFace, LadderForm } from './LadderParts.jsx';

// post·cidOf·onPosted: AI 제안 미리보기(ActivityPreview)의 [수정]에서 열 때 넘깁니다. 고치지 않고 올리면 미리보기와 같은 전송 번호라 두 번 올라가지 않아요.
// kept: 쓰던 값(lib/ladder.js 의 상태), onKeep(값): 쓰는 대로 넘겨요. 처음 모습 그대로면 null.
export function LadderDialog({ roomId, members, me, draft, kept, onKeep, post, cidOf, onPosted, onBack, onClose }) {
  const { t } = useT();
  const people = ladderPeople(members, me);
  const [first] = useState(() => { const f = ladderStart({ draft, members, me }); return JSON.stringify([f.title, ladderRows(f)]); });
  const [s, setS] = useState(() => ladderStart({ kept, draft, members, me }));
  const rows = ladderRows(s, people);
  const content = [s.title, rows];
  // 쓴 내용: 처음 채워 둔 모습(AI 제안을 채운 창이면 그 제안)과 다를 때. 쓰던 값(kept)을 채워 연 창은 처음부터 쓴 내용이 있어요.
  const dirty = JSON.stringify(content) !== first;
  useEffect(() => { onKeep?.(dirty ? { ...s, rows } : null); }, [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const [cid] = useState(() => cidOf || (onKeep ? gameCid(me?.id, roomId, 'ladder') : cidKeeper()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hold = ladderHold({ title: s.title, rows }, t); // 아직 올릴 수 없는 까닭: 꺼진 [올리기]의 말풍선
  async function save() {
    const { ladder, error: problem } = ladderRequest({ title: s.title, rows }, t);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError('');
    const key = dirty ? content : 'draft';
    try {
      const payload = { kind: 'chat', body: '', ladder, clientId: cid(key) };
      await (post ? post(payload) : window.room.api('POST', `/api/rooms/${roomId}/messages`, payload));
      onPosted?.();
      if (!post) cardPosted(roomId);
      onClose();
    } catch (e) {
      cid.failed(key, e);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={t('games.names.ladder')} lockOutside lockEscape={busy} dirty={dirty}
      onClose={() => { if (!busy) onClose(); }} foot={(cancel) => <>
        {error && <p className="error-text" role="alert">{error}</p>}
        {onBack && <><button type="button" className="btn text gs-back" disabled={busy} onClick={onBack}>{t('games.gameUi.setup.back')}</button><span className="grow" /></>}
        <button className="btn text" disabled={busy} onClick={cancel}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('chat.poll.posting')} disabled={!!hold} why={hold} onClick={save}>{t('chat.ladder.post')}</BusyButton>
      </>}>
      <LadderForm s={s} set={(v) => { setS((cur) => ({ ...cur, ...v })); setError(''); }} people={people} meName={me?.name} busy={busy} />
    </Modal>
  );
}

// preview: 아직 올리지 않은 AI 제안(ActivityPreview.jsx). 첫 모습만 보이고 누를 수 없어요.
export function LadderCard({ ladder, aside, preview = false }) {
  const card = <LadderFace ladder={ladder} preview={preview} />;
  return aside ? <div className="mine-line">{aside}{card}</div> : card;
}
