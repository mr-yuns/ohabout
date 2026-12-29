// 넘기기 카드(docs/ACP.md "봇 → 작업 공간 넘기기"): 봇 답 아래 "작업 공간으로 넘길까요?"(작업 공간이 없는 방이면 "이 방에서 작업 공간을 열까요?").
// 글·단추 차례는 core/botHandoff.mjs 한 원본(폰 Message.jsx 와 같음). 단추는 봇 주인에게만, 다른 구성원은 상태만 봐요.
// - [넘기기]·[작업 공간 열기]: 메인 ws:handoff 가 카드·부른 글을 다시 읽고 작업 공간을 열고(폴더가 없으면 먼저 고르게 no_folder, 옛 세션이 있으면 ws_choose,
//   다른 Mac 이면 메인의 넘겨받기 확인 창) 확인 카드(모든 권한 건너뛰기 + 남의 글)를 거친 뒤에야 서버 상태를 바꾸고 작업 공간 차례를 시작해요.
// - [아니요]: 메인 ws:handoffDecline(서버가 주인·묻는 중인지 확인).
// 묻는 동안은 제목·요약·단추, 정해지면 결과 한 줄로 접혀요.
import React, { useEffect, useState } from 'react';
import { BusyButton, Icon } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { handoffCard, handoffChanged, handoffDead, handoffErrorText, handoffText } from '../../core/botHandoff.mjs';
import { CarryChoice } from './FlowStartRow.jsx';
import './handoff.css';

// dm: 카드가 있는 방의 종류(room.dm): 제목의 "이 채널"/"이 다이렉트 메시지"(core/roomTerms.mjs). source: 화면에 받아 둔 부른 글(고쳤으면 단추 대신 까닭)
export default function HandoffCard({ m, members = [], meId, roomId, dm = null, source = null, onToast, onJump }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  const [choose, setChoose] = useState(false); // 옮기지 않은 옛 기록이 있어 이어 갈지 정할 때
  const [dead, setDead] = useState(''); // 눌러 보니 이 카드로는 넘길 수 없음(그사이 요청이 바뀜 등)
  const h = m?.meta?.botHandoff;
  const ownerName = members.find((x) => x.userId === m?.authorId)?.name || '';
  const byOther = Number.isSafeInteger(m?.meta?.botRequestBy) && m.meta.botRequestBy !== m.authorId;
  const requester = byOther ? members.find((x) => x.userId === m.meta.botRequestBy)?.name || '' : '';
  const card = handoffCard(h, { mine: !!m?.authorIsAi && m.authorId === meId, owner: ownerName, requester, byOther, room: dm, dead: dead || handoffChanged(source, m, t) }, t);
  useEffect(() => { if (card?.state !== 'ask') setChoose(false); }, [card?.state]);
  if (!card) return null;
  const room = roomId || m.roomId;
  const run = async (key, fn) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); } catch (e) {
      if (e?.code === 'ws_choose') { setChoose(true); return; }
      if (e?.code === 'no_folder') {
        // 폴더를 먼저 고르고(메인의 확인 창을 거침) 같은 [넘기기]를 다시 해요. 고르지 않으면 아무것도 바뀌지 않아요.
        const picked = await window.room.pickFolder().catch(() => null);
        const set = picked ? await window.room.setFolder(room, picked, false).catch((err) => { onToast?.(err?.message || handoffText(t).failed, null, 'error'); return null; }) : null;
        if (set) { setBusy(''); return run(key, fn); }
        return;
      }
      const why = handoffDead(e, t);
      if (why) setDead(why); else if (e?.code !== 'cancelled') onToast?.(handoffErrorText(e, t), null, 'error');
    } finally { setBusy(''); }
  };
  const accept = (carry = null) => run('accept', async () => {
    await window.room.wsHandoff(room, m.id, carry);
    setChoose(false);
  });
  const decline = () => run('decline', () => window.room.wsHandoffDecline(room, m.id));
  // 정해진 카드는 결과 한 줄로 접어요(묻는 카드로 읽히지 않고 대화를 계속 차지하지 않게). 눌러 펼치면 넘긴 요청
  if (card.state !== 'ask') return (
    <div className={`handoff-card handoff-over handoff-${card.state}`} role="group" aria-label={card.head}>
      <details className="handoff-fold">
        <summary><Icon.Right size={13} /><b role="status">{card.status}</b><span className="handoff-brief">{t('flow.start.title', { title: card.title })}</span></summary>
        <div className="handoff-title selectable">{t('flow.start.title', { title: card.title })}</div>
        {card.summary && <p className="handoff-summary selectable" aria-label={handoffText(t).summaryLabel}>{card.summary}</p>}
      </details>
      {card.result && onJump && <button type="button" className="link-btn" onClick={() => onJump(card.result)}>{handoffText(t).resultLink}<Icon.Right size={12} /></button>}
    </div>
  );
  return (
    <div className="handoff-card handoff-ask" role="group" aria-label={card.head}>
      <div className="handoff-head"><Icon.Layers size={14} /><b>{card.head}</b></div>{/* 누구의 요청인지는 바로 위 봇 이름 줄이 말해요 */}
      <div className="handoff-title selectable" title={card.title}>{t('flow.start.title', { title: card.title })}</div>
      {card.summary && <p className="handoff-summary selectable" aria-label={handoffText(t).summaryLabel}>{card.summary}</p>}
      <div className="handoff-foot">
        {choose ? (
          <CarryChoice busy={!!busy} onPick={(carry) => accept(carry)} onCancel={() => setChoose(false)} />
        ) : card.buttons.length ? (
          <>
            {card.hint && <p className="hint handoff-hint">{card.hint}</p>}
            <div className="handoff-actions">
              {card.buttons.map((b) => (
                <BusyButton key={b.id} className={`btn sm${b.primary ? ' primary' : ''}`} busy={busy === b.id} disabled={!!busy && busy !== b.id}
                  onClick={() => (b.id === 'accept' ? accept() : decline())}>{b.label}</BusyButton>
              ))}
            </div>
          </>
        ) : (
          <p className="hint handoff-status" role="status">{card.status}</p>
        )}
      </div>
    </div>
  );
}
