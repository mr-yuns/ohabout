// 판정 기한을 고르는 단추와 메뉴(질문 입력칸과 협의 초안이 함께 씀): 없음·오늘·내일·날짜. 값은 lib/myTurn.js dueFromChoice 가 읽는 모양
// ('' | 'today' | 'tomorrow' | 'YYYY-MM-DD')이고, 기한은 그날 끝까지예요. 하루 전과 지난 직후에 판정할 사람에게 알림이 가요.
import React, { useState } from 'react';
import { Icon, Menu, MenuItem } from '../ui.jsx';
import { dateInputValue } from '../lib/myTurn.js';
import { dateText } from '../lib/format.js';
import { useT } from '../lib/i18n.jsx';

export default function DuePick({ value, onChange, disabled = false, align = 'right' }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const [minDay, setMinDay] = useState(() => dateInputValue(new Date())); // 날짜 칸이 받는 가장 이른 날(오늘). 자정을 넘겨도 맞게 열 때마다 다시 봐요
  const refreshMin = () => setMinDay(dateInputValue(new Date()));
  const text = value === 'today' ? t('composer.dueBy', { day: t('common.today') }) : value === 'tomorrow' ? t('composer.dueBy', { day: t('common.tomorrow') }) : value ? t('composer.dueBy', { day: dateText(value) }) : t('composer.dueNoneFull');
  return (
    <>
      <button type="button" className="picker" aria-label={`${t('composer.decisionDue')}: ${text}`} aria-haspopup="menu" aria-expanded={!!anchor} disabled={disabled} onClick={(e) => { refreshMin(); setAnchor(anchor ? null : e.currentTarget); }}>
        {text}<Icon.Down size={12} />
      </button>
      {anchor && !disabled && (
        <Menu anchor={anchor} align={align} width={220} label={t('composer.decisionDue')} focusChecked onClose={() => setAnchor(null)}>
          {[['', t('composer.dueNoneFull')], ['today', t('common.today')], ['tomorrow', t('common.tomorrow')]].map(([k, label]) => (
            <MenuItem key={k} radio checked={value === k} onClick={() => { onChange(k); setAnchor(null); }}>{label}</MenuItem>
          ))}
          <label className="due-date-row"><span>{t('composer.dueDate')}</span>
            <input type="date" className="due-date" aria-label={t('composer.dueDate')} min={minDay} onFocus={refreshMin} value={/^\d{4}-/.test(value) ? value : ''} onChange={(e) => onChange(e.target.value)} />
          </label>
        </Menu>
      )}
    </>
  );
}
