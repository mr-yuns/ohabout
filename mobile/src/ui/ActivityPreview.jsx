// 폰 앱의 AI 투표·사다리·게임 제안 미리보기. 글 목록으로 보여 주고 [수정]·[올리기]를 둡니다(design.md 1.2).
// [수정](초안이면 [선택지 정하기]·[결과 정하기])은 제안을 채운 만들기 시트(PollSheet·LadderSheet·GameSetupSheet)를 열어요. 고치지 않고 올리면 [올리기]와 같은 전송 번호, 고쳐서 올리면 새 번호예요(lib/outbox.js cidKeeper).
// Mac 앱은 실제 카드 모양의 미리보기(app/src/components/ActivityPreview.jsx)를 씁니다. 전송 번호는 같은 규칙이라 어느 쪽에서 올려도 한 번만 올라갑니다.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { activityMessage, memberByName } from '@core/activityRequest.mjs';
import { gameModule } from '@core/games/index.mjs';
import { cardPosted } from '@app/lib/postedCard.js';
import { cidKeeper } from '@app/lib/outbox.js';
import { resultSummary } from '@core/ladder.mjs';
import { gameName } from '@app/lib/gameNames.js';
import { useT } from '@app/lib/i18n.jsx';
import { whenText } from '@app/lib/format.js';
import { gamePreviewLine, setupFromDraft } from '@app/lib/games.js';
import { lazyScreen } from '@app/lib/lazyScreen.jsx';
// 게임 설정 시트는 따로 받아요(Composer.jsx 와 같은 덩어리).
const GameSetupSheet = lazyScreen(() => import('./Game.jsx'), { pick: (m) => m.GameSetupSheet, where: 'gameSetup' });
import { PollSheet } from './Poll.jsx';
import { LadderSheet } from './Ladder.jsx';
import { errorText } from './parts.jsx';

