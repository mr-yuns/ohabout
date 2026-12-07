import React, { useState } from 'react';
import { Avatar, Icon, Menu, MenuItem } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { MAX_QUESTION_TARGETS } from '../lib/format.js';

// 질문받을 사람 고르기: 여러 명을 고를 수 있고, 사람이 많으면 이름으로 찾을 수 있습니다. 고른 사람을 다시 누르면 빠집니다.
export default function TargetMenu({ anchor, others, targets, onPick, onClose, hintFor, up = true }) {
  const [q, setQ] = useState('');
  const key = q.trim().toLowerCase();
  // 이미 한도만큼 골랐으면 고르지 않은 사람은 꺼지고, 까닭을 오른쪽에 보입니다.
  const full = (m) => !targets.includes(m.userId) && targets.length >= MAX_QUESTION_TARGETS;
  const list = others.filter((m) => !key || `${m.name} ${m.role || ''} ${m.title || ''} ${m.email || ''}`.toLowerCase().includes(key));
  return (
    <Menu anchor={anchor} up={up} onClose={onClose} width={300} reflow={list.length}>
      <div className="menu-label">담당자를 선택해 주세요. 여러 명을 선택할 수 있어요.</div>
      {others.length > 7 && (
        <div className="menu-search"><Icon.Search size={14} /><input autoFocus value={q} placeholder="이름·역할로 검색" aria-label="담당자 검색" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && list.length === 1 && !list[0].disabled) onPick(list[0]); }} /></div>
      )}
      {others.length === 0 && <div className="menu-empty">{sentenceLines('아직 다른 구성원이 없어요. 채널 메뉴에서 사람을 초대해 보세요.')}</div>}
      {others.length > 0 && list.length === 0 && <div className="menu-empty">검색 결과가 없어요.</div>}
      <div className="menu-scroll">
        {list.map((m) => (
          <MenuItem key={m.userId} icon={<Avatar id={m.userId} name={m.name} size="sm" />} checked={targets.includes(m.userId)} disabled={m.disabled || full(m)} hint={m.disabled ? '사용 중지' : full(m) ? `최대 ${MAX_QUESTION_TARGETS}명` : hintFor?.(m)} onClick={() => onPick(m)}>
            {m.name}{(m.role || m.title) && <span className="mi-sub">{m.role || m.title}</span>}
          </MenuItem>
        ))}
      </div>
      {targets.length > 0 && <button className="menu-done" onClick={onClose}>{targets.length}명 선택 · 닫기</button>}
    </Menu>
  );
}
