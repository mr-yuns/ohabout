import React from 'react';
import { EmptyState, Icon, IconButton, LoadingText } from '../ui.jsx';
import ListPage from '../components/ListPage.jsx';
import { shortWhen } from '../lib/format.js';
import { useT } from '../lib/i18n.jsx';
import { failureText } from '../lib/failure.js';
import { threadPreview } from '../lib/unreadThreads.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from '../components/PullRefresh.jsx';
import { useScreenFail } from '../lib/appNotice.js';

// 스레드 목록(시안 dlg.threads): 새 답글이 있는 스레드를 모아 보고, 누르면 그 스레드를 열고, ✕ 로 이 Mac 의 목록에서 숨겨요.
// 주 창에서는 채팅 책상 자리를 덮는 화면(ListPage), 별도 창(modal)에서는 창으로 열려요.
// 데이터는 알림 목록의 스레드와 같은 것(App 의 alertThreads: items·error·retry·hide)이고, 목록 줄은 북마크 대화상자와 같은 모양이에요.
export default function ThreadsDialog({ threads, roomTitle = () => '', modal = false, onClose, onOpen }) {
  const { t } = useT();
  const items = threads.items;
  // 맨 위에서 더 당기면(트랙패드·휠·F5·⌘R) 다시 읽어요(U-013). 알림 목록의 스레드와 같은 자료라 둘 다 새로워져요.
  const pull = usePullRefresh(threads.refresh, { disabled: !threads.refresh });
  // 못 읽었으면 붉은 줄 + [다시 시도] 대신 앱 맨 위 안내 띠(↻ = 다시 읽기), 여기는 중립 한 줄.
  useScreenFail(threads.error ? failureText(t, threads.error) : '', threads.retry);
  return (
    <ListPage title={t('chat.threads.title')} modal={modal} onClose={onClose}>
      {threads.refresh && <PullRefresh pull={pull} />}
      {threads.error && !items?.length && <p className="hint">{t('misc.notice.notLoaded')}</p>}
      {items === null && !threads.error && <p className="hint"><LoadingText /></p>}
      {items && !items.length && !threads.error && <EmptyState icon={<Icon.Reply size={22} />} title={t('chat.threads.none')}>{t('chat.threads.noneHint')}</EmptyState>}
      {items && items.length > 0 && (
        <>
          <p className="hint">{t('chat.threads.hideHint')}</p>
          <ul className="bookmark-list">
            {items.map((item) => (
              <li key={`${item.roomId}:${item.threadId}`} className="bookmark-row">
                <button className="bookmark-open" onClick={() => { onClose(); onOpen(item); }}>
                  <span className="bookmark-head"><b>{roomTitle(item.roomId) || t('chat.bookmarks.unnamed')}</b><span>{[t('chat.threads.newReplies', { n: item.unread > 99 ? '99+' : item.unread }), shortWhen(item.lastAt)].filter(Boolean).join(' · ')}</span></span>
                  <span className="bookmark-body">{threadPreview(item, t) || t('chat.turn.noContent')}</span>
                </button>
                <IconButton label={t('chat.threads.hide')} title={t('chat.threads.hideTitle')} busyLabel={t('chat.threads.hiding')} onClick={() => threads.hide(item)}><Icon.Close size={15} /></IconButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </ListPage>
  );
}
