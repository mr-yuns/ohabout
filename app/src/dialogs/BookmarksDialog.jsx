import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorLine, Icon, IconButton, LoadingText, Modal } from '../ui.jsx';
import { shortWhen } from '../lib/format.js';

// 북마크 목록: 메인 프로세스의 계정·서버별 저장소(글 번호만)에서 읽고, 내용은 그때그때 방 서버나 이 Mac 의 보관소에서 가져옵니다.
// 지워졌거나 지금 읽을 수 없는 글(나간 방·열쇠 없음·이 Mac 에 없음)은 열 수 없고 해제만 할 수 있습니다.
export default function BookmarksDialog({ onClose, onOpen, onToast }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const loadSeq = useRef(0);
  const listRef = useRef(null);
  const focusAfter = useRef(null); // 해제한 줄의 자리: 목록이 다시 그려지면 그 자리(다음 줄, 없으면 이전 줄)로 포커스를 옮깁니다.
  useEffect(() => {
    const at = focusAfter.current;
    if (!at || !items) return;
    focusAfter.current = null;
    const rows = listRef.current?.querySelectorAll('.bookmark-row') || [];
    const row = rows[Math.min(at.index, rows.length - 1)];
    // 줄이 하나도 남지 않으면 창으로 옮깁니다(포커스가 창 밖으로 사라지지 않게).
    (row?.querySelector('[aria-label="북마크 해제"]') || at.dialog)?.focus();
  }, [items]);

  const load = useCallback(() => {
    const seq = ++loadSeq.current;
    setError('');
    return window.room.bookmarkList()
      .then((list) => {
        if (!mounted.current || seq !== loadSeq.current) return;
        setItems(Array.isArray(list) ? list : []);
      })
      .catch((e) => {
        if (!mounted.current || seq !== loadSeq.current) return;
        setItems([]);
        setError(e.message || '북마크를 불러오지 못했어요.');
      });
  }, []);

  useEffect(() => {
    mounted.current = true;
    load();
    const unsubscribe = window.room.onBookmarks?.(() => { load(); });
    const unsubscribeEvents = window.room.onEvent?.((message) => {
      const event = message?.type === 'event' ? message.event : message?.type;
      if (['message.updated', 'message.deleted', 'member.changed', 'room.changed', 'room.deleted', 'spaces.changed', 'rooms.changed'].includes(event)) load();
    });
    return () => {
      mounted.current = false;
      loadSeq.current += 1;
      unsubscribe?.();
      unsubscribeEvents?.();
    };
  }, [load]);

  async function remove(item) {
    const same = (x) => x.roomId === item.roomId && x.messageId === item.messageId;
    try {
      await window.room.bookmarkSet(item.roomId, item.messageId, false);
      if (mounted.current) {
        focusAfter.current = { index: Math.max(0, (items || []).findIndex(same)), dialog: listRef.current?.closest('[role="dialog"]') };
        setItems((current) => current.filter((x) => !same(x)));
      }
      onToast?.('북마크를 해제했어요.');
    } catch (e) {
      onToast?.(e.message || '북마크를 해제하지 못했어요.', null, 'error');
    }
  }

  return (
    <Modal title="북마크" desc="나만 볼 수 있어요." size="lg" onClose={onClose}>
      {error && <ErrorLine text={error} onRetry={() => { setItems(null); load(); }} />}
      {items === null && <p className="hint"><LoadingText /></p>}
      {items?.some(item => item.offline) && <p className="hint">오프라인으로 이 Mac에 받은 내용을 보여 줘요.</p>}
      {items && !items.length && !error && <p className="hint">북마크가 없어요. 메시지에 마우스를 올리고 ⋯ 더 보기에서 ‘북마크’를 누르면 여기에 모여요.</p>}
      {items && items.length > 0 && (
        <ul className="bookmark-list" ref={listRef}>
          {items.map((item) => (
            <li key={`${item.roomId}:${item.messageId}:${item.threadId || ''}`} className="bookmark-row">
              <button className="bookmark-open" disabled={item.unavailable} onClick={() => { onClose(); onOpen(item.roomId, item.messageId, item.threadId); }}>
                <span className="bookmark-head"><b>{item.roomTitle || '이름 없는 채널'}</b>{!item.unavailable && <span>{[item.svcName || item.authorName, shortWhen(item.createdAt)].filter(Boolean).join(' · ')}</span>}</span>
                <span className="bookmark-body">{item.unavailable ? '삭제됐거나 지금 읽을 수 없는 메시지예요.' : (item.body || '(내용 없음)')}</span>
              </button>
              <IconButton label="북마크 해제" busyLabel="해제하는 중" onClick={() => remove(item)}><Icon.Bookmark size={16} filled /></IconButton>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
