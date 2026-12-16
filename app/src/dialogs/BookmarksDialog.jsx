import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EmptyState, Icon, IconButton, LoadingText } from '../ui.jsx';
import ListPage from '../components/ListPage.jsx';
import { shortWhen } from '../lib/format.js';
import { useT } from '../lib/i18n.jsx';
import { messageText } from '../../core/l10n.mjs';
import { failure, failureText } from '../lib/failure.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from '../components/PullRefresh.jsx';
import { useScreenFail } from '../lib/appNotice.js';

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
  const focusAfter = useRef(null); // 해제한 줄의 자리: 목록이 다시 그려지면 그 자리(다음 줄, 없으면 이전 줄)로 포커스를 옮깁니다.
  useEffect(() => {
    const at = focusAfter.current;
    if (!at || !items) return;
    focusAfter.current = null;
    const rows = listRef.current?.querySelectorAll('.bookmark-row') || [];
    const row = rows[Math.min(at.index, rows.length - 1)];
    // 줄이 하나도 남지 않으면 목록 화면(창)으로 옮깁니다(포커스가 밖으로 사라지지 않게).
    (row?.querySelector('[data-bm-remove]') || at.dialog)?.focus();
  }, [items]);

  // pull: 당겨서 새로고침(U-013). 실패하면 보이던 목록은 그대로 두고 throw 해요(실패는 앱 맨 위 안내 띠).
  const load = useCallback(({ pull = false } = {}) => {
    const seq = ++loadSeq.current;
    if (!pull) setError('');
    return window.room.bookmarkList()
      .then((list) => {
        if (!mounted.current || seq !== loadSeq.current) return;
        setItems(Array.isArray(list) ? list : []);
        setError('');
      })
      .catch((e) => {
        if (!mounted.current || seq !== loadSeq.current) return;
        if (pull) throw e;
        setItems([]);
        setError(failure(e, 'chat.bookmarks.loadFail'));
      });
  }, []);
  const pull = usePullRefresh(() => load({ pull: true }));
  // 못 읽었으면 붉은 줄 + [다시 시도] 대신 앱 맨 위 안내 띠(↻ = 다시 읽기), 여기는 중립 한 줄.
  useScreenFail(error ? failureText(t, error) : '', () => { setItems(null); return load(); });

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
      onToast?.(t('chat.bookmarks.removed'));
    } catch (e) {
      onToast?.(e.message || t('chat.bookmarks.removeFail'), null, 'error');
    }
  }

  return (
    <ListPage title={t('chat.bookmarks.title')} modal={modal} onClose={onClose}>
      <PullRefresh pull={pull} />
      {error && !items?.length && <p className="hint">{t('misc.notice.notLoaded')}</p>}
      {items === null && <p className="hint"><LoadingText /></p>}
      {items?.some(item => item.offline) && <p className="hint">{t('chat.bookmarks.offline')}</p>}
      {items && !items.length && !error && <EmptyState icon={<Icon.Bookmark size={22} />} title={t('chat.bookmarks.none')}>{t('chat.bookmarks.noneHint')}</EmptyState>}
      {items && items.length > 0 && (
        <ul className="bookmark-list" ref={listRef}>
          {items.map((item) => (
            <li key={`${item.roomId}:${item.messageId}:${item.threadId || ''}`} className="bookmark-row">
              <button className="bookmark-open" disabled={item.unavailable} onClick={() => { onClose(); onOpen(item.roomId, item.messageId, item.threadId); }}>
                <span className="bookmark-head"><b>{item.roomTitle || t('chat.bookmarks.unnamed')}</b>{!item.unavailable && <span>{[item.svcName || item.authorName, shortWhen(item.createdAt)].filter(Boolean).join(' · ')}</span>}</span>
                <span className="bookmark-body">{item.unavailable ? t('chat.bookmarks.gone') : (messageText(item, t) || t('chat.turn.noContent'))}</span>
              </button>
              <IconButton data-bm-remove label={t('chat.bookmarks.remove')} busyLabel={t('chat.bookmarks.removing')} onClick={() => remove(item)}><Icon.Bookmark size={16} filled /></IconButton>
            </li>
          ))}
        </ul>
      )}
    </ListPage>
  );
}
