// 목록 한 벌(ListRoot.jsx)의 줄. 채널·DM·에이전트·서비스 봇이 모두 같은 두 줄이에요: 이름 · 시각 / 마지막 말(또는 상태) · 표시.
import React, { createContext, useContext } from 'react';
import { IconButton, Sheet, Spinner, glueParticles } from './parts.jsx';

/** 켜면 그 안의 줄(RoomRow·TaskRow)을 이 모양으로 그려요 */
export const SlimContext = createContext(false);
export const useSlim = () => useContext(SlimContext);
/** 지금 접속 중인 사람 번호(Set). 다이렉트 메시지 줄의 얼굴에 초록 점(OnlinePeople.jsx 가 채워요, 끊겼거나 모르면 null) */
export const OnlineIds = createContext(null);

/** note: 나를 기다리거나 실패한 상태 { kind: 'wait'|'failed'|…, text }. 둘째 줄 맨 앞에 색으로. plain: 얼굴이 아닌 앞머리 그림(#), 바탕 없이. mark 가 없으면 이름이 줄 왼쪽 끝부터.
 * lead: 둘째 줄 맨 앞 작은 그림(작업의 플랫폼). state: 줄 오른쪽 끝의 상태 표시(TaskState) */
export function SlimLine({ mark = null, plain = false, lead = null, state = null, name, flags = null, strong = false, tail = null, when = '', sub = '', note = null, ...press }) {
  return (
    <button type="button" className={`side-row${strong ? ' unread' : ''}`} {...press}>
      {mark ? <span className={`side-mark${plain ? ' plain' : ''}`} aria-hidden="true">{mark}</span> : null}
      <span className="side-two" aria-hidden="true">
        <span className="side-line"><span className="side-name">{glueParticles(name)}</span>{flags}{when ? <span className="side-when">{when}</span> : null}</span>
        {sub || note || tail ? <span className="side-line">{lead ? <span className="side-lead">{lead}</span> : null}<span className="side-sub">{note ? <b className={note.kind}>{note.text}</b> : null}{note && sub ? ' · ' : ''}{sub}</span>{tail ? <span className="side-tail">{tail}</span> : null}</span> : null}
      </span>
      {state}
    </button>
  );
}

/** 작업 줄 오른쪽 끝의 상태: run 일하는 중(도는 고리) · wait 승인·답 기다림 · new 새 답변 · failed 실패 · idle 쉬는 중. 뜻은 줄의 화면 읽기 이름에 있어요 */
export const TaskState = ({ kind }) => <span className={`side-state ${kind}`} aria-hidden="true">{kind === 'run' ? <Spinner small /> : <i />}</span>;

/** 첫 묶음 제목 오른쪽 끝의 거르기 단추와 그 시트. on: 거르는 중(강조색) */
export function ListFilter({ label, on, open, setOpen, children }) {
  return (
    <div className="side-filter">
      <IconButton icon="Filter" label={label} size={20} className={on ? 'accent' : ''} aria-haspopup="dialog" onClick={() => setOpen(true)} />
      <Sheet open={open} onClose={() => setOpen(false)} title={label}>{children}</Sheet>
    </div>
  );
}
