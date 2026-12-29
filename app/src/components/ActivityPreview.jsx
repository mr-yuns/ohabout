// AI 답에 붙은 투표·사다리 제안(```ohabout-activity, core/activityRequest.mjs)을 실제 카드 모양으로 미리 보여 줍니다.
// [올리기]는 제안 그대로 채널 본문에 올리고, [수정]은 제안을 채운 만들기 창(PollDialog·LadderDialog·게임 설정 창 GameSetupDialog)을 엽니다.
// 처음 올리는 내용이 제안의 전송 번호(clientId)를 가져, 두 길 가운데 어느 쪽으로 올려도 한 번만 올라가고 다시 그려도 서버의 전송 기록으로 "올렸어요"를 되찾습니다. 답을 못 받은 뒤 고쳐서 올리면 새 번호예요(lib/outbox.js cidKeeper).
// 투표·사다리는 채널 본문에만 올라가므로(core/content.mjs) 스레드 안의 제안도 채널 본문에 올립니다.
// 폰 앱은 카드 모양이 없어 글 목록 미리보기(mobile/src/ui/ActivityPreview.jsx)를 따로 씁니다.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, Icon } from '../ui.jsx';
import { activityMessage, memberByName } from '../../core/activityRequest.mjs';
import { gameModule } from '../../core/games/index.mjs';
import { cardPosted } from '../lib/postedCard.js';
import { cidKeeper } from '../lib/outbox.js';
import { LADDER_ROWS, shuffled } from '../../core/ladder.mjs';
import { secureRandom } from '../lib/ladder.js';
import { PollCard, PollDialog } from './Poll.jsx';
import { LadderCard, LadderDialog } from './Ladder.jsx';
import { useBotConsent } from './BotConsent.jsx';
import { GameIcon } from './GameIcon.jsx';
import { lazyScreen } from '../lib/lazyScreen.jsx';
// 게임 화면은 따로 받아요(Message.jsx 와 같은 덩어리).
const GameCard = lazyScreen(() => import('./Game.jsx'), { pick: (m) => m.GameCard, where: 'gameCard' });
const GameSetupDialog = lazyScreen(() => import('./Game.jsx'), { pick: (m) => m.GameSetupDialog, where: 'gameSetup' });
import { gameName } from '../lib/gameNames.js';
import { setupFromDraft } from '../lib/games.js';
import { useT } from '../lib/i18n.jsx';
import './activity.css';

/** 미리보기 카드에 그릴 사다리: 결과 순서를 한 번 섞어 둡니다(적은 순서대로면 첫 참가자에게 첫 결과가 걸린 것처럼 보임). 가로줄은 가려져 있어 그리지 않습니다. */
export const previewLadder = (draft, rand = secureRandom) => ({
  title: draft.title, players: draft.players, results: shuffled(draft.results, rand), rows: LADDER_ROWS, rungs: [],
});

export const activityClientId = (sourceId, revision = 0) => `activity-draft-${sourceId}-${revision}`;

