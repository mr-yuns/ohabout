import React, { useCallback, useSyncExternalStore } from 'react';
import { useT } from '../lib/i18n.jsx';
import { Dot } from '../ui.jsx';
import { statusText, statusSummary, typingNames } from '../lib/statusLine.js';

// 입력칸 위 상태 줄: 입력 중·에이전트 진행·봇끼리 대화·봇 답변 대기/준비를 한 줄에 모아요(lib/statusLine.js).
// 메시지 목록 밖, 입력칸 묶음(.dock) 맨 위에 늘 같은 높이로 자리를 잡아 두고 글만 바꿔요. 그래서 상태가 생기거나 없어져도
// 목록 높이·스크롤 자리가 그대로이고, 다른 글과 겹치지 않아요. 여럿이면 " · " 로 잇고 넘치면 말줄임(전체 글은 title).
// 보이는 줄은 진행 문구가 바뀔 때마다 글이 바뀌어 알림을 꺼요(aria-live="off"). 화면 읽기 프로그램에는 옆의 숨은 요약(summary,
// lib/statusLine.js statusSummary)만 알려요. 요약은 어떤 일이 시작되거나 끝날 때만 바뀌어요.
// items: [{ key, text, say?, busy?, review? }] · summary: 숨은 알림 글 · actions: 줄 끝 단추(봇끼리 대화 [멈추기])
export default function StatusLine({ items = [], summary = '', actions = null }) {
  const text = statusText(items);
  const busy = items.some((x) => x.busy);
  const review = !busy && items.some((x) => x.review);
  return (
    <>
      <div className="status-line" aria-live="off" title={text || undefined}>
        {text && (busy ? <i className="spin sm accent" aria-hidden="true" /> : review ? <Dot tone="accent" /> : null)}
        {text && <span className="status-text">{text}</span>}
        {text && actions}
      </div>
      <span className="sr-only" role="status">{summary}</span>
    </>
  );
}


const emptyTyping = [];
export function RoomStatusLine({ typingStore, roomId, members, meId, items, actions }) {
  const { t, list } = useT();
  const subscribe = useCallback(notify => typingStore?.subscribe(roomId, notify) || (() => {}), [typingStore, roomId]);
  const snapshot = useCallback(() => typingStore?.snapshot(roomId) || emptyTyping, [typingStore, roomId]);
  const typing = useSyncExternalStore(subscribe, snapshot, snapshot);
  const names = typingNames(typing, members, meId);
  const text = names.length ? t('chat.room.typing', { names }) : '';
  const visible = text ? [{ key: 'typing', text, say: text }, ...items] : items;
  return <StatusLine items={visible} summary={statusSummary(visible, list)} actions={actions} />;
}
