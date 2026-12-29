import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { DockPager } from '../components/DockPager.jsx';
import AskQuestion from '../components/AskQuestion.jsx';
import { BusyButton, Icon, Modal, SUBMIT_KEY } from '../ui.jsx';
import { aiLabelOf } from '../lib/format.js';
import { approvalRoomName } from '../lib/aiParts.js';
import { usePromptAnswer } from '../lib/usePromptAnswer.js';
import { usePromptDraft } from '../lib/promptDraft.js';
import { useT } from '../lib/i18n.jsx';
import { usePressGate, usePressGuard } from '../lib/pressGuard.js';

// 에이전트의 질문: 승인 카드와 같은 틀(permit.css). 제목이 질문이고, 여러 개면 한 번에 하나씩 "1/3".
// 하나만 고르는 질문은 고르면 다음으로 넘어가고, 마지막 질문은 [답 보내기]를 눌러야 보내요(실수로 보내지 않게).
// 키: 숫자 1~9 고르기, ↑↓ 옮기기, ⌘Enter 다음·보내기(2026-12-18 소유자 결정의 키 그대로).
// onDismiss: 창만 닫기(Esc·×). 요청과 고른 답은 내 AI 칸의 같은 카드에 남아서, 닫을 때 묻지 않습니다(dirty={false}).
const STEP_MS = 180; // 고른 표시를 보고 넘어갈 만큼만
export function ChoiceCard({ req, modal = false, more = 0, onDismiss }) {
  const { t } = useT();
  const { busy, error, respond } = usePromptAnswer(req.id);
  const root = useRef(null);
  const titleId = useId();
  const timer = useRef(0);
  // 창과 내 AI 칸의 카드가 같은 답·같은 차례를 씁니다(창을 닫아도 카드에 남음, lib/promptDraft.js).
  const [picked, setPicked] = usePromptDraft(req.id, 'picked', {}); // 질문 id -> 고른 보기들
  const [typed, setTyped] = usePromptDraft(req.id, 'typed', {}); // 질문 id -> 직접 쓴 글
  const [saved, setAt] = usePromptDraft(req.id, 'step', 0);
  const qs = req.questions;
  const at = Math.min(saved, qs.length - 1);
  const q = qs[at];
  const last = at === qs.length - 1;
  const answerOf = (x) => (typed[x.id]?.trim() || (picked[x.id] || []).join(', '));
  const ready = qs.every((x) => answerOf(x));
  // 넘어가며 초점이 있던 칸이나 보기가 사라지면 카드로 옮겨요: 초점이 빠지면 다음 질문의 ⌘↵ 가 듣지 않아요
  const inside = useRef(false);
  const step = (n) => { inside.current = !!root.current?.contains(document.activeElement); setAt(n); };
  useLayoutEffect(() => { if (inside.current && !root.current?.contains(document.activeElement)) root.current?.focus(); inside.current = false; }, [at]);
  const go = (n) => { clearTimeout(timer.current); step(n); };
  useEffect(() => () => clearTimeout(timer.current), []);
  const send = () => respond(Object.fromEntries(qs.map((x) => [x.id, answerOf(x)])));
  // 앞에서 빠뜨린 질문이 있으면 보내는 대신 그 질문으로
  const next = () => { if (!last) return go(at + 1); if (ready) return send(); return go(qs.findIndex((x) => !answerOf(x))); };
  const pick = (label) => {
    setTyped((cur) => ({ ...cur, [q.id]: '' }));
    setPicked((cur) => { const had = cur[q.id] || []; return { ...cur, [q.id]: q.multi ? (had.includes(label) ? had.filter((x) => x !== label) : [...had, label]) : [label] }; });
    clearTimeout(timer.current);
    if (!q.multi && !last) timer.current = setTimeout(() => step(at + 1), STEP_MS);
  };
  const live = useRef(null);
  const gate = usePressGate(); // 앞 요청에서 이어 누른 키는 받지 않아요
  const foot = usePressGuard(`${req.id}:${at}`); // [다음]을 이어 누르다 같은 자리의 [답 보내기]가 눌리지 않게
  live.current = { pick, next, can: !busy && !!answerOf(q), q, take: () => !!gate?.take(), send: () => foot.gate.take() };
  useEffect(() => {
    const onKey = (e) => {
      if (e.isComposing || e.altKey || e.repeat) return;
      const el = document.activeElement;
      const inside = root.current?.contains(el);
      const typing = /^(?:INPUT|TEXTAREA|SELECT)$/.test(el?.tagName || '') || el?.isContentEditable;
      const home = root.current?.closest('.modal, .ai-panel, .pane');
      const c = live.current;
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
        if (!inside && (!home?.contains(el) || String(el?.value ?? '').trim())) return; // 입력칸에 쓰던 글이 있으면 그 글을 보내는 키
        e.preventDefault(); e.stopPropagation();
        if (c.can && c.take() && c.send()) c.next();
      } else if (!e.metaKey && !e.ctrlKey && !typing && /^[1-9]$/.test(e.key) && (inside || el === document.body) && c.q.options[e.key - 1]) {
        e.preventDefault();
        if (c.take()) c.pick(c.q.options[e.key - 1].label);
      } else if (inside && !typing && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const all = [...root.current.querySelectorAll('.pm-opt, .pm-own input')];
        const i = all.indexOf(el);
        e.preventDefault();
        all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const card = (
    <div ref={root} className={`pm ask${modal ? ' in-modal' : ' ai-approval pending'}`} tabIndex={-1} data-request-id={req.id} data-autofocus={modal || undefined} role="group" aria-label={t('chat.choice.aria')}>
      <div className="pm-head">
        <Icon.Question size={16} />
        <h2 id={titleId} className="selectable">{q.question}</h2>
        {qs.length > 1 && <span className="pm-step" aria-live="polite">{t('ai.dock.of', { n: at + 1, total: qs.length })}</span>}
        <DockPager />
        {onDismiss && <button type="button" className="icon-btn pm-x" aria-label={t('common.close')} title={t('common.close')} onClick={onDismiss}><Icon.Close size={16} /></button>}
      </div>
      <div className="pm-scroll" key={q.id}>
        {q.multi && <p className="pm-why">{t('chat.choice.many')}</p>}
        <AskQuestion q={q} picked={picked[q.id]} typed={typed[q.id]} disabled={busy} keys onPick={pick} onType={(v) => setTyped((cur) => ({ ...cur, [q.id]: v }))} />
        {error && <p className="error-text" role="alert">{error}</p>}
      </div>
      <div className="pm-foot" {...foot.bind}>
        <BusyButton className="btn" disabled={busy} onClick={() => respond(null)}>{t(qs.length > 1 ? 'chat.choice.skipAll' : 'chat.choice.skip')}</BusyButton>
        <span className="grow" />
        {at > 0 && <button type="button" className="btn" disabled={busy} onClick={() => go(at - 1)}>{t('chat.choice.prev')}</button>}
        <BusyButton className="btn primary" disabled={!answerOf(q) || busy} why={busy ? '' : t('common.need.answer')} onClick={async () => next()} {...(modal ? SUBMIT_KEY : {})}>{t(last ? 'chat.choice.send' : 'chat.choice.next')}{!modal && <kbd className="kbd">⌘↵</kbd>}</BusyButton>
      </div>
      {modal && <p className="pm-from">{[approvalRoomName(req), aiLabelOf(req.ai) || '', more > 0 ? t('ai.permit.moreWait', { n: more }) : ''].filter(Boolean).join(' · ')}</p>}
    </div>
  );
  if (!modal) return card;
  return <Modal bare title={q.question} size="md" className="pm-modal" lockOutside={onDismiss ? true : 'strict'} dirty={false} onClose={onDismiss || (() => respond(null))}>{card}</Modal>;
}

export default function ChoiceDialog(props) {
  return <ChoiceCard {...props} modal />;
}
