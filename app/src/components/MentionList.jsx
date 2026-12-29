import React, { useLayoutEffect, useRef, useState } from 'react';
import { Avatar, useLeave } from '../ui.jsx';
import { PlatformIcon } from './AgentIcon.jsx';
import { aiLabelOf } from '../lib/format.js';
import { aiMentionLabel, aiMentionStatusLabel } from '../../electron/aiMentionText.mjs';
import { mentionLabelOf } from '../../core/botName.mjs';
import { refereeMentionNote } from '../lib/wordGames.js';
import './editBox.css';
import { useT } from '../lib/i18n.jsx';
import { roleLabel } from '../lib/stages.js';
import { t as tNow } from '../../core/i18n/index.mjs';

// 이름 옆의 작은 글(Composer 의 목록과 같은 모양):
//   사람: 역할·직함(동명이인이면 메일) · @ALL: 설명
//   사람의 봇: "○○님의 봇"(별칭으로 보일 때) · 플랫폼 · 호출 가능 여부 · 게임 심판 가능(채널에서)
const botRoleParts = (m, dupNames, { dm = false } = {}) => [mentionLabelOf(m, { bot: true }, tNow).tail, aiLabelOf(m.ai) || m.ai, aiMentionStatusLabel(m), refereeMentionNote(m, { dm }), dupNames.has(m.name) && (m.email || roleLabel(m.role, tNow) || m.title)];

export function mentionRole(m, dupNames, { dm = false } = {}) {
  if (m.all) return m.role;
  if (m.aiMention) return botRoleParts(m, dupNames, { dm }).filter(Boolean).join(' · ');
  return [roleLabel(m.role, tNow) || m.title, dupNames.has(m.name) ? m.email : ''].filter(Boolean).join(' · '); // 기본 역할은 보는 사람의 언어로
}

/** 이름 옆 작은 글을 그림: mentionRole 과 같은 글이고, 봇이면 플랫폼 이름 앞에 플랫폼 아이콘(플랫폼은 어디서나 아이콘과 함께, 2026-12-15 소유자 결정) */
export function MentionRole({ m, dupNames, dm = false }) {
  if (!m.aiMention || !m.ai || m.ai === 'none') return mentionRole(m, dupNames, { dm });
  const parts = botRoleParts(m, dupNames, { dm });
  return parts.map((text, i) => (text ? { text, plat: i === 1 } : null)).filter(Boolean).map(({ text, plat }, i) => (
    <React.Fragment key={i}>{i > 0 && ' · '}{plat ? <span className="plat-inline"><PlatformIcon id={m.ai} label={text} size={12} />{text}</span> : text}</React.Fragment>
  ));
}

// 감싼 칸에서 가장 가까운 세로 스크롤 영역(대화 목록). 목록이 그 위로 잘리면 아래로 엽니다.
function scrollParent(el) {
  for (let x = el; x && x !== document.body; x = x.parentElement) {
    const y = getComputedStyle(x).overflowY;
    if (y === 'auto' || y === 'scroll') return x;
  }
  return null;
}

/**
 * @ 목록(lib/useMentionPicker.js 와 함께 씀). 감싼 칸(position: relative) 위에 뜨고,
 * flip 이면 위쪽 자리가 모자랄 때(대화 맨 위의 글을 고칠 때 등) 아래로 엽니다.
 */
export default function MentionList({ picker, dupNames, flip = false, dm = false }) {
  const { t } = useT();
  const ref = useRef(null);
  const [below, setBelow] = useState(false);
  const { candidates, pick, setPick, apply, listId, optionId } = picker;
  useLeave(ref, 'menu');
  useLayoutEffect(() => {
    const el = ref.current;
    const anchor = el?.parentElement;
    if (!flip || !anchor) return;
    const top = scrollParent(anchor)?.getBoundingClientRect().top ?? 0;
    setBelow(anchor.getBoundingClientRect().top - el.offsetHeight - 6 < top);
  }, [flip, candidates.length]);
  // 아래로 연 목록은 다음 글과 겹쳐요. 글 줄마다 쌓임이 따로라(styles.css contain) 이 줄을 통째로 위에 둬요.
  useLayoutEffect(() => {
    const row = below ? ref.current?.closest('.msg') : null;
    if (!row) return undefined;
    row.setAttribute('data-raised', '');
    return () => row.removeAttribute('data-raised');
  }, [below]);
  return (
    <div ref={ref} className={`mention-list${below ? ' below' : ''}`} id={listId} role="listbox" aria-label={t('composer.pickPeople')}>
      {candidates.map((m, i) => (
        <button key={`${m.aiMention ? 'ai' : 'member'}-${m.userId}`} id={optionId(i)} tabIndex={-1} role="option" aria-selected={i === pick} className={`mention-item${i === pick ? ' on' : ''}`} ref={i === pick ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} onMouseEnter={() => setPick(i)} onMouseDown={(e) => { e.preventDefault(); apply(m); }}>
          {m.all ? <span className="mention-all-icon" aria-hidden="true">@</span> : <Avatar id={m.userId} name={m.name} ai={!!m.aiMention} size="sm" />}
          <span className="mention-name">{m.aiMention ? aiMentionLabel(m) : m.all ? t('chat.mention.all') : m.name}</span>
          <span className="mention-role"><MentionRole m={m} dupNames={dupNames} dm={dm} /></span>
        </button>
      ))}
    </div>
  );
}
