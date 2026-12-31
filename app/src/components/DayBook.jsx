// 달력과 메모장(Mac 홈·폰 내 메모): 달력에서 날을 고르면 그날의 메모장이 열리고, 적으면 저절로 저장돼요. 메모가 있는 날에는 점이 있어요.
// 메모는 하나하나 그대로 두고(core/memos.mjs), 메모장은 그날의 메모를 위에서 아래로 이어 보여요. 목록은 고정한 것 먼저, 새것부터이고 날짜를 정하지 않은 메모는 목록에만 있어요.
// 저장·초안·다른 기기와 겹침은 lib/memoSaver.js, 날짜 셈은 lib/memoDays.js 가 맡아요.
// api: { pin(메모), remove(메모: 묻고 지움), open(주소), why(오류) → 까닭, reload() } · ui: { Icon, IconButton }(앱마다의 부품)
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../lib/i18n.jsx';
import { linkParts } from '../lib/externalLink.js';
import { addMonths, calPage, calPick, dayByKey, dayKey, dayShort, dayTitle, memoLines, memoList, memosByDay, monthName, monthWeeks, sameMonth, weekNames } from '../lib/memoDays.js';
import { memoTidy, newMemoId } from '../../core/memos.mjs';
import { RetryButton, useEscape } from '../ui.jsx';
import MemoConflict, { DeletedMemoDraft } from './MemoConflict.jsx';
import './DayBook.css';

const NONE = [];
const dayButton = (key) => document.querySelector(`.cal-day[data-day="${key}"]`);
const focusDay = (key) => requestAnimationFrame(() => dayButton(key)?.focus());

/** 한 달 달력. month: 보이는 달(그 달의 아무 날) · day: 고른 날(날짜 없는 메모를 보는 동안은 loose) · days: 날 → 그날의 메모들
 *  big: 크게 보기. 날짜 칸에 그날의 메모 제목이 들어가는 만큼 보이고, 날짜나 메모를 누르면 그 메모장으로 가요 */
