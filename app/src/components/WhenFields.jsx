import React, { useEffect, useRef, useState } from 'react';
import { Icon, Select } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { dayChoices, dayLabel, dayPlus, monthGrid, monthPlus, timeChoices, withDay } from '../lib/whenDays.js';
import '../whenFields.css';

const STEP = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** 달력 한 달. 브라우저의 날짜 칸은 앱 언어가 아니라 기기 언어로 나와서 직접 그려요. ←→↑↓ 로 하루·한 주씩 옮겨요. */
function MonthPick({ day, now, disabled, onPick }) {
  const { t } = useT();
  const least = dayChoices(now)[0].value;
  const [at, setAt] = useState(day && day >= least ? day : least); // 키보드가 가리키는 날
  const [month, setMonth] = useState(at.slice(0, 7));
  const grid = useRef(null);
  const m = monthGrid(month, now);
  const stop = m.cells.some((c) => c.value === at && !c.out) ? at : m.cells.find((c) => !c.out && !c.off)?.value; // Tab 이 멈추는 한 칸
  const focus = useRef(true);
  useEffect(() => { if (focus.current) { focus.current = false; grid.current?.querySelector('[tabindex="0"]')?.focus(); } }, [at, month]);
  const move = (e) => {
    const next = STEP[e.key] ? dayPlus(stop, STEP[e.key]) : '';
    if (!next) return;
    e.preventDefault();
    if (next < least) return;
    focus.current = true;
    setAt(next); setMonth(next.slice(0, 7));
  };
  return (
    <div className="when-cal" role="group" aria-label={t('misc.when.other')}>
      <div className="when-cal-top">
        <b aria-live="polite">{m.title}</b>
        <button type="button" className="icon-btn" disabled={disabled || !m.back} aria-label={t('misc.when.prevMonth')} onClick={() => setMonth(monthPlus(month, -1))}><Icon.Left size={16} /></button>
        <button type="button" className="icon-btn" disabled={disabled} aria-label={t('misc.when.nextMonth')} onClick={() => setMonth(monthPlus(month, 1))}><Icon.Right size={16} /></button>
      </div>
      <div className="when-cal-grid" ref={grid} onKeyDown={move}>
        {m.week.map((w, i) => <span key={i} className="when-cal-w" aria-hidden="true">{w}</span>)}
        {m.cells.map((c) => (c.out ? <span key={c.value} /> : (
          <button key={c.value} type="button" className={`when-cal-d${c.value === day ? ' on' : ''}`} disabled={disabled || c.off} tabIndex={c.value === stop ? 0 : -1}
            aria-label={dayLabel(c.value, now)} aria-pressed={c.value === day} onClick={() => onPick(c.value)}>{c.n}</button>
        )))}
      </div>
    </div>
  );
}

/** 날짜 칸 + 시각 칸(다시 알림·예약 전송의 직접 선택). 한 주 안은 목록에서, 그 뒤는 [다른 날짜]의 달력에서 골라요. value·onChange: 'YYYY-MM-DDTHH:mm' */
export default function WhenFields({ value, onChange, now, disabled = false }) {
  const { t } = useT();
  const day = String(value || '').slice(0, 10), time = String(value || '').slice(11);
  const days = dayChoices(now);
  const picked = day && !days.some((d) => d.value === day) ? [{ value: day, label: dayLabel(day, now) }] : []; // 달력에서 고른 날도 목록에 이름으로 보여요
  const [far, setFar] = useState(false);
  const choose = (v) => { setFar(false); onChange(withDay(value, v, now)); };
  return (
    <div className="when-fields">
      <Select value={day} disabled={disabled} aria-label={t('misc.when.day')} options={[...days, ...picked, { value: 'far', label: t('misc.when.other') }]} onChange={(v) => (v === 'far' ? setFar(true) : choose(v))} />
      <Select value={time} disabled={disabled} aria-label={t('misc.when.time')} options={timeChoices(day, time, now)} onChange={(v) => onChange(`${day}T${v}`)} />
      {far && <MonthPick day={day} now={now} disabled={disabled} onPick={choose} />}
    </div>
  );
}
