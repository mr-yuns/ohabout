import React from 'react';
import { DockPager } from '../components/DockPager.jsx';
import { BusyButton, Icon, Modal, Select } from '../ui.jsx';
import { aiLabelOf } from '../lib/format.js';
import { approvalSubject } from '../lib/aiParts.js';
import { sentenceLines } from '../lib/lines.js';
import { usePromptAnswer } from '../lib/usePromptAnswer.js';
import { usePromptDraft } from '../lib/promptDraft.js';
import { useT } from '../lib/i18n.jsx';

/**
 * MCP 서버의 입력 요청 폼(#19, MCP elicitation): 승인 카드와 같은 자리·모양의 작은 폼. 칸은 메인이 요청 스키마로 만든 것(글·숫자·불리언·선택)이고,
 * [보내기]는 메인이 사람이 실제로 눌렀는지와 값을 스키마로 다시 확인한 뒤 받습니다. [거절]은 보내지 않음(decline).
 */
// onDismiss: 창만 닫기(Esc·×·바깥 누르기). 요청은 내 AI 칸의 같은 카드에 남습니다. 쓴 값이 있으면 닫기 전에 묻습니다(ui.jsx 의 Modal).
// onDismiss 가 없으면 닫기가 곧 거절이라, 바깥을 눌러도 닫히지 않고 창이 살짝 흔들립니다(lockOutside="strict").
export function FormCard({ req, modal = false, more = 0, onDismiss }) {
  const { t } = useT();
  const fields = Array.isArray(req?.fields) ? req.fields : [];
  // 창과 내 AI 칸의 카드가 같은 값을 씁니다(창을 닫아도 카드에 남음, lib/promptDraft.js).
  const [vals, setVals, initial] = usePromptDraft(req.id, 'vals', () => Object.fromEntries(fields.map((f) => [f.key, f.type === 'multi' ? (f.default || []) : f.type === 'boolean' ? f.default === true : f.default ?? ''])));
  // 처음 값에서 하나라도 바꿨으면 창이 Esc 로 닫히지 않습니다(×·[거절]로 닫음).
  const changed = fields.some((f) => JSON.stringify(vals[f.key]) !== JSON.stringify(initial[f.key]));
  const { respond, busy, error } = usePromptAnswer(req.id);
  const set = (k, v) => setVals((cur) => ({ ...cur, [k]: v }));
  const answer = accept => respond(accept ? { action: 'accept', content: vals } : { action: 'decline' });
  const input = (f) => {
    const id = `form-${req.id}-${f.key}`;
    if (f.type === 'boolean') return <label key={f.key} className="confirm-check ai-form-check" title={f.desc || undefined}><input type="checkbox" checked={vals[f.key] === true} onChange={(e) => set(f.key, e.target.checked)} />{f.label}</label>;
    const head = <label className="mini-label" htmlFor={id}>{f.label}{f.required ? ' *' : ''}</label>;
    const desc = f.desc ? <span className="hint ai-form-desc">{f.desc}</span> : null;
    if (f.type === 'select') {
      return <div key={f.key} className="ai-form-row">{head}<Select id={id} value={vals[f.key]} onChange={(v) => set(f.key, v)} options={f.options.map((o) => ({ value: o.value, label: o.label }))} />{desc}</div>;
    }
    if (f.type === 'multi') {
      const cur = vals[f.key] || [];
      return (
        <div key={f.key} className="ai-form-row" role="group" aria-label={f.label}>{head}
          <div className="ai-form-opts">{f.options.map((o) => <label key={o.value} className="confirm-check"><input type="checkbox" checked={cur.includes(o.value)} onChange={(e) => set(f.key, e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value))} />{o.label}</label>)}</div>{desc}
        </div>
      );
    }
    const number = f.type === 'number' || f.type === 'integer';
    return <div key={f.key} className="ai-form-row">{head}<input id={id} className="input" type={number ? 'number' : f.format === 'email' ? 'email' : 'text'} step={f.type === 'integer' ? 1 : undefined} min={f.min} max={f.max} value={vals[f.key]} onChange={(e) => set(f.key, e.target.value)} />{desc}</div>;
  };
  const card = (
    <div className="ai-approval ai-form pending" tabIndex={-1} data-request-id={req.id} role="group" aria-label={t('chat.form.aria')}>
      <div className="ai-approval-head"><Icon.Question size={16} /><b>{t('chat.turn.waitingInput')}</b><DockPager /></div>
      <p className="ai-approval-sum">{req.server || 'MCP'}{req.summary ? ` · ${req.summary}` : ''}</p>
      {req.message && <p className="ai-form-msg selectable">{sentenceLines(req.message)}</p>}
      {fields.length > 0 && <div className="ai-form-fields">{fields.map(input)}</div>}
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      <div className="ai-approval-foot">
        <span className="grow" />
        <BusyButton className="btn sm danger" disabled={busy} onClick={() => answer(false)}>{t('chat.approval.decline')}</BusyButton>
        <BusyButton className="btn sm primary" disabled={busy} onClick={() => answer(true)}>{t('composer.send')}</BusyButton>
      </div>
    </div>
  );
  if (!modal) return card;
  return (
    <Modal title={t('chat.turn.aiWaitForm', { subject: approvalSubject(req) })} desc={t('chat.form.desc', { room: req.roomTitle, ai: aiLabelOf(req.ai) || '' }) + (more > 0 ? t('chat.choice.more', { n: more }) : '')} lockOutside={onDismiss ? true : 'strict'} lockEscape={changed} onClose={onDismiss || (() => answer(false))}>
      {card}
    </Modal>
  );
}

export default function FormDialog(props) {
  return <FormCard {...props} modal />;
}
