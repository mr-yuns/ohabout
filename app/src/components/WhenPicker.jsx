import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Icon, Menu, MenuItem, Seg, Select } from '../ui.jsx';
import { clockOf, nextOf, readClock } from '../lib/when.js';
import { useT } from '../lib/i18n.jsx';
import './whenPicker.css';
import { whenText } from '../lib/format.js';

// "언제" 고르기 한 부품: 작업의 되풀이(RoutineDialog)와 봇의 자동 실행(ServiceBotTriggers)이 같이 써요.
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** 시각 칸: 바로 써넣거나(15:30, 저녁 7시) 눌러서 30분 단위로 골라요. 읽지 못하는 말이면 적은 글을 그대로 두고 값을 비워(onChange('')) 고르게 해요(Enter 면 목록이 열림).
 * bad: 틀렸다고 보일지 · ctl: 밖에서 초점을 두고(focus) 목록을 열기(open, 초점은 칸에 둔 채) */
export function TimeField({ value, onChange, label, bad = !value, ctl = null }) {
  const [text, setText] = useState(null); // 적는 중인 글
  const [menu, setMenu] = useState(null);
  const [stay, setStay] = useState(false); // 칸에 초점을 둔 채 연 목록
  const box = useRef(null);
  const input = useRef(null);
  const open = (inField = false) => { setStay(inField); setMenu(box.current); };
  useImperativeHandle(ctl, () => ({
    focus: () => input.current?.focus(),
    open: () => { if (input.current && document.activeElement === input.current) open(true); },
  }), []);
  const inList = (el) => !!el?.closest?.('.time-menu');
  const commit = (byKey = false) => {
    if (text === null) return;
    const v = readClock(text);
    if (!v && text.trim()) { onChange(''); if (byKey) open(); return; }
    if (v) onChange(v);
    setText(null);
    if (byKey) setMenu(null);
  };
  return (
    <span className="time-field" ref={box}>
      <input ref={input} className="input" value={text ?? (value ? clockOf(value) : '')} aria-label={label} aria-invalid={bad || undefined} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={(e) => { commit(); if (menu && e.relatedTarget && !inList(e.relatedTarget) && !box.current?.contains(e.relatedTarget)) setMenu(null); }}
        onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) flushSync(() => commit()); /* 창의 ⌘↵ 가 써넣은 시각으로 저장하게 */ else if (e.key === 'Enter') { e.preventDefault(); commit(true); } else if (e.key === 'ArrowDown' && !menu) { e.preventDefault(); open(); } }} />
      <button type="button" tabIndex={-1} aria-label={label} aria-haspopup="menu" aria-expanded={!!menu} onClick={() => (menu ? setMenu(null) : open())}><Icon.Down size={13} /></button>
      {menu && (
        <Menu anchor={menu} className="time-menu" width={150} label={label} focusChecked stay={stay} onClose={() => { if (inList(document.activeElement)) input.current?.focus(); setMenu(null); }}>
          {HALF_HOURS.map((hm) => <MenuItem key={hm} radio checked={hm === value} data-start={!value && hm === '09:00' ? '' : undefined} onClick={() => { input.current?.focus(); setMenu(null); setText(null); onChange(hm); }}>{clockOf(hm)}</MenuItem>)}
        </Menu>
      )}
    </span>
  );
}

/**
 * value: { every: 'day'|'weekdays'|'week'|'days'|'hour', time, day, days, minute } · timeCtl: 시각 칸(TimeField 의 ctl)
 * empty: 시각이 비었을 때 할 말. 'unread' 읽지 못함 · 'pick' 골라 달라고 · '' 아직 아무 말도 안 함(잘못 써넣었으면 그때 알려요)
 */
export default function WhenPicker({ value, onChange, hourly = false, empty = 'unread', timeCtl = null, now = Date.now(), next = undefined, children = null }) {
  const { t } = useT();
  const set = (patch) => onChange({ ...value, ...patch });
  const [typo, setTypo] = useState(false); // 써넣은 시각을 읽지 못함
  const lack = value.every !== 'hour' && !value.time ? (typo ? 'unread' : empty) : '';
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 60e3); return () => clearInterval(id); }, []); // 다음 실행 글이 낡지 않게
  const pick = (every) => set({ every, ...(every === 'days' && !value.days?.length ? { days: [1, 3, 5] } : {}) });
  const toggleDay = (d) => { const days = (value.days || []).includes(d) ? value.days.filter((x) => x !== d) : [...(value.days || []), d]; if (days.length) set({ days }); };
  const at = next === undefined ? nextOf(value, now) : next; // next: 부르는 쪽이 그 예약의 시간대로 계산한 때
  return (
    <div className="when">
      <div className="when-line">
        <Seg value={value.every} onChange={pick} aria-label={t('time.when.repeat')} options={['day', 'weekdays', 'week', 'days', ...(hourly ? ['hour'] : [])].map((id) => ({ value: id, label: t(`time.when.every.${id}`) }))} />
      </div>
      <div className="when-line">
        {value.every === 'week' && <Select value={Number(value.day) || 0} onChange={(day) => set({ day })} aria-label={t('time.when.weekday')} options={WEEK.map((d) => ({ value: d, label: t(`time.weekday.${d}`) }))} />}
        {value.every === 'days' && (
          <span className="when-days" role="group" aria-label={t('time.when.weekday')}>
            {WEEK.map((d) => <button key={d} type="button" aria-pressed={(value.days || []).includes(d)} aria-label={t(`time.weekday.${d}`)} onClick={() => toggleDay(d)}>{t(`bots.weekday.short.${d}`)}</button>)}
          </span>
        )}
        {value.every === 'hour'
          ? <label className="when-min">{t('time.when.minuteAt')}<input className="input" type="number" min={0} max={59} value={value.minute ?? 0} aria-label={t('time.when.minute')} onChange={(e) => { const n = Math.round(Number(e.target.value) || 0); if (n >= 0 && n < 60) set({ minute: n }); }} />{t('time.when.minuteOf')}</label>
          : <TimeField value={value.time} onChange={(time) => { setTypo(!time); set({ time }); }} label={t('time.when.time')} bad={!!lack} ctl={timeCtl} />}
      </div>
      {at ? <p className="when-next">{t('time.when.next', { when: whenText(at, now) })}</p>
        : lack ? <p className="when-next bad" role="alert">{t(`time.when.${lack}`)}</p>
          : value.every !== 'hour' && !value.time ? <p className="when-next" /> : null}
      {children}
    </div>
  );
}
