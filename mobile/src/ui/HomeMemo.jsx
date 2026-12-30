// 왼쪽 목록의 달력과 메모(소유자 결정 2026-12-30). 달력: 날을 고르면 그날의 메모장. 메모: 모든 메모의 목록이고, 누르면 그 메모 하나가 열려요. Mac 홈과 같은 부품(@app/components/DayBook.jsx)이고, 적으면 저절로 저장돼요.
// 글은 이 폰 열쇠로 잠가 서버에 두고(bridge/session.js memo*, core/memos.mjs) Mac 과 함께 써요. 다른 기기에서 바뀌면 memo.changed 로 다시 읽어요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { newMemoId } from '@core/memos.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { DayPad, MemoIndex, MonthCalendar, useDayBook } from '@app/components/DayBook.jsx';
import { dayKey, dayTitle } from '@app/lib/memoDays.js';
import { createMemoSaver } from '@app/lib/memoSaver.js';
import { useMemoBook } from '@app/lib/useMemoBook.js';
import { useStableCallback } from '@app/lib/useStableCallback.js';
import { ConfirmSheet, Empty, FailRow, Header, Icon, IconButton, PushedScreen, Spinner, errorText, haptic } from './parts.jsx';
import { motionToken } from './glide.js';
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

const toPad = () => requestAnimationFrame(() => document.querySelector('.memo-screen .pad')?.scrollIntoView({ block: 'nearest' })); // 크게 보기에서 고르면 그 메모장이 보이게

/** calendar: 달력과 고른 날의 메모장. 아니면 모든 메모의 목록이고, 누르면 그 메모 하나가 화면을 차지해요 */
export default function MemoScreen({ c, calendar = false }) {
  return calendar ? <CalendarScreen key={c.room.epoch} c={c} /> : <MemosScreen key={c.room.epoch} c={c} />;
}

/** 두 화면이 함께 쓰는 것: 메모 목록, 지우기 전에 묻는 시트 */
function useMemos(c) {
  const { t } = useT();
  const { room, toast } = c;
  const [saver] = useState(() => saverOf(room));
  const memos = useMemoBook({ room, subscribe, saver, onFail: (e) => toast?.(errorText(e), 'bad'), onClash: (state, title) => toast?.(t(`home.memo.away.${state}`, { title }), 'bad'),
    onRemoved: (undo) => toast?.(t('home.memo.erased'), '', 0, { label: t('misc.confirm.undo'), onClick: undo }) });
  const [ask, setAsk] = useState(null); // 지울 메모
  const pin = useStableCallback((m) => memos.pin(m));
  const api = useMemo(() => ({ pin, remove: setAsk, open: (u) => window.room.openExternal?.(u), why: (e) => errorText(e), reload: memos.reload }), [pin, memos.reload]);
  const sheet = <ConfirmSheet open={!!ask} onClose={() => setAsk(null)} title={t('home.memo.askRemove')} note={t('mobile.memo.removeNote')} confirm={t('home.memo.remove')} onConfirm={() => { const m = ask; setAsk(null); return saver.erase(m.id); }} />;
  return { memos, saver, api, sheet, none: !!memos.error && !memos.list.length };
}
const Loading = () => { const { t } = useT(); return <p className="pad-note"><Spinner small /> {t('mobile.memo.loading')}</p>; };

function CalendarScreen({ c }) {
  const { t } = useT();
  const { memos, saver, api, sheet, none } = useMemos(c);
  const book = useDayBook(memos.list);
  const onOpen = useStableCallback((m) => { haptic('tap'); book.onOpen(m); toPad(); });
  return (
    <div className="screen home-screen memo-screen" data-step-back={book.big ? '' : undefined}>
      {/* 크게 보기에서 뒤로 가면 작게 보기로 */}
      <Header title={t('home.cal.title')} onBack={book.big ? () => book.onBig(false) : c.back} />
      <div className="scroll list-scroll">
        <MonthCalendar {...book} onOpen={onOpen} ui={UI} />
        {book.big ? null : memos.list === null ? <section className="pad"><Loading /></section>
          : <DayPad key={book.padKey} {...book} saver={saver} api={api} ui={UI} note={none ? <FailRow onRetry={memos.reload} /> : null} />}
        {sheet}
      </div>
    </div>
  );
}

const NO_DAYS = new Map();
function MemosScreen({ c }) {
  const { t } = useT();
  const { memos, saver, api, sheet, none } = useMemos(c);
  const { list } = memos;
  const [page, setPage] = useState(null); // 연 메모 { id, fresh }
  const last = useRef(null); // 닫히며 빠지는 동안에도 그 메모를 보여요
  if (page) last.current = page;
  const at = last.current;
  const m = at && list?.find((x) => x.id === at.id);
  const kept = !!m && m.rev > 0 && !m.removed;
  const body = useRef(null);
  const onOpen = useStableCallback((x) => { haptic('tap'); setPage({ id: x.id, fresh: false }); });
  const had = useRef('');
  useEffect(() => { // 열어 둔 메모가 지워졌으면 목록으로. 저장하기 전의 새 글은 세지 않아요(한글을 조합하는 순간에도 글이 잠깐 비어요)
    if (m) { if (m.rev > 0) had.current = m.id; }
    else if (page && list && had.current === page.id) setPage(null);
  }, [m, page, list]);
  useEffect(() => {
    if (!page?.fresh) return undefined;
    const timer = setTimeout(() => body.current?.querySelector('textarea')?.focus({ preventScroll: true }), motionToken('--dur-push') + 40); // 화면이 다 들어온 뒤 자판을 올려요
    return () => clearTimeout(timer);
  }, [page]);
  const close = () => { // 쓰던 칸을 먼저 떠나요: 저장하고, 다 지운 메모는 지워요([되돌리기]가 나와요)
    const el = document.activeElement;
    if (body.current?.contains(el)) el.blur();
    setPage(null);
  };
  return (
    <div className="screen home-screen memo-screen memo-all">
      <Header title={t('mobile.side.memos')} onBack={c.back} right={<IconButton icon="Plus" label={t('home.memo.new')} onClick={() => setPage({ id: newMemoId(), fresh: true })} />} />
      <div className="scroll list-scroll">
        {list === null ? <Loading /> : none ? <FailRow onRetry={memos.reload} />
          : list.length ? <MemoIndex list={list} days={NO_DAYS} today={dayKey()} onOpen={onOpen} ui={UI} />
            : <Empty icon="Edit" title={t('home.memo.empty')} />}
      </div>
      <PushedScreen open={!!page} title={m?.day ? dayTitle(m.day) : t('home.cal.memo')} onBack={close} className="memo-page"
        right={kept ? <>
          {m.locked ? null : <IconButton icon="Pin" className={m.pinned ? 'on' : ''} label={t(m.pinned ? 'home.memo.unpin' : 'home.memo.pin')} onClick={() => api.pin(m)} />}
          <IconButton icon="Trash" label={t('home.memo.remove')} onClick={() => api.remove(m)} />
        </> : null}>
        <div className="memo-one" ref={body}>
          {at ? <DayPad key={at.id} bare loose={{ id: at.id }} list={list || NONE} onAt={noop} saver={saver} api={api} ui={UI} /> : null}
        </div>
      </PushedScreen>
      {sheet}
    </div>
  );
}
const NONE = [];
const noop = () => {};