export const MonthCalendar = memo(function MonthCalendar({ month, day, today, loose, days, big, onBig, onMonth, onDay, onOpen, ui }) {
  const { t } = useT();
  const { Icon, IconButton } = ui;
  const grid = useRef(null);
  const [dir, setDir] = useState(0);
  const [fit, setFit] = useState(0); // 크게 보기의 칸 하나에 들어가는 메모 수
  const [pages, setPages] = useState(null); // 연도와 월 고르기를 연 동안: { of: 'month' | 'year', year }
  const title = useRef(null);
  const pop = useRef(null);
  useLayoutEffect(() => {
    const el = grid.current;
    if (!big || !el) return undefined;
    const measure = () => {
      const css = getComputedStyle(el);
      const px = (name, or) => parseFloat(css.getPropertyValue(name)) || or;
      setFit(Math.max(0, Math.floor((el.clientHeight / 6 - px('--day-h', 36)) / px('--memo-h', 22))));
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [big, month]);
  const small = () => { onBig(false); if (grid.current?.contains(document.activeElement)) focusDay(day); };
  useEscape(small, big);
  const shut = () => { setPages(null); title.current?.focus(); };
  useEscape(shut, !!pages);
  useEffect(() => setPages(null), [big]); // 폰에서 뒤로 가 크기만 바뀌어도 고르기는 닫아요
  useEffect(() => { // 크게 보기에서 띄운 고르기는 바깥을 누르면 닫혀요
    if (!pages || !big) return undefined;
    const outside = (e) => { if (!pop.current?.contains(e.target) && !title.current?.contains(e.target)) setPages(null); };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [!pages, big]);
  const pick = (key, focus = false) => {
    if (!sameMonth(key, month)) { setDir(key > month ? 1 : -1); onMonth(key); }
    onDay(key, focus);
    if (focus) focusDay(key);
  };
  const onKey = (e) => {
    const to = e.metaKey || e.ctrlKey || e.altKey ? '' : dayByKey(e.key, e.target.dataset?.day || day);
    if (!to) return;
    e.preventDefault();
    pick(to, true);
  };
  const go = (year, m) => { const key = `${year}-${String(m).padStart(2, '0')}-01`; setDir(key > month ? 1 : -1); onMonth(key); shut(); };
  const move = (n) => {
    setDir(n); onMonth(addMonths(`${month.slice(0, 7)}-01`, n));
  };
  const away = !sameMonth(today, month) || day !== today || loose; // [오늘]로 돌아갈 데가 있음
  const entry = sameMonth(month, day) ? day : `${month.slice(0, 7)}-01`; // Tab 으로 들어오는 날
  return (
    <section className={`cal${big ? ' big' : ''}`} aria-label={t('home.cal.title')}>
      <header className={`cal-h${away ? ' away' : ''}`}>
        <h2 aria-live="polite"><button type="button" className="cal-title" ref={title} aria-expanded={!!pages} title={t('home.cal.pick')} onClick={() => setPages(!pages ? { of: 'month', year: Number(month.slice(0, 4)) } : pages.of === 'month' && !big ? { ...pages, of: 'year' } : null)}>
          {pages && !big ? <CalYear pages={pages} /> : <><b data-short={monthName(month, 'short')}>{monthName(month)}</b> <span>{month.slice(0, 4)}</span></>}
          <Icon.Down size={14} />
        </button></h2>
        {away && <button type="button" className="cal-today" onClick={() => { setPages(null); pick(today, big); }}>{t('home.cal.today')}</button>}
        {pages && !big ? <CalTurn pages={pages} onPages={setPages} ui={ui} /> : <>
          <IconButton label={t('home.cal.prev')} onClick={() => move(-1)}><Icon.Left size={16} /></IconButton>
          <IconButton label={t('home.cal.next')} onClick={() => move(1)}><Icon.Right size={16} /></IconButton>
        </>}
        <IconButton label={t(big ? 'home.cal.small' : 'home.cal.big')} onClick={() => { setPages(null); onBig(!big); }}>{big ? <Icon.Shrink size={16} /> : <Icon.Expand size={16} />}</IconButton>
      </header>
      {pages && big && <div className="cal-pop" ref={pop}>
        <header className="cal-h">
          <h2><button type="button" className="cal-title" onClick={() => setPages({ ...pages, of: pages.of === 'month' ? 'year' : 'month' })}><CalYear pages={pages} /><Icon.Down size={14} /></button></h2>
          <CalTurn pages={pages} onPages={setPages} ui={ui} />
        </header>
        <CalPicker pages={pages} month={month} today={today} days={days} onPages={setPages} onMonth={go} />
      </div>}
      {pages && !big ? <CalPicker pages={pages} month={month} today={today} days={days} onPages={setPages} onMonth={go} />
      : <><div className="cal-week" aria-hidden="true">{weekNames().map((n, i) => <span key={i} className={i === 0 ? 'sun' : ''}>{n}</span>)}</div>
      <div className="cal-grid" role="grid" aria-label={`${monthName(month)} ${month.slice(0, 4)}`} ref={grid} key={month.slice(0, 7)} data-dir={dir} onKeyDown={onKey}>
        {monthWeeks(month).map((week) => <div role="row" className="cal-row" key={week[0].key}>
          {week.map((c, i) => {
            const rows = days.get(c.key) || NONE;
            const on = !loose && c.key === day;
            const name = dayTitle(c.key);
            return <div role="gridcell" key={c.key} aria-selected={on}>
              <button type="button" data-day={c.key} tabIndex={c.key === entry ? 0 : -1} aria-label={rows.length ? t('home.cal.dayMemos', { day: name, n: rows.length }) : name} aria-current={c.key === today ? 'date' : undefined}
                className={`cal-day${c.out ? ' out' : ''}${i === 0 ? ' sun' : ''}${c.key === today ? ' today' : ''}${on ? ' on' : ''}${rows.length ? ' has' : ''}`} onClick={() => pick(c.key)}><span>{c.d}</span></button>
              {big && rows.length > 0 && <CellMemos rows={rows} fit={fit} onOpen={(m) => { onOpen(m); focusDay(c.key); }} />}
            </div>;
          })}
        </div>)}
      </div></>}
    </section>
  );
});

/** 고르기 머리의 해(열두 해를 고르는 동안은 처음과 끝) */
const CalYear = ({ pages }) => <b className="cal-year">{pages.of === 'month' ? pages.year : `${calPick(pages)[0]} – ${calPick(pages).at(-1)}`}</b>;
/** 고르기를 한 쪽 넘기는 두 단추 */
function CalTurn({ pages, onPages, ui: { Icon, IconButton } }) {
  const { t } = useT();
  const months = pages.of === 'month';
  return <>
    <IconButton label={t(months ? 'home.cal.prevYear' : 'home.cal.prevYears')} onClick={() => onPages(calPage(pages, -1))}><Icon.Left size={16} /></IconButton>
    <IconButton label={t(months ? 'home.cal.nextYear' : 'home.cal.nextYears')} onClick={() => onPages(calPage(pages, 1))}><Icon.Right size={16} /></IconButton>
  </>;
}

/** 연도와 월 고르기: 날짜 자리(크게 보기에서는 달 이름 아래에 띄운 칸)에 열두 달(연도를 누르면 열두 해)을 보이고, 고르면 그 달로 가요. 메모가 있는 달과 해에는 날짜처럼 점이 있어요 */
function CalPicker({ pages, month, today, days, onPages, onMonth }) {
  const { t } = useT();
  const box = useRef(null);
  const months = pages.of === 'month';
  const list = calPick(pages);
  const keyOf = (v) => (months ? `${pages.year}-${String(v).padStart(2, '0')}` : String(v));
  const size = months ? 7 : 4;
  const count = useMemo(() => { const n = new Map(); for (const [k, rows] of days) n.set(k.slice(0, size), (n.get(k.slice(0, size)) || 0) + rows.length); return n; }, [days, size]);
  const here = list.find((v) => keyOf(v) === month.slice(0, size)) ?? list[0];
  // 열면 지금 달에 초점(글쇠로 바로 고르게). 해를 넘기는 단추를 누르는 동안에는 초점을 옮기지 않아요.
  useEffect(() => { box.current?.querySelector('[tabindex="0"]')?.focus({ preventScroll: true }); }, [months]);
  const choose = (v) => (months ? onMonth(pages.year, v) : onPages({ of: 'month', year: v }));
  const onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); onPages(calPage(pages, e.key === 'PageUp' ? -1 : 1)); return; }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key];
    const all = [...box.current.querySelectorAll('button')], to = all[all.indexOf(document.activeElement) + step];
    if (!step) return;
    e.preventDefault();
    to?.focus();
  };
  return <div className="cal-pick" ref={box} role="group" aria-label={t('home.cal.pick')} onKeyDown={onKey}>
    {list.map((v, i) => { // 자리 번호로 이어 그려요: 글쇠로 열두 해를 넘겨도 초점이 그 자리에 남게
      const key = keyOf(v), n = count.get(key) || 0, name = months ? monthName(`${key}-01`) : t('time.year', { y: v });
      return <button type="button" key={i} tabIndex={v === here ? 0 : -1} aria-current={key === today.slice(0, size) ? 'date' : undefined} aria-pressed={key === month.slice(0, size)} aria-label={n ? t('home.cal.dayMemos', { day: months ? `${pages.year} ${name}` : name, n }) : months ? `${pages.year} ${name}` : name}
        className={`cal-cell${key === today.slice(0, size) ? ' today' : ''}${key === month.slice(0, size) ? ' on' : ''}${n ? ' has' : ''}`} onClick={() => choose(v)}><span>{months ? monthName(`${key}-01`, 'short') : v}</span></button>;
    })}
  </div>;
}