// people·meId: 오목 상대 이름을 방 구성원 번호로 바꿀 때 써요(activityMessage 의 members·me).
// referee: 말놀이의 심판 = 제안을 쓴 AI 의 주인(Mac 과 같음)
// room·roomId: 이미 올린 제안인지 서버의 전송 기록으로 확인할 때 써요(방을 나갔다 와도 [올리기]가 살아나지 않게, Mac 과 같음)
export default function ActivityPreview({ proposal, post, sourceId, revision = 0, people = null, meId = null, referee = null, room = null, roomId = null }) {
  const { t } = useT();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const sending = useRef(false);
  const clientId = `activity-draft-${sourceId}-${revision}`;
  const canPost = !!post && !!proposal?.kind;
  useEffect(() => {
    if (!canPost || !roomId || !room?.api) return undefined;
    let alive = true;
    room.api('GET', `/api/rooms/${roomId}/messages/sent/${clientId}`)
      .then((r) => { if (alive && r?.messages?.length) setStatus('posted'); })
      .catch(() => {}); // 못 알아봐도 [올리기]는 그대로: 서버가 같은 전송 번호를 한 번만 받아요
    return () => { alive = false; };
  }, [canPost, room, roomId, clientId]);
  const cidOf = useMemo(() => cidKeeper(clientId), [clientId]);
  if (!proposal?.kind) return null;
  const { kind, draft } = proposal;
  const poll = kind === 'poll';
  const memberList = people ? [...people.entries()].map(([userId, p]) => ({ ...(p || {}), userId, name: p?.name, disabled: p?.disabled })) : null;
  async function publish(event) {
    event.stopPropagation();
    if (sending.current || status === 'posted') return;
    const activity = activityMessage(kind, draft, { members: memberList, me: meId, referee: referee ?? meId });
    // 그대로는 올릴 수 없는 제안이면 그 내용을 채운 만들기 시트를 열어요(Mac 과 같음)
    if (!activity) { if (game && !gameModule(draft.type)) setError(t('games.err.unavailable')); else setEditing(true); return; }
    sending.current = true;
    setStatus('posting');
    setError('');
    try {
      await post({ kind: 'chat', body: '', ...activity, clientId: cidOf('draft') });
      setStatus('posted');
      cardPosted(roomId);
    } catch (cause) {
      cidOf.failed('draft', cause);
      setError(errorText(cause));
      setStatus('');
    } finally {
      sending.current = false;
    }
  }
  // 2026-11 개편: 한 겹 카드. 머리(종류 칩) / 제목 + 고르는 방식 / 선택지(앞에 고르기 표시) / 발(주 단추 하나).
  // 게임 제안(kind:"game"): 종류·제목과 한 줄(돌림판 항목·목표)을 보이고 [올리기]로 올려요(돌림판은 바로 돌고 나머지는 모집 카드, 무작위는 서버가 정함).
  const game = kind === 'game';
  const incomplete = proposal.incomplete === true;
  const done = status === 'posted'; // 올린 뒤에는 '미리보기'·'초안'이라고 하지 않아요(MA3c-10)
  const label = done ? (game ? gameName(draft.type) : poll ? t('misc.act.poll') : t('misc.act.ladder')) : game ? t('mobile.activity.previewOf', { name: gameName(draft.type) }) : incomplete ? (poll ? t('mobile.activity.pollDraft') : t('mobile.activity.ladderDraft')) : poll ? t('mobile.activity.pollPreview') : t('mobile.activity.ladderPreview');
  const note = done ? t('mobile.activity.notePosted') : '';
  const edit = (e) => { e.stopPropagation(); setError(''); setEditing(true); };
  const sheet = { open: editing, post, cidOf, onPosted: () => { setStatus('posted'); setError(''); cardPosted(roomId); }, onClose: () => setEditing(false) };
  return <div className={`activity-preview${status === 'posted' ? ' posted' : ''}`}>
    <strong className="act-kind">{label}</strong>
    <div className="act-title">
      <span>{poll ? draft.question : game ? draft.title || gameName(draft.type) : draft.title || t('mobile.activity.ladderGame')}</span>
      {poll ? <span className="act-mode"> · {draft.multi ? t('chat.poll.multi') : t('mobile.activity.pickOne')}</span> : null}
    </div>
    {poll ? <>
      {draft.options?.length ? <ul className="act-options">{draft.options.map((option) => <li key={option}><span className={`act-mark${draft.multi ? ' multi' : ''}`} aria-hidden="true" />{option}</li>)}</ul> : null}
      {draft.closesAt ? <div className="hint">{t('mobile.activity.closes', { date: whenText(draft.closesAt) })}</div> : null}
    </> : game ? <>
      {gamePreviewLine(draft) ? <div className="act-line">{gamePreviewLine(draft)}</div> : null}
      {draft.players?.length ? <div className="act-line">{t('mobile.activity.players', { names: draft.players.join(', ') })}</div> : null}
    </> : <>
      <div className="act-line">{t('mobile.activity.players', { names: draft.players.join(', ') })}</div>
      {!incomplete && <div className="act-line">{t('mobile.activity.results', { summary: resultSummary(draft.results) })}</div>}
    </>}
    {note || post ? <div className="act-foot">
      <span className="act-note">{note}</span>
      {/* 초안(선택지·결과를 아직 정하지 않음)은 만들기 시트를 채워 여는 단추 하나만, 올린 뒤에는 단추 없이 왼쪽 글만 */}
      {post && !status ? <button type="button" className={`btn sm${incomplete ? ' primary' : ''}`} onClick={edit}>{incomplete ? (poll ? t('misc.act.pickOptions') : t('misc.act.pickResults')) : t('common.edit')}</button> : null}
      {post && !incomplete && !done ? <button type="button" className="btn primary sm" disabled={!!status} onClick={publish}>{status === 'posting' ? t('misc.act.posting') : t('misc.act.post')}</button> : null}
    </div> : null}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {game && editing ? <GameSetupSheet open type={draft.type} members={memberList || []} me={{ id: meId, name: people?.get?.(meId)?.name || '' }}
      initial={setupFromDraft(draft, { opponent: draft.type === 'omok' ? memberByName(draft.opponent, memberList, meId) : null, referee: referee ?? meId })}
      submit={post} cidOf={cidOf} onPosted={sheet.onPosted} onClose={sheet.onClose} toast={null} /> : null}
    {poll && post ? <PollSheet {...sheet} draft={draft} /> : null}
    {kind === 'ladder' && post ? <LadderSheet {...sheet} draft={draft} members={memberList || []} me={{ id: meId, name: people?.get?.(meId)?.name || '' }} /> : null}
  </div>;
}
