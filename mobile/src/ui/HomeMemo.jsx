// "내 메모" 화면(목록 머리 ⋯ 의 '내 메모'): Mac 홈과 같은 달력과 메모장(@app/components/DayBook.jsx)을 위에서 아래로. 적으면 저절로 저장돼요.
// 글은 이 폰 열쇠로 잠가 서버에 두고(bridge/session.js memo*, core/memos.mjs) Mac 과 함께 써요. 다른 기기에서 바뀌면 memo.changed 로 다시 읽어요.
import React, { useMemo, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { DayPad, MemoIndex, MonthCalendar, useDayBook } from '@app/components/DayBook.jsx';
import { createMemoSaver } from '@app/lib/memoSaver.js';
import { useMemoBook } from '@app/lib/useMemoBook.js';
import { useStableCallback } from '@app/lib/useStableCallback.js';
import { ConfirmSheet, FailRow, Header, Icon, Spinner, errorText, haptic } from './parts.jsx';
import { memoDraftBox } from './memoDraft.js';
import './dayBook.css';

function subscribe(room, onEvent, later) {
  room.on?.('event', onEvent);
  room.on?.('foreground', later);
  return () => { room.off?.('event', onEvent); room.off?.('foreground', later); };
}
const PlainIcon = ({ label, active, onClick, children }) => <button type="button" className="icon-btn" aria-label={label} aria-pressed={active === undefined ? undefined : !!active} onClick={() => { haptic('tap'); onClick(); }}>{children}</button>;
const UI = { Icon, IconButton: PlainIcon };

// 저장은 로그인 하나에 하나: 화면을 떠나도 하던 저장이 이어지고, 다른 계정이 되면 멈춰요
const savers = new WeakMap(); // room → { epoch, store, saver }
function saverOf(room) {
  const was = savers.get(room);
  if (was && was.epoch === room.epoch && was.store === room.drafts) return was.saver;
  was?.saver.stop();
  const { epoch } = room;
  const saver = createMemoSaver({
    allowed: () => room.epoch === epoch,
    box: memoDraftBox(room),
    send: { list: () => room.memoList(), add: (text, day, id, pinned) => room.memoAdd(text, pinned, day, id), edit: (m, text) => room.memoEdit(m, text), remove: (id) => room.memoRemove(id) },
  });
  savers.set(room, { epoch, store: room.drafts, saver });
  return saver;
}

const toPad = () => requestAnimationFrame(() => document.querySelector('.memo-screen .pad')?.scrollIntoView({ block: 'nearest' })); // 목록에서 고르면 위의 메모장이 보이게

export default function MemoScreen({ c }) {
  return <Memos key={c.room.epoch} c={c} />;
}
function Memos({ c }) {
  const { t } = useT();
  const { room, toast } = c;
  const [saver] = useState(() => saverOf(room));
  const memos = useMemoBook({ room, subscribe, saver, onFail: (e) => toast?.(errorText(e), 'bad'), onClash: (state, title) => toast?.(t(`home.memo.away.${state}`, { title }), 'bad'),
    onRemoved: (undo) => toast?.(t('home.memo.erased'), '', 0, { label: t('misc.confirm.undo'), onClick: undo }) });
  const book = useDayBook(memos.list);
  const [ask, setAsk] = useState(null); // 지울 메모
  const pin = useStableCallback((m) => memos.pin(m));
  const api = useMemo(() => ({ pin, remove: setAsk, open: (u) => window.room.openExternal?.(u), why: (e) => errorText(e), reload: memos.reload }), [pin, memos.reload]);
  const onOpen = useStableCallback((m) => { haptic('tap'); book.onOpen(m); toPad(); });
  const onNew = useStableCallback(() => { book.onNew(); toPad(); });
  const none = memos.error && !memos.list.length;
  return (
    <div className="screen home-screen memo-screen" data-step-back={book.big ? '' : undefined}>
      {/* 크게 보기에서 뒤로 가면 작게 보기로 */}
      <Header title={t('home.memo.title')} onBack={book.big ? () => book.onBig(false) : c.back} />
      <div className="scroll list-scroll">
        <MonthCalendar {...book} onOpen={onOpen} ui={UI} />
        {book.big ? null : memos.list === null ? <section className="pad"><p className="pad-note"><Spinner small /> {t('mobile.memo.loading')}</p></section>
          : <DayPad key={book.padKey} {...book} saver={saver} api={api} ui={UI} note={none ? <FailRow onRetry={memos.reload} /> : null} />}
        {!book.big && memos.list && !none ? <MemoIndex {...book} onOpen={onOpen} onNew={onNew} ui={UI} /> : null}
        <ConfirmSheet open={!!ask} onClose={() => setAsk(null)} title={t('home.memo.askRemove')} note={t('mobile.memo.removeNote')} confirm={t('home.memo.remove')} onConfirm={() => { const m = ask; setAsk(null); return saver.erase(m.id); }} />
      </div>
    </div>
  );
}
