import React from 'react';
import '../workspace-layout.css';

// 둘째 칸 목록 머리(채팅 목록 Sidebar 와 에이전트 목록 SessionList 가 함께 씀): 위 막대 바로 아래 제목 줄(오른쪽 끝은 목록 접기 단추 자리), 그 앞에 단추 자리.
// 막대로 목록을 바꿔도 머리 줄·단추 자리는 그대로이고 제목 글자만 바뀌어요(from: 바뀌기 전 제목, lib/listSwap.js 가 짧게 겹쳐 흐림).
// onTitle 을 주면 제목이 단추(에이전트 목록: 누르면 맨 위로)예요.
export default function ListHead({ title, label, tip, onTitle, from = null, children }) {
  const swap = from?.title ? ' list-swap-new' : '';
  return (
    <div className="sidebar-top drag list-head">
      <h2 className="side-title" aria-label={label}>
        {onTitle
          ? <button type="button" className={`side-space-name solo-list-title${swap}`} onClick={onTitle}>{title}</button>
          : <span className={`side-space-name${swap}`} title={tip}>{title}</span>}
        {from?.title && <span className="side-space-name list-swap-old" aria-hidden="true">{from.title}</span>}
      </h2>
      <span className="side-top-btn">{children}</span>
    </div>
  );
}
