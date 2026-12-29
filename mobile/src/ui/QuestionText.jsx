import React, { useEffect, useRef, useState } from 'react';
import { showsMentionAll } from '@app/lib/mentions.js';
import { useT } from '@app/lib/i18n.jsx';
import { Markdown } from '@app/lib/markdown.jsx';

/** 답할 질문(m) 전체를 대화와 같은 서식으로: 네 줄까지 접고 [더 보기]로 펼쳐요. names·me: 멘션으로 칠할 이름과 내 이름 */
export function QuestionText({ m, names = [], me = '' }) {
  const { t } = useT();
  const text = useRef(null);
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => { const el = text.current; if (el) setLong(el.scrollHeight > el.clientHeight + 2); }, [m.id, m.body]);
  return <>
    <div ref={text} className={`question-text${all ? ' all' : ''}`}><Markdown text={m.body} names={names} me={me} includeAll={showsMentionAll(m.meta)} /></div>
    {long ? <button type="button" className="link-btn question-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>{t(all ? 'chat.shareBox.less' : 'chat.shareBox.more')}</button> : null}
  </>;
}
