// 넘기기 카드(폰판, docs/ACP.md "봇 → 작업 공간 넘기기"): Mac HandoffCard.jsx 와 같은 글·단추 차례(@core/botHandoff.mjs).
// - 단추는 봇 주인에게만. [넘기기]·[작업 공간 열기]는 원격 요청 ws.handoff 로 내 Mac 이 처리해요(카드·글을 Mac 이 다시 읽어 판단).
//   폴더가 없으면 폴더 고르기 시트(FolderSheet.jsx, Mac 에서 이미 쓴 폴더만)를 띄워 고른 폴더와 함께 다시 보내요. 넘겨받기 확인 창은 폰에 없어
//   다른 Mac 에 열린 작업 공간은 Mac 에서 하라는 안내를 보여요. 옮기지 않은 옛 대화가 있으면 Mac 과 같은 두 단추로 고르게 해요.
// - [아니요]는 서버에 바로(주인·묻는 중인지는 서버가 확인) 보내요. Mac 이 꺼져 있어도 돼요.
// 상태가 바뀌어도 머리·제목·요약은 제자리이고 맨 아래 줄(단추 ↔ 상태)만 바뀌어요.
import React, { useEffect, useRef, useState } from 'react';
import { Busy, Icon, RetryButton, errorText } from './parts.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { handoffCard, handoffErrorText, handoffRoomText, handoffRowView, handoffText, shareText } from '@core/botHandoff.mjs';
import { openButtons, wsText } from '@core/workspaceText.mjs';
import { pickNoneText, useFolderPick } from './FolderSheet.jsx';

// place: 카드가 있는 방의 종류('dm'·'channel', 모르면 null): 제목·안내의 "이 채널"/"이 다이렉트 메시지"(core/roomTerms.mjs)
export default function HandoffCard({ m, room, roomId, place = null, people, meId, canPost = true, toast, onJump }) {
  const { t } = useT();
  const [choose, setChoose] = useState(false);
  const pick = useFolderPick(room?.remote, place);
  const picked = useRef(undefined); // 고른 폴더: Mac 이 옛 대화 고르기(ws_choose)로 멈춰도 같은 폴더로 이어 보내요(Mac 은 폴더 없음 자리에서만 연결, G5)
  const h = m?.meta?.botHandoff;
  const byOther = Number.isSafeInteger(m?.meta?.botRequestBy) && m.meta.botRequestBy !== m.authorId;
  const card = handoffCard(h, { mine: canPost && !!m?.authorIsAi && m.authorId === meId, owner: people?.get(m?.authorId)?.name || '', requester: byOther ? people?.get(m.meta.botRequestBy)?.name || '' : '', byOther, room: place });
  useEffect(() => { if (card?.state !== 'ask') setChoose(false); }, [card?.state]);
  if (!card) return null;
  const fail = (e) => {
    if (e?.code === 'ws_choose') { setChoose(true); return; }
    toast?.(handoffErrorText(e, t) || errorText(e), 'bad');
  };
  const accept = async (carry = null, folder = picked.current) => {
    if (!room?.remote?.ws?.handoff) throw Object.assign(new Error(wsText(t).phoneOpenMac), { code: 'no_mac' });
    let r;
    try { r = await room.remote.ws.handoff(roomId, m.id, { carry, folder }); } catch (e) {
      if (e?.code !== 'no_folder' || folder !== undefined) throw e;
      // 작업 공간에 폴더가 없음: 폴더를 고르고(취소하면 아무것도 바뀌지 않음) 같은 [넘기기]를 다시 해요
      const p = await pick.ask();
      if (!p) { toast?.(handoffText(t).cancelled); return; }
      if (p.none) { toast?.(pickNoneText(p, handoffText(t).phoneFolder, t), 'bad'); return; } // 고를 폴더가 없을 때만 Mac 에서 고르라는 안내
      picked.current = p.folder;
      return accept(carry, p.folder);
    }
    setChoose(false);
    toast?.(r?.started ? handoffText(t).started : handoffText(t).cancelled);
  };
  const decline = async () => {
    await room.api('PATCH', `/api/rooms/${roomId}/messages/${m.id}/bot-handoff`, { state: 'declined' });
    toast?.(handoffText(t).declinedToast);
  };
  return (
    <div className={`handoff-card handoff-${card.state}`} role="group" aria-label={card.head}>
      <div className="handoff-head"><Icon.Layers size={14} /><b>{card.head}</b>{card.requester ? <span className="handoff-by">{card.requester}</span> : null}</div>
      <div className="handoff-title">「{card.title}」</div>
      {card.summary ? <p className="handoff-summary" aria-label={handoffText(t).summaryLabel}>{card.summary}</p> : null}
      <div className="handoff-foot">
        {choose ? (
          <>
            <p className="hint">{wsText(t).carryHelp}</p>
            <div className="handoff-actions">
              {openButtons({ carry: true }, t).map((b) => <Busy key={b.label} className={`btn sm${b.primary ? ' primary' : ''}`} onError={fail} onClick={() => accept(b.carry)}>{b.label}</Busy>)}
              <button type="button" className="btn sm text" onClick={() => setChoose(false)}>{handoffText(t).postCancel}</button>
            </div>
          </>
        ) : card.buttons.length ? (
          <>
            <div className="handoff-actions">
              {card.buttons.map((b) => <Busy key={b.id} className={`btn sm${b.primary ? ' primary' : ''}`} onError={fail} onClick={() => (b.id === 'accept' ? accept() : decline())}>{b.label}</Busy>)}
            </div>
            {card.hint ? <p className="hint">{card.hint}</p> : null}
          </>
        ) : (
          <p className="hint handoff-status" role="status">{card.status}
            {card.result && onJump ? <button type="button" className="link-btn" onClick={() => onJump(card.result)}>{handoffText(t).resultLink}</button> : null}
          </p>
        )}
      </div>
      {pick.sheet}
    </div>
  );
}

