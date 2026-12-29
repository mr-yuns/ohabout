// 목록 한 벌(ListRoot.jsx)의 줄. 채널·DM·에이전트·서비스 봇이 모두 같은 두 줄이에요: 이름 · 시각 / 마지막 말(또는 상태) · 표시.
import React, { createContext, useContext } from 'react';
import { IconButton, Sheet, glueParticles } from './parts.jsx';

/** 켜면 그 안의 줄(RoomRow·TaskRow)을 이 모양으로 그려요 */
export const SlimContext = createContext(false);
export const useSlim = () => useContext(SlimContext);

/** note: 나를 기다리거나 실패한 상태 { kind: 'wait'|'failed'|…, text }. 둘째 줄 맨 앞에 색으로. tile: 앞머리 그림을 옅은 칸에 담아요(얼굴이 아닌 것) */
export function SlimLine({ mark, tile = false, name, flags = null, strong = false, tail = null, when = '', sub = '', note = null, ...press }) {
  return (
    <button type="button" className={`side-row${strong ? ' unread' : ''}`} {...press}>
      <span className={`side-mark${tile ? ' tile' : ''}`} aria-hidden="true">{mark}</span>
      <span className="side-two" aria-hidden="true">
        <span className="side-line"><span className="side-name">{glueParticles(name)}</span>{flags}<span className="side-when">{when}</span></span>
        {sub || note || tail ? <span className="side-line"><span className="side-sub">{note ? <b className={note.kind}>{note.text}</b> : null}{note && sub ? ' · ' : ''}{sub}</span>{tail ? <span className="side-tail">{tail}</span> : null}</span> : null}
      </span>
    </button>
  );
}

/** 첫 묶음 제목 오른쪽 끝의 거르기 단추와 그 시트. on: 거르는 중(강조색) */
export function ListFilter({ label, on, open, setOpen, children }) {
  return (
    <div className="side-filter">
      <IconButton icon="Filter" label={label} size={20} className={on ? 'accent' : ''} aria-haspopup="dialog" onClick={() => setOpen(true)} />
      <Sheet open={open} onClose={() => setOpen(false)} title={label}>{children}</Sheet>
    </div>
  );
}
