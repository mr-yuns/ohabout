import React, { useState } from 'react';
import { Avatar, Icon, Menu, MenuItem, RoomTile } from '../ui.jsx';
import { hiddenSummary } from '../lib/workspace.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { tTable } from '../lib/tTable.js';
import { useT } from '../lib/i18n.jsx';
import '../workspace-layout.css';
import { num } from '../lib/format.js';

// 숨은 책상 표시(한 작업 공간, lib/workspace.js): 채널·다이렉트 메시지와 에이전트 작업 중 한쪽만 보이는 동안 다른 쪽에 열린 탭이 있으면
// 탭 줄 끝에 작게 두고, 누르면 옆에 나란히 놓기·이쪽으로 바꿔 보기를 고릅니다.
// 숨은 쪽이 채널·다이렉트 메시지면 숨은 방 얼굴(채널 타일·상대 아바타)을 겹쳐 보이고 수를 붙여요(종류를 한 낱말로 묶지 않음).
// 말풍선은 "숨은 채널 2개 · 다이렉트 메시지 1개". 에이전트 작업이면 "에이전트 작업 2".
// work: App 의 작업 공간 조작({ hidden: { kind, count, rooms? }, narrow, place(kind), show(kind) }). rooms: 숨은 탭의 방 줄({ id, title, dm }).
export const KIND_NAME = tTable('misc.work', { chat: 'kindChat', agent: 'kindAgent' });
const FACES = 3;
const roomName = (r) => (r.dm ? r.dm.name || r.title : r.title) || '';
// 조사는 문장째 사전에 두어(을/를이 이름 끝 글자에 따라 달라지지 않게) 종류마다 한 문장으로 둡니다.
export const placeLabel = (kind) => tNow(kind === 'chat' ? 'misc.work.placeChat' : 'misc.work.placeAgent');

// own: 이 표시를 그리는 책상의 종류(숨은 쪽이 자기 자신이면 그리지 않음).
export default function HiddenDesk({ work, own }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const hidden = work?.hidden;
  if (!hidden || hidden.kind === own) return null;
  const rooms = hidden.kind === 'chat' ? (hidden.rooms || []).filter(Boolean) : [];
  const summary = hiddenSummary(hidden);
  const names = rooms.map(roomName).filter(Boolean).join(', ');
  return (
    <>
      <button type="button" className="hidden-desk" aria-haspopup="menu" aria-expanded={!!anchor} title={summary} aria-label={summary}
        onClick={(e) => setAnchor(e.currentTarget)}>
        {rooms.length ? (
          <span className="hidden-desk-faces" aria-hidden="true">
            {rooms.slice(0, FACES).map((r) => (r.dm ? <Avatar key={r.id} id={r.dm.userId} name={r.dm.name} size="xs" /> : <RoomTile key={r.id} id={r.id} title={r.title} size={14} />))}
          </span>
        ) : hidden.kind === 'chat' ? <Icon.Chat size={13} /> : <Icon.Bot size={13} />}
        <span>{rooms.length ? num(hidden.count) : `${KIND_NAME[hidden.kind]} ${num(hidden.count)}`}</span>
      </button>
      {anchor && (
        <Menu anchor={anchor} align="right" width={240} onClose={() => setAnchor(null)}>
          <div className="menu-label hidden-desk-head">{summary}{names && <small>{names}</small>}</div>
          <MenuItem disabled={work.narrow} hint={work.narrow ? t('misc.work.narrow') : undefined} onClick={() => { setAnchor(null); work.place(hidden.kind); }}>{t('misc.work.place')}</MenuItem>
          <MenuItem onClick={() => { setAnchor(null); work.show(hidden.kind); }}>{t('misc.work.switchShow')}</MenuItem>
        </Menu>
      )}
    </>
  );
}

/**
 * 분할 메뉴에 더하는 항목(채팅 책상·에이전트 책상의 화면 분할 메뉴): 숨은 다른 쪽을 옆에 놓기 / 둘 다 보이면 자리 바꾸기·방향 바꾸기·이쪽 숨기기.
 * 방향 바꾸기는 좌우일 때 "위아래로 놓기", 상하일 때 "좌우로 놓기". 그 방향으로 둘 자리가 없으면 꺼진 채 까닭을 말풍선(title)으로.
 */
export function WorkMenuItems({ work, kind, close }) {
  const { t } = useT();
  if (!work) return null;
  const other = kind === 'chat' ? 'agent' : 'chat';
  if (work.both) {
    const turn = work.dir === 'rows' ? 'columns' : 'rows';
    const why = work.orientBlock?.(turn) || '';
    return <>
      <hr />
      <MenuItem onClick={() => { close(); work.swap(); }}>{t('misc.work.swap')}</MenuItem>
      <MenuItem aria-disabled={!!why || undefined} title={why || undefined} muted={!!why} hint={why ? (turn === 'rows' ? t('misc.work.short') : t('misc.work.narrow')) : undefined}
        onClick={() => { if (why) return; close(); work.orient(); }}>{turn === 'rows' ? t('misc.work.toRows') : t('misc.work.toCols')}</MenuItem>
      <MenuItem onClick={() => { close(); work.hide(kind); }}>{t(kind === 'chat' ? 'misc.work.hideChat' : 'misc.work.hideAgent')}</MenuItem>
    </>;
  }
  if (work.hidden?.kind !== other) return null;
  return <>
    <hr />
    <MenuItem disabled={work.narrow} onClick={() => { close(); work.place(other); }}>{placeLabel(other)}</MenuItem>
  </>;
}
