import React, { useState } from 'react';
import { Avatar, Icon, Menu, MenuItem } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { MAX_QUESTION_TARGETS } from '../lib/format.js';
import { useT } from '../lib/i18n.jsx';
import { roleLabel } from '../lib/stages.js';

// 질문받을 사람 고르기: 여러 명을 고를 수 있고, 사람이 많으면 이름으로 찾을 수 있습니다. 고른 사람을 다시 누르면 빠집니다.
export default function TargetMenu({ anchor, others, targets, onPick, onClose, hintFor, up = true }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const key = q.trim().toLowerCase();
  // 이미 한도만큼 골랐으면 고르지 않은 사람은 꺼지고, 까닭을 오른쪽에 보입니다.
  const full = (m) => !targets.includes(m.userId) && targets.length >= MAX_QUESTION_TARGETS;
  const list = others.filter((m) => !key || `${m.name} ${m.role || ''} ${m.title || ''} ${m.email || ''}`.toLowerCase().includes(key));
  return (
    <Menu anchor={anchor} up={up} onClose={onClose} width={300} reflow={list.length}>
      <div className="menu-label">{t('misc.target.label')}</div>
      {others.length > 7 && (
        <label className="menu-search"><Icon.Search size={14} /><input autoFocus value={q} placeholder={t('misc.target.search')} aria-label={t('misc.target.searchLabel')} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && list.length === 1 && !list[0].disabled) onPick(list[0]); }} /></label>
      )}
      {others.length === 0 && <div className="menu-empty">{sentenceLines(t('misc.target.none'))}</div>}
      {others.length > 0 && list.length === 0 && <div className="menu-empty">{t('nav.people.noMatch', { q: q.trim() })}</div>}
      <div className="menu-scroll">
        {list.map((m) => (
          <MenuItem key={m.userId} icon={<Avatar id={m.userId} name={m.name} size="sm" />} checked={targets.includes(m.userId)} disabled={m.disabled || full(m)} hint={m.disabled ? t('room.people.disabled') : full(m) ? t('misc.target.max', { n: MAX_QUESTION_TARGETS }) : hintFor?.(m)} onClick={() => onPick(m)}>
            {m.name}{(m.role || m.title) && <span className="mi-sub">{roleLabel(m.role, t) || m.title}</span>}
          </MenuItem>
        ))}
      </div>
      {targets.length > 0 && <button className="menu-done" onClick={onClose}>{t('misc.target.done', { n: targets.length })}</button>}
    </Menu>
  );
}