// members·meId: 오목 상대 이름을 방 구성원 번호로 바꿀 때 써요(activityMessage). 없으면 '누구나 도전'으로 올라가요.
// referee: 심판이 있어야 하는 게임(말놀이)의 심판 = 제안을 쓴 AI 의 주인(내 AI 창의 제안이면 나). 서버가 AI 연결·심판 스위치를 다시 확인해요.
// me: 게임 [수정] 설정 창의 '나'({ id, name }). 없으면 구성원 줄에서 찾아요.
export default function ActivityPreview({ proposal, post, sourceId, revision = 0, roomId, inThread = false, members = null, meId = null, referee = null, me = null }) {
  const { t } = useT();
  const [posted, setPosted] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false); // 올리는 동안 [수정]을 꺼요: 그 사이 고쳐 올리면 두 장이 돼요
  const kind = proposal?.kind;
  const draft = proposal?.draft;
  const [ladder] = useState(() => (kind === 'ladder' ? previewLadder(draft) : null));
  const clientId = activityClientId(sourceId, revision);
  const cidOf = useMemo(() => cidKeeper(clientId), [clientId]);
  const canPost = !!post;
  const consent = useBotConsent(JSON.stringify([meId, roomId, clientId]));
  // 이미 올린 제안인지 서버의 전송 기록으로 확인합니다(목록을 다시 그리거나 앱을 다시 열어도 [올리기]가 살아나지 않게).
  useEffect(() => {
    if (!kind || !canPost || !roomId || !window.room?.api) return undefined;
    let alive = true;
    window.room.api('GET', `/api/rooms/${roomId}/messages/sent/${clientId}`)
      .then((r) => { if (alive && r?.messages?.length) setPosted(true); })
      .catch(() => {});
    return () => { alive = false; };
  }, [kind, roomId, clientId, canPost]);
  if (!kind) return null;
  const poll = kind === 'poll';
  // 게임 제안(kind:"game"): 카드 모양의 미리보기(돌림판 항목·목표 한 줄)와 [올리기]·[수정]. 돌림판은 올리면 바로 돌고, 나머지는 모집 카드로 올라가요.
  // [수정]은 제안을 채운 게임 설정 창(GameSetupDialog)을 열어요. 고치지 않고 올리면 [올리기]와 같은 전송 번호예요.
  const game = kind === 'game';
  // 초안(선택지·결과를 아직 정하지 않은 제안): 올리기 대신 만들기 창을 채워 여는 단추 하나만 둡니다.
  const incomplete = proposal.incomplete === true;
  async function publish() {
    if (sending.current || posted) return;
    const activity = activityMessage(kind, draft, { members, me: meId, referee: referee ?? meId });
    // 그대로는 올릴 수 없는 제안(마감이 이미 지났거나 값이 어긋남): 까닭을 적는 대신 그 내용을 채운 만들기 창을 열어요(D-24). 모르는 게임이면 열 창이 없어요.
    if (!activity) { if (game && !gameModule(draft.type)) setError(t('games.err.unavailable')); else setEditing(true); return; }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      if (activity.game?.referee && await consent.game({ ...activity.game, roomId }, 'create', null, members, setError) === null) return;
      await post({ kind: 'chat', body: '', ...activity, clientId: cidOf('draft') });
      setPosted(true);
      cardPosted(roomId);
    } catch (cause) {
      cidOf.failed('draft', cause);
      setError(cause.message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const dialog = editing && canPost ? {
    draft, post, cidOf, roomId, // 제안을 올릴 수 있는 곳은 채널뿐(Message 가 다이렉트 메시지에서는 post 를 주지 않음)
    onPosted: () => { setPosted(true); setError(''); cardPosted(roomId); },
    onClose: () => setEditing(false),
  } : null;
  return (
    <div className={`activity-proposal${posted ? ' posted' : ''}`} data-kind={kind}>
      {/* 카드 머리 한 줄: 종류와 상태('투표 · 초안', '사다리 게임 · 미리보기', '✓ 올렸어요'). 예전에는 위 알약·카드 안 표시·카드 밖 단추로 흩어져 있었습니다. */}
      {consent.dialog}
      <div className="activity-proposal-label">
        {poll ? <Icon.Poll size={13} /> : game ? <GameIcon type={draft.type} size={13} /> : <Icon.Ladder size={13} />}<b>{poll ? t('misc.act.poll') : game ? gameName(draft.type) : t('misc.act.ladder')}</b>
        <span className="activity-proposal-state">{posted ? <><Icon.Check size={12} />{t('misc.act.posted')}</> : incomplete ? t('misc.act.draft') : t('misc.act.preview')}</span>
      </div>
      {incomplete && !posted ? (
        <div className="activity-draft-card">
          <div className="poll-question">{poll ? draft.question : draft.title || t('misc.act.ladder')}</div>
          {poll && draft.options.length > 0 && <ul className="activity-draft-list">{draft.options.map((o) => <li key={o}>{o}</li>)}</ul>}
          {!poll && <ul className="activity-draft-list">{draft.players.map((p, i) => <li key={`${p}-${i}`}>{p}</li>)}</ul>}
        </div>
      ) : poll ? <PollCard poll={draft} preview /> : game ? <GameCard meta={draft} preview posted={posted} /> : <LadderCard ladder={ladder} preview />}
      {canPost && !posted && incomplete && (
        <div className="activity-proposal-actions">
          <button type="button" className="btn primary sm" onClick={() => { setError(''); setEditing(true); }}>{poll ? t('misc.act.pickOptions') : t('misc.act.pickResults')}</button>
          {inThread && <span className="activity-proposal-note">{t('misc.act.inChannel')}</span>}
        </div>
      )}
      {/* 올린 뒤에는 단추 줄을 없애고 위의 "✓ 올렸어요" 표시만 남깁니다(같은 말이 두 번 보이지 않게). */}
      {canPost && !posted && !incomplete && (
        <div className="activity-proposal-actions">
          <BusyButton className="btn primary sm" busyText={t('misc.act.posting')} onClick={publish}>{t('misc.act.post')}</BusyButton>
          <button type="button" className="btn sm" disabled={busy} onClick={() => { setError(''); setEditing(true); }}>{t('common.edit')}</button>
          {inThread && <span className="activity-proposal-note">{t('misc.act.inChannel')}</span>}
        </div>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      {/* 창은 본문 밖에 그려지지만 React 사건은 메시지 줄로 올라가므로, 오른쪽 클릭이 메시지 메뉴를 열지 않게 막습니다. */}
      {dialog && <div className="activity-proposal-dialog" onContextMenu={(e) => e.stopPropagation()}>
        {poll ? <PollDialog {...dialog} /> : game ? <GameEdit dialog={dialog} draft={draft} members={members} meId={meId} me={me} referee={referee} /> : <LadderDialog {...dialog} />}
      </div>}
    </div>
  );
}

/** 게임 제안의 [수정]: 제안을 채운 게임 설정 창(Mac 설정 창과 같은 칸·규칙). 오목 상대 이름은 구성원 번호로 찾아 채워요. */
function GameEdit({ dialog, draft, members, meId, me, referee }) {
  const list = members || [];
  const self = me?.id != null ? me : (() => { const m = list.find((x) => x.userId === meId); return m ? { id: m.userId, name: m.name } : { id: meId, name: '' }; })();
  const initial = setupFromDraft(draft, { opponent: draft.type === 'omok' ? memberByName(draft.opponent, list, meId) : null, referee: referee ?? meId });
  return <GameSetupDialog roomId={dialog.roomId} type={draft.type} members={list} me={self} initial={initial} submit={dialog.post} cidOf={dialog.cidOf}
    onPosted={dialog.onPosted} onClose={dialog.onClose} />;
}