/** 크게 보기의 날짜 칸에 든 메모 제목들. 다 들어가지 않으면 마지막 줄은 남은 수 */
function CellMemos({ rows, fit, onOpen }) {
  const shown = rows.length > fit ? rows.slice(0, Math.max(0, fit - 1)) : rows;
  const rest = rows.length - shown.length;
  return <div className="cal-memos">
    {shown.map((m) => <button type="button" tabIndex={-1} key={m.id} className="cal-memo" onClick={() => onOpen(m)}>{memoLines(m.text)[0]}</button>)}
    {rest > 0 && fit > 0 && <span className="cal-more">+{rest}</span>}
  </div>;
}

/** 누른 자리의 글자 번호(보기에서 쓰기로 바뀔 때 커서를 그 자리에) */
function offsetAt(el, x, y) {
  const r = document.caretRangeFromPoint?.(x, y);
  if (!r || !el.contains(r.startContainer)) return null;
  const upTo = document.createRange();
  upTo.setStart(el, 0);
  upTo.setEnd(r.startContainer, r.startOffset);
  return upTo.toString().length;
}

/** 메모장의 글 하나. 적으면 잠깐 뒤 저장하고, 모두 지우고 나가면 메모도 지워요 */
function Leaf({ m, focus = false, lit = false, acts = true, saver, api, ui, onAt }) {
  const { t } = useT();
  const { Icon, IconButton } = ui;
  const held = saver.get(m.id);
  const [text, setText] = useState(held ? held.text : m.text);
  const [live, setLive] = useState(focus || !text.trim());
  const box = useRef(null);
  const at = useRef(null);
  const shown = useRef(text);
  shown.current = text;
  // 다른 기기에서 고친 글이나 고른 글: 여기서 적던 것이 없을 때만 바꿔요
  useEffect(() => { if (!saver.get(m.id) && memoTidy(m.text) !== memoTidy(shown.current)) setText(m.text); }, [m.text, m.rev, !held, saver]);
  useEffect(() => () => { void saver.flush(m.id); }, [saver, m.id]);
  const fitBox = () => {
    const el = box.current;
    if (el?.tagName !== 'TEXTAREA') return;
    el.parentElement.style.minHeight = `${el.parentElement.offsetHeight}px`; // 재는 동안 글이 짧아져 보던 자리가 튀지 않게
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
    el.parentElement.style.minHeight = '';
  };
  useLayoutEffect(fitBox, [text, live]);
  useEffect(() => { // 칸의 너비가 바뀌면 줄 수가 달라져요
    const el = box.current;
    if (!live || !el || typeof ResizeObserver === 'undefined') return undefined;
    let width = el.offsetWidth;
    const seen = new ResizeObserver(() => { if (el.offsetWidth !== width) { width = el.offsetWidth; fitBox(); } });
    seen.observe(el);
    return () => seen.disconnect();
  }, [live]);
  useEffect(() => {
    if (!live || !box.current || (at.current === null && !focus)) return;
    const n = at.current ?? box.current.value.length;
    box.current.focus({ preventScroll: true });
    box.current.setSelectionRange(n, n);
    at.current = null;
  }, [live, focus]);
  const onBlur = (e) => {
    if (document.activeElement === e.target) { void (text.trim() && saver.flush(m.id)); return; } // 다른 앱으로 갔을 뿐이면 저장만: 돌아와 이어 써요
    void saver.leave(m.id);
    if (text.trim()) setLive(false);
  };
  const label = m.rev ? t('home.memo.edit') : t('home.memo.new');
  if (m.locked) return <div className="leaf locked" data-memo={m.id}>{t('home.memo.lockedOne')}
    {acts && <span className="leaf-acts"><IconButton label={t('home.memo.remove')} onClick={() => api.remove(m)}><Icon.Trash size={14} /></IconButton></span>}</div>;
  const latest = saver.row(m.id);
  return (
    <div className={`leaf${lit ? ' lit' : ''}`} data-memo={m.id} onFocus={() => onAt(m.id)}>
      {live ? <textarea ref={box} rows={1} value={text} placeholder={t('home.memo.placeholder')} aria-label={label} spellCheck={false}
        onChange={(e) => { setText(e.target.value); saver.type(m, e.target.value); }} onBlur={onBlur} />
        : <div ref={box} className="leaf-text" tabIndex={0} role="textbox" aria-multiline="true" aria-label={label}
          onFocus={(e) => { if (e.target === e.currentTarget && at.current === null) { at.current = text.length; setLive(true); } }}
          onMouseDown={(e) => { if (e.target.closest('a') || e.button) return; e.preventDefault(); at.current = offsetAt(e.currentTarget, e.clientX, e.clientY) ?? text.length; setLive(true); }}>
          {linkParts(text).map((p, i) => (p.href ? <a key={i} href={p.href} tabIndex={-1} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.preventDefault(); api.open(p.href); }}>{p.text}</a> : <React.Fragment key={i}>{p.text}</React.Fragment>))}{'\n'}
        </div>}
      {held?.state === 'stale' && <MemoConflict base={held.base} latest={latest} busy={held.busy} onReload={api.reload} onMine={(now) => saver.mine(m.id, now)} onOther={() => saver.drop(m.id)} />}
      {held?.state === 'gone' && <DeletedMemoDraft text={text} onClose={() => saver.drop(m.id)} />}
      {held?.state === 'failed' && held.error?.code !== 'offline' && <div className="memo-conflict" role="alert">
        <p>{api.why(held.error)}</p>
        {held.error?.code !== 'too_long' && <div className="memo-conflict-acts"><RetryButton onClick={() => saver.again(m.id)} /></div>}
      </div>}
      {acts && m.rev > 0 && !m.removed && <span className="leaf-acts">
        <IconButton label={m.pinned ? t('home.memo.unpin') : t('home.memo.pin')} active={m.pinned} onClick={() => api.pin(m)}><Icon.Pin size={14} /></IconButton>
        <IconButton label={t('home.memo.remove')} onClick={() => api.remove(m)}><Icon.Trash size={14} /></IconButton>
      </span>}
    </div>
  );
}

