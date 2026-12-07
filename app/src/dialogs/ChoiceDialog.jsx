import React from 'react';
import { BusyButton, Icon, Modal } from '../ui.jsx';
import { aiLabelOf } from '../lib/format.js';
import { approvalSubject } from '../lib/aiParts.js';
import { withJosa } from '../../core/botName.mjs';
import { usePromptAnswer } from '../lib/usePromptAnswer.js';
import { usePromptDraft } from '../lib/promptDraft.js';

// onDismiss: 창만 닫기(Esc·×). 요청은 내 AI 칸의 같은 카드에 남습니다(권한 확인 창과 같음). 바깥 누르기로는 닫히지 않습니다.
export function ChoiceCard({ req, modal = false, more = 0, onDismiss }) {
  const { busy, error, respond } = usePromptAnswer(req.id);
  // 창과 내 AI 칸의 카드가 같은 답을 씁니다(창을 닫아도 카드에 남음, lib/promptDraft.js).
  const [picked, setPicked] = usePromptDraft(req.id, 'picked', {}); // 질문 id -> 고른 보기들
  const [typed, setTyped] = usePromptDraft(req.id, 'typed', {}); // 질문 id -> 직접 쓴 글
  // 고른 보기나 쓴 글이 하나라도 있으면 창이 Esc 로 닫히지 않습니다(×·[선택 안 함]으로 닫음).
  const answered = Object.values(picked).some((x) => x?.length) || Object.values(typed).some(Boolean);
  const answerOf = (q) => (typed[q.id]?.trim() || (picked[q.id] || []).join(', '));
  const ready = req.questions.every((q) => answerOf(q));
  const toggle = (q, label) => setPicked((cur) => {
    const had = cur[q.id] || [];
    return { ...cur, [q.id]: q.multi ? (had.includes(label) ? had.filter((x) => x !== label) : [...had, label]) : [label] };
  });
  const title = `${approvalSubject(req)} 물어보고 있어요`;
  const questions = <div>
    {req.questions.map((q) => (
      <div key={q.id} className="choice-q">
        {q.header && <div className="mini-label">{q.header}</div>}
        <p className="choice-text selectable">{q.question}</p>
        <div className="choice-options">
          {q.options.map((o) => {
            const on = !typed[q.id]?.trim() && (picked[q.id] || []).includes(o.label);
            return (
              <button key={o.label} type="button" disabled={busy} className={`choice-option${on ? ' on' : ''}`} aria-pressed={on} onClick={() => { setTyped((t) => ({ ...t, [q.id]: '' })); toggle(q, o.label); }}>
                <b>{o.label}</b>{o.description && <span>{o.description}</span>}
                {o.preview && <pre className="ai-question-preview mono">{o.preview}</pre>}
              </button>
            );
          })}
        </div>
        <input className="input" disabled={busy} maxLength={2000} value={typed[q.id] || ''} placeholder={q.options.length ? '보기에 없으면 직접 입력해 주세요.' : '답을 입력해 주세요.'} aria-label={`${q.question} 직접 입력`} onChange={(e) => setTyped((t) => ({ ...t, [q.id]: e.target.value }))} />
      </div>
    ))}
    {error && <p className="error-text" role="alert">{error}</p>}
  </div>;
  const buttons = <>
    <span className="grow" />
    <BusyButton className="btn text" disabled={busy} onClick={() => respond(null)}>선택 안 함</BusyButton>
    <BusyButton className="btn primary" disabled={!ready || busy} onClick={() => respond(Object.fromEntries(req.questions.map(q => [q.id, answerOf(q)])))}>답 보내기</BusyButton>
  </>;
  if (modal) return (
    <Modal title={title} desc={`‘${req.roomTitle}’에서 ${aiLabelOf(req.ai) ? withJosa(aiLabelOf(req.ai), '이가') : '작업 공간이'} 내 요청을 처리하는 중이에요.${more > 0 ? ` 뒤에 ${more}건이 더 있어요.` : ''}`} size="md" lockOutside={onDismiss ? true : 'strict'} lockEscape={answered} onClose={onDismiss || (() => respond(null))} foot={buttons}>
      {questions}
    </Modal>
  );
  return (
    <div className="ai-approval pending" tabIndex={-1} data-request-id={req.id} role="group" aria-label="선택 질문">
      <div className="ai-approval-head"><Icon.Question size={16} /><b>{title}</b></div>
      {questions}
      <div className="ai-approval-foot">{buttons}</div>
    </div>
  );
}

export default function ChoiceDialog(props) {
  return <ChoiceCard {...props} modal />;
}
