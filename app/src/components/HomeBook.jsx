// Mac 홈(막대의 홈): 왼쪽에 달력과 메모 목록, 오른쪽에 큰 메모장(2026-12-30 소유자). 부품은 폰과 함께 쓰는 DayBook.jsx.
// 둘째 칸 목록 없이 오른쪽 화면 전체에 보이고, 채팅·에이전트 책상은 그려 둔 채 숨겨요(.app.home-view, homeBoard.css). 나를 기다리는 일은 위 막대의 종과 막대 단추의 배지가 알려요.
import React, { useMemo, useState } from 'react';
import { Confirm, FailRow, Icon, IconButton, LoadingText } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { memoDraftBox } from '../lib/memoDraft.js';
import { createMemoSaver } from '../lib/memoSaver.js';
import { useMemoBook } from '../lib/useMemoBook.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { useStableCallback } from '../lib/useStableCallback.js';
import PullRefresh from './PullRefresh.jsx';
import { DayPad, MemoIndex, MonthCalendar, useDayBook } from './DayBook.jsx';
import '../homeBoard.css';

const UI = { Icon, IconButton };
function subscribe(room, onEvent, later) {
  window.addEventListener('focus', later);
  const off = room.onEvent?.(onEvent);
  return () => { window.removeEventListener('focus', later); off?.(); };
}

// 저장은 로그인 하나에 하나: 홈을 떠나도 하던 저장이 이어지고, 다른 계정이 되면 멈춰요
let last = null; // { session, saver }
function saverOf({ session, draftBase, allowed }) {
  if (last?.session === session) return last.saver;
  last?.saver.stop();
  const room = window.room;
  const saver = createMemoSaver({
    allowed,
    box: memoDraftBox(localStorage, draftBase),
    send: { list: () => room.memoList(), add: (text, day, id, pinned) => room.memoAdd(text, pinned, day, id), edit: (m, text) => room.memoEdit(m.id, m.rev, text, m.day), remove: (id) => room.memoRemove(id) },
  });
  last = { session, saver };
  return saver;
}

/** strips: 창 전체 알림 띠(연결 띠·끄기 대기 등, U-017) · start: 시작 목록(다 끝내기 전까지) · memos: 이 서버에 메모가 있는지 · 나머지는 Book 이 받아요 */
export default function HomeBook({ strips = null, start = null, memos = true, ...rest }) {
  const { t } = useT();
  return (
    <main className="home-board" aria-label={t('home.board.aria')}>
      <div className="board-top drag" />
      {strips && <div className="shell-strips">{strips}</div>}
      {start && <div className="book-start">{start}</div>}
      {memos ? <Book {...rest} /> : <NoMemos />}
    </main>
  );
}

/** 메모가 없는 옛 서버: 달력은 그대로 */
function NoMemos() {
  const { t } = useT();
  const book = useDayBook(null);
  return <div className={`book${book.big ? ' big' : ''}`}><div className="book-side"><MonthCalendar {...book} ui={UI} /></div>{!book.big && <section className="pad"><p className="pad-note">{t('home.memo.off')}</p></section>}</div>;
}

/** session: 로그인마다 다른 값 · draftBase: 쓰던 글을 남길 자리(lib/memoDraft.js) · allowed(): 지금 이 계정으로 보내도 되는지 · switchingAccount: 계정을 바꾸는 중 · onRefresh: 새로고침할 때 함께 다시 읽을 것 */
function Book({ session, draftBase, allowed, switchingAccount = false, onRefresh = null, onToast }) {
  const { t } = useT();
  const [saver] = useState(() => saverOf({ session, draftBase, allowed }));
  const memos = useMemoBook({ room: window.room, subscribe, saver, hold: switchingAccount, onFail: (e) => onToast(e.message, null, 'error'), onClash: (state, title) => onToast(t(`home.memo.away.${state}`, { title }), null, 'error'),
    onRemoved: (undo) => onToast(t('home.memo.erased'), null, 'info', { label: t('misc.confirm.undo'), run: undo }) });
  const book = useDayBook(memos.list);
  const [ask, setAsk] = useState(null); // 지울 메모
  const pin = useStableCallback((m) => memos.pin(m));
  const api = useMemo(() => ({ pin, remove: setAsk, open: (u) => window.room.openExternal(u), why: (e) => e.message, reload: memos.reload }), [pin, memos.reload]);
  const pull = usePullRefresh(() => Promise.all([memos.reload(true), onRefresh?.()]));
  const none = memos.error && !memos.list.length;
  return (
    <div className={`book${book.big ? ' big' : ''}`} inert={switchingAccount}>
      <div className="book-side">
        <MonthCalendar {...book} ui={UI} />
        {!book.big && memos.list && !none && <MemoIndex {...book} ui={UI} head={<PullRefresh pull={pull} />} />}
      </div>
      {book.big ? null : memos.list === null ? <section className="pad"><div className="pad-note" role="status"><LoadingText /></div></section>
        : <DayPad key={book.padKey} {...book} saver={saver} api={api} ui={UI} note={none ? <FailRow onRetry={memos.reload} /> : null} />}
      {ask && !switchingAccount && <Confirm title={t('home.memo.askRemove')} confirmLabel={t('home.memo.remove')} danger onClose={() => setAsk(null)} onConfirm={() => { const m = ask; setAsk(null); void saver.erase(m.id); }} />}
    </div>
  );
}