/** 고른 날의 메모장. loose: 날짜 없는 메모 하나({ id })를 열었을 때 */
// note: 목록을 받지 못했을 때의 한 줄. 그래도 새 글은 적을 수 있어요 · bare: 메모 하나가 화면을 차지할 때(폰의 메모). 제목과 고정·삭제는 화면 머리가 맡아요
export function DayPad({ day, loose, list, days, lit, onAt, saver, api, ui, note = null, bare = false }) {
  const { t } = useT();
  const { Icon, IconButton } = ui;
  const rows = loose ? list.filter((m) => m.id === loose.id) : days.get(day) || NONE;
  // 새 글의 번호는 적기 전에 정해 두어요: 적는 동안 저장돼도 같은 칸이라 커서가 그대로 있어요
  const [fresh, setFresh] = useState(() => ({ id: loose?.id || newMemoId(), focus: !!loose?.fresh, more: false }));
  const saved = !loose && rows.some((m) => m.id === fresh.id && m.rev > 0);
  useEffect(() => { if (saved) setFresh({ id: newMemoId(), focus: false, more: false }); }, [saved]);
  const blank = !rows.some((m) => m.id === fresh.id) && (fresh.more || !rows.length);
  const title = loose ? t('home.cal.memo') : dayTitle(day);
  const body = useRef(null);
  const add = () => {
    if (blank) { body.current.querySelector(`[data-memo="${fresh.id}"] textarea`)?.focus(); return; }
    setFresh({ id: newMemoId(), focus: true, more: true });
  };
  return (
    <section className="pad" aria-label={title}>
      {!bare && <header className="pad-h">
        <h1>{title}</h1>
        {!loose && rows.length > 0 && <IconButton label={t('home.memo.new')} onClick={add}><Icon.Plus size={18} /></IconButton>}
      </header>}
      <div className="pad-body" ref={body} onMouseDown={(e) => { // 빈 자리를 누르면 마지막 글 끝에서 이어 써요
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        const last = [...e.currentTarget.querySelectorAll('textarea, .leaf-text')].at(-1);
        last?.focus();
        if (last?.tagName === 'TEXTAREA') last.setSelectionRange(last.value.length, last.value.length);
      }}>
        {note}
        {/* 저장 전의 새 글도 같은 목록에 두어요: 저장돼도 같은 칸이에요 */}
        {(blank ? [...rows, { id: fresh.id, day: loose ? '' : day, text: '', rev: 0 }] : rows).map((m) => <Leaf key={m.id} m={m} lit={lit === m.id && rows.length > 1} focus={m.id === fresh.id && fresh.focus} acts={!bare} saver={saver} api={api} ui={ui} onAt={onAt} />)}
      </div>
    </section>
  );
}

