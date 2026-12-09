import React from 'react';
import { Dot } from '../ui.jsx';
import { statusText } from '../lib/statusLine.js';

// 입력칸 위 상태 줄: 입력 중·에이전트 진행·봇끼리 대화·봇 답변 대기/준비를 한 줄에 모아요(lib/statusLine.js).
// 메시지 목록 밖, 입력칸 묶음(.dock) 맨 위에 늘 같은 높이로 자리를 잡아 두고 글만 바꿔요. 그래서 상태가 생기거나 없어져도
// 목록 높이·스크롤 자리가 그대로이고, 다른 글과 겹치지 않아요. 여럿이면 " · " 로 잇고 넘치면 말줄임(전체 글은 title).
// items: [{ key, text, busy?, review? }] · actions: 줄 끝 단추(봇끼리 대화 [멈추기])
export default function StatusLine({ items = [], actions = null }) {
  const text = statusText(items);
  const busy = items.some((x) => x.busy);
  const review = !busy && items.some((x) => x.review);
  return (
    <div className="status-line" role="status" aria-live="polite" title={text || undefined}>
      {text && (busy ? <i className="spin sm accent" aria-hidden="true" /> : review ? <Dot tone="accent" /> : null)}
      {text && <span className="status-text">{text}</span>}
      {text && actions}
    </div>
  );
}
