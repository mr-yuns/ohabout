import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DockPager } from '../components/DockPager.jsx';
import { BusyButton, Icon, Modal, SUBMIT_KEY, Select } from '../ui.jsx';
import { aiLabelOf } from '../lib/format.js';
import { approvalQuestion, approvalRoomName } from '../lib/aiParts.js';
import { sentenceLines } from '../lib/lines.js';
import { usePromptAnswer } from '../lib/usePromptAnswer.js';
import { usePromptDraft } from '../lib/promptDraft.js';
import { useT } from '../lib/i18n.jsx';
import { usePressGate } from '../lib/pressGuard.js';
import { Ico } from '../components/authParts.jsx';
import { elicitContent, secretField } from '../../electron/ai/elicit.mjs';

/**
 * MCP 서버의 입력 요청 폼(#19, MCP elicitation): 승인·질문 카드와 같은 틀(permit.css)의 작은 폼. 칸은 메인이 요청 스키마로 만든 것(글·숫자·불리언·선택)이고,
 * [보내기]는 메인이 사람이 실제로 눌렀는지와 값을 스키마로 다시 확인한 뒤 받습니다. [거절]은 보내지 않음(decline).
 * 주소를 열어 달라는 요청(req.url)은 칸 대신 주소를 다 보이고, 단추가 [열기]입니다(메인이 기본 브라우저로 엶).
 */
// onDismiss: 창만 닫기(Esc·×·바깥 누르기). 요청과 쓴 값은 내 AI 칸의 같은 카드에 남아서, 닫을 때 묻지 않습니다(dirty={false}).
// 처음 초점은 단추나 칸이 아니라 카드에 둡니다: 다른 곳에 쓰던 글·띄어쓰기가 답이나 값이 되지 않게(질문·계획 창도 같음).
// onDismiss 가 없으면 닫기가 곧 거절이라, 바깥을 눌러도 닫히지 않고 창이 살짝 흔들립니다(lockOutside="strict").
// 키: ⌘Enter 로 보내기. 초점이 카드 안에 있거나 값을 고쳤을 때만 받아요(보지 않은 폼이 나가지 않게). 주소를 여는 요청은 받지 않고 [열기]를 눌러야 해요. 맞지 않는 칸은 보내기 전에 그 칸 아래에 알리고 초점을 옮깁니다(메인도 같은 함수로 다시 확인).
const LIMIT_SHOWN = 200; // 이보다 긴 글자 수는 닿을 일이 드물어 미리 적지 않아요
/** 칸에 넣을 수 있는 값의 범위(없으면 null) */
function limitOf(f) {
  const text = f.type === 'string';
  const min = text || f.type === 'multi' ? (text ? f.minLength : f.min) || undefined : f.min;
  const max = text ? (f.maxLength <= LIMIT_SHOWN ? f.maxLength : undefined) : f.max;
  return min === undefined && max === undefined ? null : { kind: text ? 'text' : f.type === 'multi' ? 'multi' : 'number', min, max };
}
/**
 * 글자 칸. 한 줄 칸은 붙여 넣은 줄바꿈을 지워서, 여러 줄 값(인증서 등)을 붙이면 여러 줄 칸으로 바꾸고 비울 때까지 그대로 둬요
 * (다시 한 줄이 될 때마다 바꾸면 되돌리기와 한글 조합이 끊겨요). secret: 점으로 가리고 오른쪽에 보기 단추(로그인 화면과 같은 단추).
 * change 는 바뀐 값을 받아요.
 */
