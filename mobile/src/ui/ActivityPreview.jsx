// 폰 앱의 AI 투표·사다리 제안 미리보기. 폰에는 투표·사다리 카드가 없어(글로 보임) 글 목록으로 보여 주고 [올리기]만 둡니다.
// 게임 제안은 [올리기]·[수정](design.md 1.2): [수정]은 제안을 채운 게임 설정 시트(GameSetupSheet)를 열고 같은 전송 번호로 올려요.
// Mac 앱은 실제 카드 모양의 미리보기(app/src/components/ActivityPreview.jsx)를 씁니다. 전송 번호는 같은 규칙이라 어느 쪽에서 올려도 한 번만 올라갑니다.
import React, { useRef, useState } from 'react';
import { activityMessage, memberByName } from '@core/activityRequest.mjs';
import { resultSummary } from '@core/ladder.mjs';
import { gameName } from '@core/games/index.mjs';
import { gamePreviewLine, setupFromDraft } from '@app/lib/games.js';
import { GameSetupSheet } from './Game.jsx';

// people·meId: 오목 상대 이름을 방 구성원 번호로 바꿀 때 써요(activityMessage 의 members·me).
// referee: 말놀이의 심판 = 제안을 쓴 AI 의 주인(Mac 과 같음)
export default function ActivityPreview({ proposal, post, sourceId, revision = 0, people = null, meId = null, referee = null }) {
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const sending = useRef(false);
  if (!proposal?.kind) return null;
  const { kind, draft } = proposal;
  const poll = kind === 'poll';
  const memberList = people ? [...people.entries()].map(([userId, p]) => ({ ...(p || {}), userId, name: p?.name, disabled: p?.disabled })) : null;
  const clientId = `activity-draft-${sourceId}-${revision}`;
  async function publish(event) {
    event.stopPropagation();
    if (sending.current || status === 'posted') return;
    const activity = activityMessage(kind, draft, { members: memberList, me: meId, referee: referee ?? meId });
    if (!activity) { setError('제안이 만료됐거나 내용을 다시 확인해야 해요.'); return; }
    sending.current = true;
    setStatus('posting');
    setError('');
    try {
      await post({ kind: 'chat', body: '', ...activity, clientId });
      setStatus('posted');
    } catch (cause) {
      setError(cause.message);
      setStatus('');
    } finally {
      sending.current = false;
    }
  }
  // 2026-11 개편: 한 겹 카드. 머리(종류 칩) / 제목 + 고르는 방식 / 선택지(앞에 고르기 표시) / 발(안내 + 주 단추 하나).
  // 이 미리보기는 대화방 모두에게 보여요(시안의 '나만 보여요'는 사실과 달라 '아직 올리지 않은 미리보기예요'로 씀).
  // 게임 제안(kind:"game"): 종류·제목과 한 줄(돌림판 항목·목표)을 보이고 [올리기]로 올려요(돌림판은 바로 돌고 나머지는 모집 카드, 무작위는 서버가 정함).
  const game = kind === 'game';
  const label = game ? `${gameName(draft.type)} 미리보기` : proposal.incomplete ? (poll ? '투표 초안' : '사다리 초안') : poll ? '투표 미리보기' : '사다리 미리보기';
  const note = proposal.incomplete
    ? (poll ? '선택지를 정하면 올릴 수 있어요. Mac 앱에서 채워 올려 주세요.' : '결과를 정하면 올릴 수 있어요. Mac 앱에서 채워 올려 주세요.')
    : status === 'posted' ? '채널에 올렸어요' : '아직 올리지 않은 미리보기예요';
  return <div className={`activity-preview${status === 'posted' ? ' posted' : ''}`}>
    <strong className="act-kind">{label}</strong>
    <div className="act-title">
      <span>{poll ? draft.question : game ? draft.title || gameName(draft.type) : draft.title || '사다리 게임'}</span>
      {poll ? <span className="act-mode"> · {draft.multi ? '여러 개 선택' : '하나 선택'}</span> : null}
    </div>
    {poll ? <>
      {draft.options?.length ? <ul className="act-options">{draft.options.map((option) => <li key={option}><span className={`act-mark${draft.multi ? ' multi' : ''}`} aria-hidden="true" />{option}</li>)}</ul> : null}
      {draft.closesAt ? <div className="hint">마감 {new Date(draft.closesAt).toLocaleString('ko-KR')}</div> : null}
    </> : game ? <>
      <div className="act-line">{gamePreviewLine(draft)}</div>
      {draft.players?.length ? <div className="act-line">참가자 · {draft.players.join(', ')}</div> : null}
    </> : <>
      <div className="act-line">참가자 · {draft.players.join(', ')}</div>
      {!proposal.incomplete && <div className="act-line">결과 · {resultSummary(draft.results)}</div>}
    </>}
    <div className="act-foot">
      <span className="act-note">{note}</span>
      {/* 초안(선택지·결과를 아직 정하지 않음)은 폰에서 올릴 수 없어 안내만 보입니다(Mac 의 [선택지 정하기]로 채워 올림). */}
      {post && !proposal.incomplete && game && !status ? <button type="button" className="btn sm" onClick={(e) => { e.stopPropagation(); setError(''); setEditing(true); }}>수정</button> : null}
      {post && !proposal.incomplete && <button type="button" className="btn sm" disabled={!!status} onClick={publish}>
        {status === 'posted' ? '올렸어요' : status === 'posting' ? '올리는 중' : '올리기'}
      </button>}
    </div>
    {error && <p className="error-text" role="alert">{error}</p>}
    {game && editing ? <GameSetupSheet open type={draft.type} members={memberList || []} me={{ id: meId, name: people?.get?.(meId)?.name || '' }}
      initial={setupFromDraft(draft, { opponent: draft.type === 'omok' ? memberByName(draft.opponent, memberList, meId) : null, referee: referee ?? meId })}
      submit={post} clientId={clientId} onPosted={() => { setStatus('posted'); setError(''); }} onClose={() => setEditing(false)} toast={null} /> : null}
  </div>;
}
