// 스레드(홈 맨 아래 줄에서 엶, D-34 13): 내가 낀 스레드(내가 시작했거나 답했거나 불린 것) 모두를 최근 답글 차례로. 새 답글이 있는 것만 굵어요.
// 자료·이어 받기·보던 차례 지키기는 Mac 과 같은 @app/lib/useMyThreads.js. 옛 서버면 새 답글이 있는 스레드만 보여요.
import React, { useMemo } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { shortWhen } from '@app/lib/format.js';
import { threadKey, threadTitle } from '@app/lib/myThreads.js';
import { useMyThreads, useSteadyThreads } from '@app/lib/useMyThreads.js';
import { useRowGuard } from '@app/lib/rowGuard.js';
import ThreadSub from '@app/components/ThreadSub.jsx';
import { Empty, FailRow, Header, LoadFail, Skeleton, haptic, usePull } from './parts.jsx';
import { noticePlace } from './Notices.jsx';
import { OlderEnd } from './RoomShelf.jsx';
import { Fence } from './Fence.jsx';
import './activity.css';

const sourceOf = (room) => ({
  api: (method, path) => room.api(method, path),
  subscribe: (run) => {
    const onFront = () => run();
    room.on('event', run);
    room.on('foreground', onFront);
    return () => { room.off('event', run); room.off('foreground', onFront); };
  },
});

// active: 이 화면이 맨 위에 있음. 다른 화면이 덮은 동안에는 서버에 묻지 않아요
export default function ThreadsScreen({ c, active = true }) {
  const { t } = useT();
  const source = useMemo(() => sourceOf(c.room), [c.room]);
  const threads = useMyThreads({ ...source, active, key: c.user?.id });
  const [rows, list, turn] = useSteadyThreads(threads.items);
  const guard = useRowGuard(rows && turn);
  const { bind, indicator } = usePull(threads.refresh);
  const { more, error } = threads;
  const none = t(threads.all ? 'chat.threads.none' : 'chat.threads.noneNew');
  const hint = t(threads.all ? 'chat.threads.noneHint' : 'chat.threads.noneNewHint');
  return (
    <div className="screen">
      <Header title={t('chat.threads.title')} onBack={c.back} />
      <div className="scroll grouped my-threads" {...bind} {...guard}>
        {indicator}
        {error ? (rows?.length ? <FailRow above later onRetry={threads.retry} /> : <LoadFail className="whole" onRetry={threads.retry} />) : null}
        {!rows && !error ? <Skeleton kind="rows" rows={6} label={t('common.loading')} /> : null}
        {rows?.length ? (
          <section className="section"><div className="section-body" ref={list}>
            {rows.map((x) => <Fence key={threadKey(x)} where="thread-row" id={threadKey(x)}>{() => (
              <button type="button" className={`note-row tap${x.unread ? ' unread' : ''}`} onClick={() => { haptic('tap'); c.openRoom(x.roomId, { focusId: x.threadId, threadId: x.threadId, only: true }); }}>
                <span className="note-text">
                  <span className="note-title">{threadTitle(x, t)}</span>
                  <ThreadSub className="note-sub" item={x} place={noticePlace({ roomId: x.roomId, roomTitle: x.roomTitle || c.rooms.find((r) => r.id === x.roomId)?.title || '' }, c.rooms)} />
                </span>
                <span className="note-when">{x.lastAt ? shortWhen(x.lastAt) : ''}</span>
              </button>
            )}</Fence>)}
          </div></section>
        ) : null}
        {rows && !error ? <OlderEnd id="my-threads" hasMore={more} loading={threads.loading} error={threads.moreError ? ' ' : ''} count={rows.length} onMore={threads.loadMore} failText={t('common.loadFail')} /> : null}
        {rows && !rows.length && !more && !error ? <Empty icon="Reply" title={none}>{hint}</Empty> : null}
      </div>
    </div>
  );
}