/**
 * 작업 공간 기록의 넘겨받은 요청(폰판, Mac HandoffParts.jsx 와 같은 글): 내 줄은 요청한 사람·[다시 하기], 답 줄은 [채널에 공유]/[다이렉트 메시지에 공유](고칠 수 있는 상자 → [올리기]).
 * place: 작업 공간이 있는 방(방 줄 또는 room.dm). 단추·칩·알림 글만 그 종류로 갈려요.
 * 올리기·다시 하기는 내 Mac 이 해요(ws.handoffPost·ws.handoffRetry). Mac 이 비밀값 검사를 거쳐 넘기기 카드의 답글로 올려요.
 */
export function HandoffEntry({ e, remote, roomId, place = null, toast }) {
  const { t } = useT();
  const [text, setText] = useState(null);
  const h = e?.handoff;
  if (!h) return null;
  const fail = (err) => toast?.(handoffErrorText(err, t) || errorText(err), 'bad');
  if (e.type === 'me') {
    // 하는 중·넘기는 중으로 남았는데 Mac 에서 돌지 않으면 Mac 이 failed 로 보내요(앱을 껐던 것). 글·[다시 하기] 여부는 Mac 과 같은 함수.
    const view = handoffRowView(h, undefined, t);
    const canRetry = view.retry;
    if (!h.requester && !view.text) return null;
    return (
      <span className="ai-handoff-note">
        {h.requester ? <span>{handoffText(t).entryFrom(h.requester)}</span> : null}
        {view.text ? <span className="hint">{view.text}</span> : null}
        {canRetry ? <RetryButton onError={fail} onClick={async () => { const r = await remote.ws.handoffRetry(roomId, e.id); toast?.(r?.started ? handoffText(t).started : handoffText(t).cancelled); }}>{t('chat.handoff.retry')}</RetryButton> : null}
      </span>
    );
  }
  if (e.type !== 'ai') return null;
  if (h.posted) return <p className="ai-tag-line">{handoffRoomText(t).postedChip(place)}</p>;
  if (text === null) return <button type="button" className="link-btn ai-handoff-post" onClick={() => setText(shareText(e.text))}>{handoffRoomText(t).postButton(place)}</button>;
  return (
    <div className="ai-handoff-box">
      <p className="hint">{handoffText(t).postHelp}</p>
      {e.cut ? <p className="hint">{handoffText(t).postCut}</p> : null}
      <textarea value={text} maxLength={20000} aria-label={handoffRoomText(t).postButton(place)} onChange={(ev) => setText(ev.target.value)} />
      <div className="handoff-actions">
        <button type="button" className="btn sm" onClick={() => setText(null)}>{handoffText(t).postCancel}</button>
        <Busy className="btn sm primary" disabled={!text.trim()} onError={fail} onClick={async () => { const r = await remote.ws.handoffPost(roomId, e.id, text); setText(null); toast?.(r?.noCard ? handoffText(t).postedNoCard : handoffRoomText(t).posted(place)); }}>{handoffText(t).postSend}</Busy>
      </div>
    </div>
  );
}