const MemoRow = memo(function MemoRow({ m, on, today, onOpen, ui }) {
  const { t } = useT();
  const { Icon } = ui;
  const [head, rest] = m.locked ? [t('home.memo.lockedOne'), ''] : memoLines(m.text);
  return (
    <button type="button" className={`memos-row${on ? ' on' : ''}`} aria-current={on || undefined} onClick={() => onOpen(m)}>
      <b>{head}</b>
      {m.pinned && <Icon.Pin size={12} role="img" aria-label={t('home.memo.pinned')} />}
      {(m.day || rest) && <span className="memos-sub">{m.day && <time dateTime={m.day}>{dayShort(m.day, today)}</time>}{rest}</span>}
    </button>
  );
});

/** 메모 목록: 고정한 것 먼저, 새것부터. 누르면 그날의 메모장으로. 이 기기에서 열 수 없는 메모는 끝에 한 줄로 모으고, 누르면 펼쳐요. head: 당겨서 새로고침 표시(Mac). onNew 를 주지 않으면 머리 없이 줄만 그려요(폰: 제목과 [+]는 화면 머리에) */
export const MemoIndex = memo(function MemoIndex({ list, days, day, today, loose, at, onOpen, onNew, ui, head = null }) {
  const { t } = useT();
  const { Icon, IconButton } = ui;
  const [rows, locked] = useMemo(() => { const all = memoList(list); return [all.filter((m) => !m.locked), all.filter((m) => m.locked)]; }, [list]);
  const [open, setOpen] = useState(false);
  const here = days.get(day) || NONE;
  const on = loose ? loose.id : (here.find((m) => m.id === at) || here.at(-1))?.id;
  const row = (m) => <MemoRow key={m.id} m={m} on={m.id === on} today={today} onOpen={onOpen} ui={ui} />;
  return (
    <section className="memos" aria-label={t('home.memo.title')}>
      {onNew && <header className="memos-h"><h2>{t('home.memo.title')}</h2><IconButton label={t('home.memo.new')} onClick={onNew}><Icon.Plus size={16} /></IconButton></header>}
      <div className="memos-list">
        {head}
        {rows.map(row)}
        {locked.length > 0 && <button type="button" className="memos-row memos-locked" aria-expanded={open} onClick={() => setOpen(!open)}><b>{t('home.memo.locked', { n: locked.length })}</b><Icon.Chevron size={12} open={open} /></button>}
        {open && locked.map(row)}
        {!rows.length && !locked.length && <p className="memos-none">{t('home.memo.empty')}</p>}
      </div>
    </section>
  );
});