function TextInput({ value, change, secret, ...rest }) {
  const { t } = useT();
  const [show, setShow] = useState(false);
  const [area, setArea] = useState(() => value.includes('\n'));
  const box = useRef(null);
  const after = useRef(null); // 칸의 종류를 바꾼 뒤 새 칸에 할 일 { from, to, text? }
  const lines = area || value.includes('\n');
  useLayoutEffect(() => {
    const todo = after.current;
    if (!todo) return;
    after.current = null;
    const { from, to, text } = todo;
    box.current.focus();
    box.current.setSelectionRange(from, to);
    // 사람이 친 것처럼 넣어야 ⌘Z 로 붙이기 전으로 돌아가요. 그리는 중에 넣으면 React 가 값을 되돌렸다 다시 적어 그 기록이 깨지니 바로 다음에 넣어요
    if (text) queueMicrotask(() => { if (!document.execCommand?.('insertText', false, text)) change(value.slice(0, from) + text + value.slice(to)); });
  }, [lines]); // eslint-disable-line react-hooks/exhaustive-deps
  const onPaste = (e) => {
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (lines || !text.trim().includes('\n')) return;
    e.preventDefault();
    after.current = { from: e.currentTarget.selectionStart, to: e.currentTarget.selectionEnd, text };
    setArea(true);
  };
  const typed = (text, stay) => { // stay: 비어도 칸을 바꾸지 않음(한글 조합 중, 되돌린 직후: 새 칸에는 다시 하기 기록이 없어요)
    const keep = lines && (text !== '' || stay);
    if (lines && !keep) after.current = { from: 0, to: 0 };
    setArea(keep);
  };
  const same = {
    ...rest, ref: box, value, onPaste, ...(secret ? { spellCheck: false, autoComplete: 'new-password' } : {}),
    onChange: (e) => { typed(e.target.value, e.nativeEvent?.isComposing || e.nativeEvent?.inputType === 'historyUndo'); change(e.target.value); },
    onCompositionEnd: (e) => typed(e.currentTarget.value, false),
  };
  const field = lines ? <textarea {...same} className={`input area${secret && !show ? ' dots' : ''}`} /> : <input {...same} className="input" type={secret && !show ? 'password' : 'text'} />;
  if (!secret) return field;
  return (
    <div className="au-pw">
      {field}
      <button type="button" className="icon-btn au-eye" title={t(show ? 'auth.hidePw' : 'auth.showPw')} aria-label={t('auth.showPw')} aria-pressed={show} onClick={() => setShow(!show)}><Ico n={show ? 'eyeoff' : 'eye'} s={15} /></button>
    </div>
  );
}
export function FormCard({ req, modal = false, more = 0, onDismiss }) {
  const { t } = useT();
  const fields = Array.isArray(req?.fields) ? req.fields : [];
  // 창과 내 AI 칸의 카드가 같은 값을 씁니다(창을 닫아도 카드에 남음, lib/promptDraft.js).
  const [vals, setVals, first] = usePromptDraft(req.id, 'vals', () => Object.fromEntries(fields.map((f) => [f.key, f.type === 'multi' ? (f.default || []) : f.type === 'boolean' ? f.default === true : f.default ?? ''])));
  const { respond, busy, error } = usePromptAnswer(req.id);
  const root = useRef(null);
  const [wrong, setWrong] = useState(null); // 보내려다 걸린 칸 { key, text }
  const set = (k, v) => { setVals((cur) => ({ ...cur, [k]: v })); if (wrong?.key === k) setWrong(null); };
  const answer = async (accept) => {
    if (!accept) return respond({ action: 'decline' });
    const bad = fields.find((f) => elicitContent([f], vals).error);
    setWrong(bad ? { key: bad.key, text: elicitContent([bad], vals).error } : null);
    if (bad) return void [...root.current.querySelectorAll('[data-field]')].find((el) => el.getAttribute('data-field') === bad.key)?.querySelector('input, textarea, button')?.focus();
    return respond({ action: 'accept', content: vals });
  };
  const live = useRef(null);
  const gate = usePressGate(); // 앞 요청에서 이어 누른 키는 받지 않아요
  live.current = { edited: vals !== first, send: () => { if (!busy && gate?.take()) answer(true); } };
  useEffect(() => {
    if (req.url) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.isComposing || e.repeat) return;
      const el = document.activeElement;
      // 카드 밖의 입력칸에 쓰던 글이 있으면 그 글을 보내는 키
      if (!root.current?.contains(el) && (!live.current.edited || !root.current?.closest('.modal, .ai-panel, .pane')?.contains(el) || String(el?.value ?? '').trim())) return;
      e.preventDefault(); e.stopPropagation();
      live.current.send();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const input = (f) => {
    const id = `form-${req.id}-${f.key}`;
    if (f.type === 'boolean') return <label key={f.key} className="confirm-check ai-form-check" title={f.desc || undefined}><input type="checkbox" checked={vals[f.key] === true} onChange={(e) => set(f.key, e.target.checked)} />{f.label}</label>;
    const head = <label className="mini-label" htmlFor={id}>{f.label}{f.required ? ' *' : ''}</label>;
    const limit = limitOf(f);
    const hint = [f.desc, limit && t('chat.form.limit', limit)].filter(Boolean).join(' · ');
    const bad = wrong?.key === f.key;
    const desc = <>{hint && <span className="hint ai-form-desc">{hint}</span>}{bad && <span id={`${id}-e`} className="error-text" role="alert">{wrong.text}</span>}</>;
    const row = { 'data-field': f.key, className: `ai-form-row${bad ? ' bad' : ''}` };
    if (f.type === 'select') {
      return <div key={f.key} {...row}>{head}<Select id={id} value={vals[f.key]} onChange={(v) => set(f.key, v)} options={f.options.map((o) => ({ value: o.value, label: o.label }))} />{desc}</div>;
    }
    if (f.type === 'multi') {
      const cur = vals[f.key] || [];
      return (
        <div key={f.key} {...row} role="group" aria-label={f.label}>{head}
          <div className="ai-form-opts">{f.options.map((o) => <label key={o.value} className="confirm-check"><input type="checkbox" checked={cur.includes(o.value)} onChange={(e) => set(f.key, e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value))} />{o.label}</label>)}</div>{desc}
        </div>
      );
    }
    const number = f.type === 'number' || f.type === 'integer';
    const mark = { id, 'aria-invalid': bad || undefined, 'aria-describedby': bad ? `${id}-e` : undefined };
    const secret = secretField(f);
    if (secret || (f.type === 'string' && !f.format)) return <div key={f.key} {...row}>{head}<TextInput {...mark} secret={secret} value={String(vals[f.key] ?? '')} change={(v) => set(f.key, v)} />{desc}</div>;
    return <div key={f.key} {...row}>{head}<input {...mark} className="input" type={number ? 'number' : f.format === 'email' ? 'email' : 'text'} step={f.type === 'integer' ? 1 : undefined} min={f.min} max={f.max} value={vals[f.key]} onChange={(e) => set(f.key, e.target.value)} />{desc}</div>;
  };
  const title = approvalQuestion(req);
  const card = (
    <div ref={root} className={`pm ai-form${modal ? ' in-modal' : ' ai-approval pending'}`} tabIndex={-1} data-request-id={req.id} data-autofocus={modal || undefined} role="group" aria-label={t('chat.form.aria')}>
      <div className="pm-head">
        <Icon.Question size={16} />
        <h2>{title}</h2>
        <DockPager />
        {onDismiss && <button type="button" className="icon-btn pm-x" aria-label={t('common.close')} title={t('common.close')} onClick={onDismiss}><Icon.Close size={16} /></button>}
      </div>
      <div className="pm-scroll">
        <p className="pm-why">{t('desktop.notify.formTool', { server: req.server || 'MCP' })}{req.summary ? ` · ${req.summary}` : ''}</p>
        {req.message && <p className="ai-form-msg selectable">{sentenceLines(req.message)}</p>}
        {req.url && <p className="ai-form-msg mono selectable">{req.url}</p>}
        {fields.length > 0 && <div className="ai-form-fields">{fields.map(input)}</div>}
        {error && <p className="error-text" role="alert">{sentenceLines(error)}</p>}
      </div>
      <div className="pm-foot">
        <BusyButton className="btn" disabled={busy} onClick={() => answer(false)}>{t('chat.approval.decline')}</BusyButton>
        <span className="grow" />
        <BusyButton className="btn primary" disabled={busy} onClick={() => answer(true)} {...(modal && !req.url ? SUBMIT_KEY : {})}>{t(req.url ? 'ai.parts.open' : 'composer.send')}{!modal && !req.url && <kbd className="kbd">⌘↵</kbd>}</BusyButton>
      </div>
      {modal && <p className="pm-from">{[approvalRoomName(req), aiLabelOf(req.ai) || '', more > 0 ? t('ai.permit.moreWait', { n: more }) : ''].filter(Boolean).join(' · ')}</p>}
    </div>
  );
  if (!modal) return card;
  return <Modal bare title={title} size="md" className="pm-modal" lockOutside={onDismiss ? true : 'strict'} dirty={false} onClose={onDismiss || (() => answer(false))}>{card}</Modal>;
}

export default function FormDialog(props) {
  return <FormCard {...props} modal />;
}
