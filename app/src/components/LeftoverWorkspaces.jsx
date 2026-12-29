// 설정 › 작업 공간 › 남은 작업 폴더(docs/features.md "작업 공간"): 대화를 나가거나 지웠지만 커밋하지 않은 변경이 있어
// 지우지 않은 작업 폴더(방 없음)와 정보를 읽지 못하는 작업 공간 폴더. [Finder에서 보기] · ⋯(삭제, 메인이 지워지는 것·남는 것을 확인 창으로 물음).
// 경로는 화면에 오지 않아요(폴더 이름·브랜치만). Settings.jsx 와 겹치지 않게 따로 둬요.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '../lib/i18n.jsx';
import { BusyButton, FailRow, Icon, IconButton, Menu, MenuItem } from '../ui.jsx';
import { fileSize } from '../lib/format.js';
import { discardAllText, leftoverReason, wsText } from '../../core/workspaceText.mjs';
import './workspace.css';

export default function LeftoverWorkspaces({ onToast }) {
  const { t } = useT();
  const [list, setList] = useState(null);
  const [failed, setFailed] = useState(false); // 읽지 못함: 남은 폴더가 없는 것과 다르게 보여요
  const [menu, setMenu] = useState(null); // { anchor, roomId } 줄의 ⋯
  const readRef = useRef(null);
  useEffect(() => {
    let alive = true;
    const read = () => window.room.wsLeftovers?.().then((l) => { if (alive) { setList(Array.isArray(l) ? l : []); setFailed(false); } }).catch(() => { if (alive) setFailed(true); });
    readRef.current = read;
    read();
    const off = window.room.onWsLeftovers?.(read);
    return () => { alive = false; off?.(); };
  }, []);
  // 남은 것이 없으면 구획을 보이지 않아요.
  if (!list?.length && !failed) return null;
  if (failed) return (
    <section className="ws-left" aria-labelledby="ws-left-title">
      <h3 id="ws-left-title">{wsText(t).leftTitle}</h3>
      <FailRow local text={wsText(t).leftFailed} onRetry={() => readRef.current?.()} />
    </section>
  );
  const act = async (fn) => {
    try { await fn(); } catch (e) { onToast?.(e?.message || wsText(t).closeFailed, null, 'error'); }
  };
  // 설정의 다른 구획과 같은 모양: 제목(h3)·설명 한 줄·둥근 카드(set-rows boxed) 안의 줄(set-row)
  return (
    <section className="ws-left" aria-labelledby="ws-left-title">
      <h3 id="ws-left-title">{wsText(t).leftTitle}</h3>
      <div className="ws-left-head">
        <p className="ws-left-help">{wsText(t).leftHelp}</p>
        {list.length >= 2 && <BusyButton className="btn sm danger" onClick={async () => {
          try {
            const r = await window.room.wsLeftoverDiscardAll();
            const note = discardAllText(r, t);
            if (note.error) onToast?.(note.text, null, 'error'); // 지운 것은 줄이 사라져 바로 보여요
          } catch (e) { onToast?.(e?.message || wsText(t).closeFailed, null, 'error'); }
        }}>{wsText(t).leftDiscardAll}</BusyButton>}
      </div>
      <div className="set-rows boxed">
        {list.map((x) => {
          const name = x.title || x.folderLabel || `room-${x.roomId}`;
          const tip = [name, x.title && x.folderLabel !== x.title ? x.folderLabel : '', x.branch ? wsText(t).leftBranch(x.branch) : ''].filter(Boolean).join('\n'); // 브랜치 이름은 풍선말로(DM-125)
          const why = [...leftoverReason(x, t), ...(Number.isFinite(x.bytes) ? [`${fileSize(x.bytes)}${x.more ? '+' : ''}`] : [])].join(' · ');
          return (
            <div key={x.roomId} className="set-row ws-left-row">
              <div className="set-title-wrap ws-left-name">
                <div className="set-title"><b title={tip}>{name}</b></div>
                <p className="ws-left-why">{why}</p>
              </div>
              <div className="ws-left-actions">
                <BusyButton className="btn sm" onClick={() => act(() => window.room.wsLeftoverReveal(x.roomId))}>{wsText(t).leftReveal}</BusyButton>
                <IconButton label={wsText(t).leftMore(name)} aria-haspopup="menu" aria-expanded={menu?.roomId === x.roomId} onClick={(e) => setMenu({ anchor: e.currentTarget, roomId: x.roomId })}><Icon.More size={16} /></IconButton>
              </div>
            </div>
          );
        })}
      </div>
      {menu && (
        <Menu anchor={menu.anchor} align="right" width={160} label={wsText(t).leftTitle} onClose={() => setMenu(null)}>
          <MenuItem danger icon={<Icon.Trash size={16} />} onClick={() => { const id = menu.roomId; setMenu(null); void act(() => window.room.wsLeftoverDiscard(id), wsText(t).leftDiscarded); }}>{wsText(t).leftDiscard}</MenuItem>
        </Menu>
      )}
    </section>
  );
}
