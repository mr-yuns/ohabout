import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRowGuard } from '../lib/rowGuard.js';
import { EmptyState, FailRow, Icon, IconButton, LoadFail, LoadingText } from '../ui.jsx';
import ListPage from '../components/ListPage.jsx';
import { shortWhen } from '../lib/format.js';
import { useT } from '../lib/i18n.jsx';
import { authorLabelOf } from '../../core/botName.mjs';
import { messageText } from '../../core/l10n.mjs';
import { plainPreview } from '../../electron/plainText.mjs';
import { cardLine } from '../../core/notificationPreview.mjs';
import { failure } from '../lib/failure.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from '../components/PullRefresh.jsx';

// 북마크 목록: 메인 프로세스의 계정·서버별 저장소(글 번호만)에서 읽고, 내용은 그때그때 방 서버나 이 Mac 의 보관소에서 가져옵니다.
// 지워졌거나 지금 읽을 수 없는 글(나간 방·열쇠 없음·이 Mac 에 없음)은 열 수 없고 해제만 할 수 있습니다.
// 주 창에서는 채팅 책상 자리를 덮는 화면(ListPage), 별도 창(modal)에서는 창으로 열려요.
export default function BookmarksDialog({ modal = false, onClose, onOpen, onToast }) {
  const { t } = useT();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const loadSeq = useRef(0);
  const listRef = useRef(null);
  const guard = useRowGuard(items && items.map((x) => `${x.roomId}:${x.messageId}`).join(' ')); // 이어서 눌러 올라온 다음 북마크까지 해제하지 않게
  const focusAfter = useRef(null); // 해제한 줄의 자리: 목록이 다시 그려지면 그 자리(다음 줄, 없으면 이전 줄)로 포커스를 옮깁니다.
  useEffect(() => {
    const at = focusAfter.current;
    if (!at || !items) return;
    focusAfter.current = null;
    const rows = listRef.current?.querySelectorAll('.bookmark-row') || [];
    const row = rows[Math.min(at.index, rows.length - 1)];
    // 줄이 하나도 남지 않으면 목록 화면(창)으로 옮깁니다(포커스가 밖으로 사라지지 않게).
    // 줄 안의 단추가 아니라 줄 자체로 가요: Enter 를 두 번 치면 [해제]에서는 다음 북마크까지 해제되고, 여는 단추에서는 그 글이 열리며 창이 닫혔어요.
    (row || at.dialog)?.focus();
  }, [items]);

  // pull: 당겨서 새로고침(U-013). 실패하면 보이던 목록은 그대로 두고 throw 해요(실패는 짧은 알림 줄).
  const load = useCallback(({ pull = false } = {}) => {
    const seq = ++loadSeq.current;
    return window.room.bookmarkList()
      .then((list) => {
        if (!mounted.current || seq !== loadSeq.current) return;
        setItems(Array.isArray(list) ? list : []);
        setError('');
      })
      .catch((e) => {
        if (!mounted.current || seq !== loadSeq.current) return;
        if (pull) throw e;
        setItems((cur) => cur || []);
        setError(failure(e, 'chat.bookmarks.loadFail'));
      });
  }, []);
  const pull = usePullRefresh(() => load({ pull: true }));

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
        focusAfter.current = { index: Math.max(0, (items || []).findIndex(same)), dialog: listRef.current?.closest('.list-page, [role="dialog"]') };
        setItems((current) => current.filter((x) => !same(x)));
      }
    } catch (e) {
      onToast?.(e.message || t('chat.bookmarks.removeFail'), null, 'error');
    }
  }

  return (
    <ListPage title={t('chat.bookmarks.title')} modal={modal} onClose={onClose}>
      <PullRefresh pull={pull} />
      {items === null && <p className="hint"><LoadingText /></p>}
      {items && !items.length && !error && <EmptyState icon={<Icon.Bookmark size={22} />} title={t('chat.bookmarks.none')}>{t('chat.bookmarks.noneHint')}</EmptyState>}
      {items && items.length > 0 && (
        <ul className="bookmark-list" ref={listRef} {...guard}>
          {items.map((item) => (
            <li key={`${item.roomId}:${item.messageId}:${item.threadId || ''}`} className="bookmark-row" tabIndex={-1}>
              <button className="bookmark-open" disabled={item.unavailable} onClick={() => { onClose(); onOpen(item.roomId, item.messageId, item.threadId); }}>
                <span className="bookmark-head"><b>{item.roomTitle || t('chat.bookmarks.unnamed')}</b>{!item.unavailable && <span>{[item.authorName && authorLabelOf(item, { botAlias: item.authorBotAlias }, t), shortWhen(item.createdAt)].filter(Boolean).join(' · ')}</span>}</span>
                <span className="bookmark-body">{item.unavailable ? t('chat.bookmarks.gone') : item.failed ? t('chat.bookmarks.failedOne') : (plainPreview(cardLine(item, messageText(item, t))).trim() || t('chat.turn.noContent'))}</span>
              </button>
              <IconButton label={t('chat.bookmarks.remove')} busyLabel={t('chat.bookmarks.removing')} onClick={() => remove(item)}><Icon.Bookmark size={16} filled /></IconButton>
            </li>
          ))}
        </ul>
      )}
      {/* 글 몇 개만 못 받은 때도(그 줄이 스스로 말해요) 조용히 다시 읽고, 그래도 안 되면 한 줄 */}
      {(error || items?.some((x) => x.failed)) && (items?.length ? <FailRow later onRetry={load} /> : <LoadFail onRetry={load} />)}
    </ListPage>
  );
}
