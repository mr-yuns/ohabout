// 밀기 칸이 있는 목록 줄(<li>, 폰 P2): 채널·DM 줄(Rooms.jsx RoomRow)과 에이전트 작업 줄(HomeAi.jsx TaskRow)이 같이 써요.
// 손놀림은 rowSwipe.js, 칸 목록·동작은 rowActions.js · RowActions.jsx 가 정해요. 모양은 rowActions.css.
import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Icon, haptic } from './parts.jsx';
import { useRowSwipe } from './rowSwipe.js';
import './rowActions.css';

/** 동작 칸 하나(밀면 드러남). 화면 읽기에는 숨겨요(같은 동작이 시트와 [동작 더 보기]에 있음). */
function Tile({ a, edge, onAct }) {
  const { t } = useT();
  const Glyph = a.icon ? Icon[a.icon] : null;
  return (
    <button type="button" tabIndex={-1} className={`row-act ${a.tone}${edge ? ' edge' : ''}`} onClick={() => { haptic('tap'); onAct(a.id); }}>
      {Glyph ? <Glyph size={20} /> : null}<span>{t(a.label)}</span>
    </button>
  );
}

/**
 * 밀기 칸이 있는 줄(<li>). lead/trail: 칸 목록(rowActions.js, [0] 이 가장자리), onAct(id): 칸·가득 밀기의 동작,
 * onMenu: 화면 읽기용 [동작 더 보기] 단추(시트 열기), menuLabel: 그 단추 이름
 */
export function SwipeRow({ id, lead = [], trail = [], onAct, onMenu = null, menuLabel = '', className = '', style, children }) {
  const fire = (side) => { const a = (side === 'lead' ? lead : trail)[0]; if (a) onAct(a.id); };
  const { ref, open, close } = useRowSwipe(id, { lead: lead.length, trail: trail.length }, fire);
  const act = (aid) => { close(); onAct(aid); };
  const swipes = lead.length + trail.length > 0;
  return (
    <li ref={ref} className={`${className || ''}${swipes ? ' swipe-row' : ''}`.trim() || undefined} style={style} data-open={open || undefined}>
      {lead.length ? <div className="row-acts lead" aria-hidden="true">{lead.map((a, i) => <Tile key={a.id} a={a} edge={i === 0} onAct={act} />)}</div> : null}
      {trail.length ? <div className="row-acts trail" aria-hidden="true">{trail.map((a, i) => <Tile key={a.id} a={a} edge={i === 0} onAct={act} />)}</div> : null}
      <div className="row-body">{children}</div>
      {onMenu ? <button type="button" className="sr-only" onClick={onMenu}>{menuLabel}</button> : null}
    </li>
  );
}