const writing = () => !!document.activeElement?.closest?.('.pad') && document.activeElement.tagName === 'TEXTAREA';
/** 셋을 함께 쓰는 상태: 보이는 달 · 고른 날 · 찾아간 메모 */
export function useDayBook(list) {
  const [today, setToday] = useState(() => dayKey());
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today);
  const [lit, setLit] = useState('');
  const [at, setAt] = useState(''); // 보고 있는 메모(하루에 여럿일 때 목록에서 그 줄만 표시)
  const [loose, setLoose] = useState(null); // 날짜 없는 메모를 연 것 { id }
  const [big, setBig] = useState(false);
  const last = useRef(today);
  const picked = useRef(day);
  picked.current = day;
  useEffect(() => { // 자정이 지나면 오늘 표시를 옮기고, 오늘을 보고 있었으면 새 오늘로 따라가요. 쓰는 중이면 그 메모장은 그대로
    const tick = () => {
      const now = dayKey();
      const was = last.current;
      if (now === was) return;
      last.current = now;
      setToday(now);
      if (writing()) return;
      setDay((d) => (d === was ? now : d));
      if (picked.current === was) setMonth((m) => (sameMonth(m, was) ? now : m)); // 앞 날을 보고 있었으면 달력도 그대로
    };
    const timer = setInterval(tick, 30e3);
    window.addEventListener('focus', tick);
    return () => { clearInterval(timer); window.removeEventListener('focus', tick); };
  }, []);
  const rows = list || NONE;
  const days = useMemo(() => memosByDay(rows), [rows]);
  const held = useRef('');
  useEffect(() => { // 열어 둔 날짜 없는 메모가 지워지면 고른 날로 돌아가요
    const now = loose && rows.find((m) => m.id === loose.id);
    if (now) { if (now.rev > 0) held.current = now.id; } else if (loose && held.current === loose.id) { held.current = ''; setLoose(null); }
  }, [rows, loose]);
  const onNew = useCallback(() => { setLoose({ id: newMemoId(), fresh: true }); setLit(''); setAt(''); }, []);
  const onDay = useCallback((k, stay = false) => { setDay(k); setLit(''); setLoose(null); if (!stay) setBig(false); }, []); // stay: 크게 보기에서 글쇠로 날을 옮기는 중
  const onOpen = useCallback((m) => { setBig(false); setLit(m.id); setAt(m.id); if (!m.day) { setLoose({ id: m.id }); return; } setLoose(null); setDay(m.day); setMonth(m.day); }, []);
  return { today, day, month, loose, big, onBig: setBig, list: rows, days, lit, at, onAt: setAt, onMonth: setMonth, padKey: loose ? loose.id : day, onNew, onDay, onOpen };
}
