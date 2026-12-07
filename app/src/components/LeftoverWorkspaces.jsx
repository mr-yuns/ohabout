// 설정 › 작업 공간 › 남은 작업 폴더(docs/features.md "작업 공간"): 대화를 나가거나 지웠지만 커밋하지 않은 변경이 있어
// 지우지 않은 작업 폴더(방 없음)와 정보를 읽지 못하는 작업 공간 폴더. [Finder에서 보기]·[지우기](메인이 지워지는 것·남는 것을 확인 창으로 물음).
// 경로는 화면에 오지 않아요(폴더 이름·브랜치만). Settings.jsx 와 겹치지 않게 따로 둬요.
import React, { useEffect, useState } from 'react';
import { useT } from '../lib/i18n.jsx';
import { BusyButton } from '../ui.jsx';
import { fileSize } from '../lib/format.js';
import { discardAllText, leftoverReason, wsText } from '../../core/workspaceText.mjs';
import './workspace.css';

export default function LeftoverWorkspaces({ onToast }) {
  const { t } = useT();
  const [list, setList] = useState(null);
  useEffect(() => {
    let alive = true;
    const read = () => window.room.wsLeftovers?.().then((l) => alive && setList(Array.isArray(l) ? l : [])).catch(() => alive && setList([]));
    read();
    const off = window.room.onWsLeftovers?.(read);
    return () => { alive = false; off?.(); };
  }, []);
  // 남은 것이 없으면 구획을 보이지 않아요.
  if (!list?.length) return null;
  const act = async (fn, done, doneOf) => {
    try {
      const r = await fn();
      const text = doneOf ? doneOf(r) : r?.closed ? done : '';
      if (text) onToast?.(text);
    } catch (e) { onToast?.(e?.message || wsText(t).closeFailed, null, 'error'); }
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
            if (note.text) onToast?.(note.text, null, note.error ? 'error' : undefined);
          } catch (e) { onToast?.(e?.message || wsText(t).closeFailed, null, 'error'); }
        }}>{wsText(t).leftDiscardAll}</BusyButton>}
      </div>
      <div className="set-rows boxed">
        {list.map((x) => {
          const name = x.title || x.folderLabel || `room-${x.roomId}`;
          const where = [x.title && x.folderLabel ? x.folderLabel : '', x.branch].filter(Boolean).join(' · ');
          return (
            <div key={x.roomId} className="set-row ws-left-row">
              <div className="set-title-wrap ws-left-name">
                <div className="set-title"><b title={name}>{name}</b></div>
                <p className="ws-left-why">{[...leftoverReason(x, t), ...(Number.isFinite(x.bytes) ? [`${fileSize(x.bytes)}${x.more ? '+' : ''}`] : [])].join(' · ')}</p>
                {where && <p className="ws-left-where" title={where}>{where}</p>}
              </div>
              <div className="ws-left-actions">
                <BusyButton className="btn sm" onClick={() => act(() => window.room.wsLeftoverReveal(x.roomId))}>{wsText(t).leftReveal}</BusyButton>
                <BusyButton className="btn sm danger" onClick={() => act(() => window.room.wsLeftoverDiscard(x.roomId), wsText(t).leftDiscarded)}>{wsText(t).leftDiscard}</BusyButton>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
