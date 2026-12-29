// 넘기기 카드(폰판, docs/ACP.md "봇 → 작업 공간 넘기기"): Mac HandoffCard.jsx 와 같은 글·단추 차례(@core/botHandoff.mjs).
// - 단추는 봇 주인에게만. [넘기기]·[작업 공간 열기]는 원격 요청 ws.handoff 로 내 Mac 이 처리해요(카드·글을 Mac 이 다시 읽어 판단).
//   폴더가 없으면 폴더 고르기 시트(FolderSheet.jsx, Mac 에서 이미 쓴 폴더만)를 띄워 고른 폴더와 함께 다시 보내요. 넘겨받기 확인 창은 폰에 없어
//   다른 Mac 에 열린 작업 공간은 Mac 에서 하라는 안내를 보여요. 옮기지 않은 옛 대화가 있으면 Mac 과 같은 두 단추로 고르게 해요.
// - [아니요]는 서버에 바로(주인·묻는 중인지는 서버가 확인) 보내요. Mac 이 꺼져 있어도 돼요.
// 묻는 동안은 제목·요약·단추, 정해지면(넘김·끝남·아니요) 결과 한 줄로 접혀요. 눌러 펼치면 넘긴 요청(Mac 과 같음).
import React, { useEffect, useRef, useState } from 'react';
import { Busy, Icon, RetryButton, Sheet, errorText } from './parts.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { RowShift } from '@app/lib/rowShift.js';
import { handoffCard, handoffChanged, handoffDead, handoffErrorText, handoffRoomText, handoffRowView, handoffText, shareText } from '@core/botHandoff.mjs';
import { openButtons, wsText } from '@core/workspaceText.mjs';
import { pickNoneText, useFolderPick } from './FolderSheet.jsx';

// place: 카드가 있는 방의 종류('dm'·'channel', 모르면 null): 제목·안내의 "이 채널"/"이 다이렉트 메시지"(core/roomTerms.mjs)
// source: 화면에 받아 둔 부른 글(고쳤으면 단추 대신 까닭)
export default function HandoffCard({ m, room, roomId, place = null, source = null, people, meId, canPost = true, toast, onJump }) {
  const { t } = useT();
  const [choose, setChoose] = useState(false);
  const [dead, setDead] = useState(''); // 눌러 보니 이 카드로는 넘길 수 없음(그사이 요청이 바뀜 등)
  const pick = useFolderPick(room?.remote, place);
  const picked = useRef(undefined); // 고른 폴더: Mac 이 옛 대화 고르기(ws_choose)로 멈춰도 같은 폴더로 이어 보내요(Mac 은 폴더 없음 자리에서만 연결, G5)
  const box = useRef(null);
  const h = m?.meta?.botHandoff;
  const byOther = Number.isSafeInteger(m?.meta?.botRequestBy) && m.meta.botRequestBy !== m.authorId;
  const card = handoffCard(h, { mine: canPost && !!m?.authorIsAi && m.authorId === meId, owner: people?.get(m?.authorId)?.name || '', requester: byOther ? people?.get(m.meta.botRequestBy)?.name || '' : '', byOther, room: place, dead: dead || handoffChanged(source, m, t) }, t);
  useEffect(() => { if (card?.state !== 'ask') setChoose(false); }, [card?.state]);
  if (!card) return null;
  const fail = (e) => {
    if (e?.code === 'ws_choose') { setChoose(true); return; }
    const why = handoffDead(e, t);
    if (why) setDead(why); else toast?.(handoffErrorText(e, t) || errorText(e), 'bad');
  };
  const accept = async (carry = null, folder = picked.current) => {
    if (!room?.remote?.ws?.handoff) throw Object.assign(new Error(wsText(t).phoneOpenMac), { code: 'no_mac' });
    let r;
    try { r = await room.remote.ws.handoff(roomId, m.id, { carry, folder }); } catch (e) {
      if (e?.code !== 'no_folder' || folder !== undefined) throw e;
      // 작업 공간에 폴더가 없음: 폴더를 고르고(취소하면 아무것도 바뀌지 않음) 같은 [넘기기]를 다시 해요
      const p = await pick.ask();
      if (!p) return;
      if (p.none) { toast?.(pickNoneText(p, handoffText(t).phoneFolder, t), 'bad'); return; } // 고를 폴더가 없을 때만 Mac 에서 고르라는 안내
      picked.current = p.folder;
      return accept(carry, p.folder);
    }
    setChoose(false);
    if (!r?.started) toast?.(handoffText(t).cancelled, 'note'); // 내 Mac 의 확인 카드에서 취소함(이 폰에서는 보이지 않아 알려요)
  };
  const decline = () => room.api('PATCH', `/api/rooms/${roomId}/messages/${m.id}/bot-handoff`, { state: 'declined' });
  const asking = card.state === 'ask';
  // 카드가 화면 위로 지나간 뒤 한 줄로 접혀도 읽던 글이 움직이지 않아요
  return <RowShift on={asking} row={box} find=".handoff-foot">{asking ? (
    <div ref={box} className="handoff-card handoff-ask" role="group" aria-label={card.head}>
      <div className="handoff-head"><Icon.Layers size={14} /><b>{card.head}</b></div>{/* 누구의 요청인지는 바로 위 봇 이름 줄이 말해요 */}
      <div className="handoff-title">{t('flow.start.title', { title: card.title })}</div>
      {card.summary ? <p className="handoff-summary" aria-label={handoffText(t).summaryLabel}>{card.summary}</p> : null}
      <div className="handoff-foot">
        {card.buttons.length ? (
          <>
            {card.hint ? <p className="hint">{card.hint}</p> : null}
            <div className="handoff-actions">
              {card.buttons.map((b) => <Busy key={b.id} className={`btn sm${b.primary ? ' primary' : ''}`} onError={fail} onClick={() => (b.id === 'accept' ? accept() : decline())}>{b.label}</Busy>)}
            </div>
          </>
        ) : (
          <p className="hint" role="status">{card.status}</p>
        )}
      </div>
      {pick.sheet}
      {/* 옮기지 않은 옛 기록이 있을 때 이어 갈지 정하기: 카드 안에서 단추가 늘어나지 않게 시트로(DP-79) */}
      <Sheet open={choose} onClose={() => setChoose(false)} title={t('bots.handoff.chooseTitle')}>
        <p className="sheet-note">{wsText(t).carryHelp}</p>
        <div className="sheet-actions stack">
          {openButtons({ carry: true }, t).map((b) => <Busy key={b.label} className={`btn lg${b.primary ? ' primary' : ''}`} onError={fail} onClick={() => accept(b.carry)}>{b.label}</Busy>)}
        </div>
      </Sheet>
    </div>
  ) : (
    <div ref={box} className={`handoff-card handoff-over handoff-${card.state}`} role="group" aria-label={card.head}>
      <details className="handoff-fold">
        <summary><Icon.Right size={14} /><b role="status">{card.status}</b><span className="handoff-brief">{t('flow.start.title', { title: card.title })}</span></summary>
        <div className="handoff-title">{t('flow.start.title', { title: card.title })}</div>
        {card.summary ? <p className="handoff-summary" aria-label={handoffText(t).summaryLabel}>{card.summary}</p> : null}
      </details>
      {card.result && onJump ? <button type="button" className="link-btn" onClick={() => onJump(card.result)}>{handoffText(t).resultLink}</button> : null}
    </div>
  )}</RowShift>;
}

