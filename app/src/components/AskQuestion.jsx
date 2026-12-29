import React from 'react';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { SlideGroup } from '../ui/slide.jsx';

// 에이전트가 물은 질문 하나의 보기 줄(Mac 질문 칸·가운데 창, 폰 카드·시트가 함께 씀).
// 왼쪽 표시가 고르는 방식을 말해요: 동그라미는 하나, 네모는 여럿. 고른 줄은 옅은 강조 바탕 + 채운 표시, 초점은 바깥 고리만.

/** q: { id, question, multi, options, own } (own: false 면 직접 쓰는 칸이 없음) · picked: 고른 보기 이름들 · typed: 직접 쓴 글 · keys: 오른쪽에 숫자 키를 보일지 · Field: 직접 쓰는 칸(폰은 글에 따라 늘어나는 칸을 넘겨요) */
export default function AskQuestion({ q, picked = [], typed = '', disabled = false, keys = false, onPick, onType, Field = 'input' }) {
  const { t } = useT();
  const own = !!typed.trim();
  const Opts = q.multi ? 'div' : SlideGroup; // 하나만 고르면 고른 줄의 바탕 하나가 미끄러져요
  return (
    <div className="pm-q">
      <Opts className="pm-opts" role={q.multi ? 'group' : 'radiogroup'} aria-label={q.question}>
        {q.options.map((o, i) => {
          const on = !own && picked.includes(o.label);
          return (
            <button key={`${o.label}:${i}`} type="button" role={q.multi ? 'checkbox' : 'radio'} aria-checked={on} data-pick={i} disabled={disabled} className={`pm-opt${on ? ' on' : ''}`} onClick={() => onPick(o.label)}>
              <span className={`pm-tick${q.multi ? ' many' : ''}`} aria-hidden="true">{on ? q.multi ? <Icon.Check size={12} /> : <i /> : null}</span>
              <span className="pm-opt-text"><b>{o.label}</b>{o.description ? <span>{o.description}</span> : null}{o.preview ? <pre className="pm-opt-pre">{o.preview}</pre> : null}</span>
              {keys && i < 9 ? <kbd className="kbd" aria-hidden="true">{i + 1}</kbd> : null}
            </button>
          );
        })}
      </Opts>
      {q.own === false ? null : <label className={`pm-own${own ? ' on' : ''}`} data-pick="own">
        <Icon.Edit size={16} />
        <Field maxLength={2000} disabled={disabled} value={typed} placeholder={t(q.options.length ? 'chat.choice.typeOther' : 'chat.choice.typeAnswer')} aria-label={t('chat.choice.typeAria', { q: q.question })} onChange={(e) => onType(e.target.value)} />
      </label>}
    </div>
  );
}
