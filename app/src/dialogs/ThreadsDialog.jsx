import React from 'react';
import { EmptyState, FailRow, Icon, IconButton, LoadFail, LoadingText } from '../ui.jsx';
import ListPage from '../components/ListPage.jsx';
import { shortWhen } from '../lib/format.js';
import { useT } from '../lib/i18n.jsx';
import { threadKey, threadTitle } from '../lib/myThreads.js';
import { useSteadyThreads } from '../lib/useMyThreads.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { useReadOn } from '../lib/useReadOn.js';
import { useRowGuard } from '../lib/rowGuard.js';
import PullRefresh from '../components/PullRefresh.jsx';
import ThreadSub from '../components/ThreadSub.jsx';

// 스레드 목록(시안 dlg.threads, D-34 13): 내가 낀 스레드 모두를 최근 답글 차례로 보고, 새 답글이 있는 것만 굵어요. 누르면 그 스레드를 열고, ✕ 로 이 Mac 의 목록에서 숨겨요.
// 주 창에서는 채팅 책상 자리를 덮는 화면(ListPage), 별도 창(modal)에서는 창으로 열려요.
// threads: App 의 useMyThreads(열려 있는 동안만 받음). 끝이 보이면 더 지난 스레드를 이어 받아요. 옛 서버(all: false)면 새 답글이 있는 스레드만이에요.
export default function ThreadsDialog({ threads, roomTitle = () => '', modal = false, onClose, onOpen }) {
  const { t } = useT();
  const { items, more = false, loading = false, moreError = null } = threads;
  const [rows, list, turn] = useSteadyThreads(items);
  const guard = useRowGuard(items && turn); // 새 답글로 차례가 바뀌거나 줄이 빠진 바로 그때 누른 것이 다른 줄에 닿지 않게
  // 맨 위에서 더 당기면(트랙패드·휠·F5·⌘R) 다시 읽어요(U-013).
  const pull = usePullRefresh(threads.refresh, { disabled: !threads.refresh });
  const { end, stopped, again } = useReadOn({ id: 'my-threads', more, loading, stop: !!moreError || !!threads.error, count: rows?.length || 0, onMore: threads.loadMore });
  return (
    <ListPage title={t('chat.threads.title')} modal={modal} onClose={onClose}>
      {threads.refresh && <PullRefresh pull={pull} />}
      {(rows === null || (!rows.length && more && !stopped)) && !threads.error && <p className="hint"><LoadingText /></p>}
      {rows && !rows.length && !more && !threads.error && (threads.all === false
        ? <EmptyState icon={<Icon.Reply size={22} />} title={t('chat.threads.noneNew')}>{t('chat.threads.noneNewHint')}</EmptyState>
        : <EmptyState icon={<Icon.Reply size={22} />} title={t('chat.threads.none')}>{t('chat.threads.noneHint')}</EmptyState>)}
      {rows && rows.length > 0 && (
        <ul className="bookmark-list thread-list" ref={list} {...guard}>
          {rows.map((item) => (
            <li key={threadKey(item)} className={`bookmark-row${item.unread ? ' unread' : ''}`}>
              <button className="bookmark-open" onClick={() => { onClose(); onOpen(item); }}>
                <span className="thread-line"><span className="thread-title">{threadTitle(item, t)}</span><span className="thread-when">{shortWhen(item.lastAt)}</span></span>
                <ThreadSub item={item} place={item.roomTitle || roomTitle(item.roomId) || t('chat.bookmarks.unnamed')} />
              </button>
              <IconButton label={t('chat.threads.hide')} busyLabel={t('chat.threads.hiding')} onClick={() => threads.hide(item)}><Icon.Close size={15} /></IconButton>
            </li>
          ))}
        </ul>
      )}
      {threads.error && (rows?.length ? <FailRow later onRetry={threads.retry} /> : <LoadFail onRetry={threads.retry} />)}
      {moreError && !threads.error && <FailRow beside={!!rows?.length} onRetry={threads.loadMore} />}
      {stopped ? <div className="fold-end"><button type="button" className="btn text sm" onClick={again}>{t('room.info.more')}</button></div>
        : more && !moreError && !threads.error && <div ref={end} className="fold-end" role="status">{rows?.length > 0 && <LoadingText text={<span className="sr-only">{t('common.loading')}</span>} />}</div>}
    </ListPage>
  );
}