// 고치던 공유 글: 시트를 닫거나 채널에 다녀와도 남아 있게 이 앱을 켠 동안만 들고 있어요(PA4-18).
const sharing = new Map();

/**
 * 작업 공간 기록의 넘겨받은 요청(폰판, Mac HandoffParts.jsx 와 같은 글): 내 줄은 요청한 사람·[다시 하기], 답 줄은 [채널에 공유]/[다이렉트 메시지에 공유](고칠 수 있는 상자 → [올리기]).
 * place: 작업 공간이 있는 방(방 줄 또는 room.dm). 단추·칩·알림 글만 그 종류로 갈려요.
 * 올리기·다시 하기는 내 Mac 이 해요(ws.handoffPost·ws.handoffRetry). Mac 이 비밀값 검사를 거쳐 넘기기 카드의 답글로 올려요.
 */
export function HandoffEntry({ e, remote, roomId, place = null, toast }) {
  const { t } = useT();
  const key = `${roomId}:${e?.id}`;
  const [open, setOpen] = useState(false);
  const [text, setTextNow] = useState(() => sharing.get(key) ?? null); // null: 아직 고치지 않음(에이전트의 답 그대로)
  const setText = (v) => { if (v === null) sharing.delete(key); else sharing.set(key, v); setTextNow(v); };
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
        {canRetry ? <RetryButton onError={fail} onClick={async () => { const r = await remote.ws.handoffRetry(roomId, e.id); if (!r?.started) toast?.(handoffText(t).cancelled, 'note'); }}>{t('chat.handoff.retry')}</RetryButton> : null}
      </span>
    );
  }
  if (e.type !== 'ai') return null;
  if (h.posted) return <p className="ai-tag-line">{handoffRoomText(t).postedChip(place)}</p>;
  const now = text ?? shareText(e.text);
  const post = async () => {
    await remote.ws.handoffPost(roomId, e.id, now);
    setOpen(false);
    setText(null);
  };
  return (
    <>
      <button type="button" className="ai-act" onClick={() => setOpen(true)}><Icon.Share size={16} />{handoffRoomText(t).postButton(place)}</button>
      {/* 고친 글은 닫아도 남아서(sharing) 닫을 때 묻지 않아요(data-scratch) */}
      <Sheet open={open} onClose={() => setOpen(false)} title={handoffRoomText(t).postButton(place)}>
        <div className="ai-handoff-box">
          {e.cut ? <p className="hint">{handoffText(t).postCut}</p> : null}
          <textarea data-scratch value={now} maxLength={20000} aria-label={handoffRoomText(t).postButton(place)} onChange={(ev) => setText(ev.target.value)} />
        </div>
        <div className="sheet-actions">
          <button type="button" className="btn text lg" onClick={() => setOpen(false)}>{handoffText(t).postCancel}</button>
          <Busy className="btn lg primary" disabled={!now.trim()} onError={fail} onClick={post}>{handoffRoomText(t).postButton(place)}</Busy>
        </div>
      </Sheet>
    </>
  );
}
