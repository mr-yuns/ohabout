// 투표(폰): Mac components/Poll.jsx 와 같은 카드·같은 요청·같은 글.
//   PollCard  방 본문의 투표 카드. 선택지를 누르면 투표(여러 개 고르기면 켜고 끄기), 다시 누르면 취소, 올린 사람은 [마감하기].
//             POST /api/rooms/:id/messages/:mid/poll { choices } · POST …/poll/close (마감 시각이 지나면 서버·화면 모두 막음)
//   PollSheet 입력칸 + 메뉴의 [투표 만들기]: 질문 · 선택지(2~10) · 여러 개 선택 · 마감 시간. 질문·선택지는 글과 함께 잠겨 올라가요(core/content.mjs).
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { POLL_OPTIONS_MAX, POLL_OPTION_MAX, POLL_QUESTION_MAX, pollIsClosed, pollProblem } from '@core/poll.mjs';
import { roomKind } from '@core/roomTerms.mjs';
import { newCid } from '@app/lib/outbox.js';
import { nextChoices, pollTally } from '@app/lib/poll.js';
import { inputValue, remindFromInput } from '@app/lib/reminders.js';
import { whenText } from '@app/lib/format.js';
import { Busy, Icon, Sheet, SheetFooter, Switch, errorText, haptic } from './parts.jsx';
import './poll.css';

/** 투표 카드. m: 글(m.poll.votes 는 서버가 준 표), poll: 풀린 투표(meta.poll), canPost: 쓸 수 있는 방인지 */
export function PollCard({ m, poll, room, roomId, me, canPost, toast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  // 마감 시각이 오면 다시 그려 단추를 막아요(Mac 과 같음: 1분마다·앱이 앞에 올 때)
  useEffect(() => {
    const remaining = Date.parse(poll.closesAt) - now;
    if (poll.closedAt || !Number.isFinite(remaining) || remaining <= 0) return undefined;
    const refresh = () => setNow(Date.now());
    const timer = setTimeout(refresh, Math.min(remaining, 60000));
    document.addEventListener('visibilitychange', refresh);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [poll.closesAt, poll.closedAt, now]);
  const { rows, total, mine } = pollTally(poll, m.poll?.votes, me?.id);
  const closed = pollIsClosed(poll, now);
  const live = Number.isSafeInteger(m.id) && !m.pending;
  const canVote = canPost && !closed && live;
  const isAuthor = m.authorId === me?.id && !m.authorIsAi;
  const call = async (path, body, done) => {
    if (busy) return;
    if (path === 'poll' && pollIsClosed(poll)) { setNow(Date.now()); toast?.(t('chat.poll.closedToast')); return; }
    setBusy(true);
    try {
      await room.api('POST', `/api/rooms/${m.roomId}/messages/${m.id}/${path}`, body); // Mac Poll.jsx 와 같은 주소(글이 가진 방 번호)
      haptic(path === 'poll' ? 'select' : 'ok');
      if (done) toast?.(done);
    } catch (e) {
      haptic('bad');
      toast?.(errorText(e), 'bad');
    } finally { setBusy(false); }
  };
  return (
    <div className={`poll-card${closed ? ' closed' : ''}`} aria-busy={busy || undefined}>
      <div className="poll-head"><span className="poll-badge">{t('chat.poll.badge')}</span>{poll.multi ? <span className="poll-note">{t('chat.poll.multi')}</span> : null}{closed ? <span className="poll-note">{t('chat.poll.closed')}</span> : null}</div>
      <div className="poll-question">{poll.question}</div>
      {poll.closesAt ? <div className="poll-deadline"><Icon.Clock size={13} /><time dateTime={poll.closesAt}>{t('chat.poll.closesAt', { when: whenText(poll.closesAt) })}</time></div> : null}
      <div className="poll-options" role="group" aria-label={poll.question}>
        {rows.map((r) => (
          <button key={r.i} type="button" className={`poll-option${r.mine ? ' mine' : ''}${closed && r.top ? ' top' : ''}`} aria-pressed={r.mine} disabled={!canVote || busy}
            aria-label={t('mobile.poll.optionAria', { label: r.label, n: r.count, names: r.users.map((u) => u.name).join(', ') })}
            onClick={() => call('poll', { choices: nextChoices(poll, mine, r.i) })}>
            <span className="poll-bar" style={{ width: `${r.pct}%` }} aria-hidden="true" />
            <span className="poll-mark" aria-hidden="true">{r.mine ? <Icon.Check size={12} sw={2.4} /> : null}</span>
            <span className="poll-label">{r.label}</span>
            <span className="poll-count">{r.count}</span>
          </button>
        ))}
      </div>
      <div className="poll-foot">
        <span>{total ? t('chat.poll.voters', { n: total }) : t('chat.poll.noVoters')}</span>
        {isAuthor && !closed && live && canPost ? <button type="button" className="btn sm text" disabled={busy} onClick={() => call('poll/close', {}, t('chat.poll.closedDone'))}>{t('chat.poll.close')}</button> : null}
      </div>
    </div>
  );
}

/** 투표 만들기 시트(Mac PollDialog 와 같은 칸·같은 검사·같은 요청) */
export function PollSheet({ open, room, roomId, dm = null, onClose, toast }) {
  const { t } = useT();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multi, setMulti] = useState(false);
  const [deadlineOn, setDeadlineOn] = useState(false);
  const [deadline, setDeadline] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setQuestion(''); setOptions(['', '']); setMulti(false); setDeadlineOn(false); setDeadline(''); setError(''); } }, [open]);
  const closesAt = deadlineOn ? remindFromInput(deadline) : null;
  const poll = { question, options, multi, ...(closesAt ? { closesAt } : {}) };
  const filled = options.filter((o) => o.trim()).length;
  const setOption = (i, v) => setOptions((list) => list.map((o, j) => (j === i ? v : o)));
  const save = async () => {
    if (deadlineOn && !closesAt) { setError(t('chat.poll.deadlineFuture')); return; }
    const problem = pollProblem(poll, { fresh: true }, t);
    if (problem) { setError(problem); return; }
    setError('');
    try {
      await room.api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '', poll, clientId: newCid() });
      haptic('ok');
      toast?.(t('chat.poll.posted'));
      onClose();
    } catch (e) { setError(errorText(e)); throw e; }
  };
  return (
    <Sheet open={open} onClose={onClose} title={t('chat.poll.make')}>
      <p className="sheet-note">{t('chat.poll.desc', { kind: roomKind(dm) || '' })}</p>
      <div className="poll-form">
        <label className="field">
          <span className="field-label">{t('chat.poll.question')}</span>
          <input value={question} maxLength={POLL_QUESTION_MAX} placeholder={t('chat.poll.example')} onChange={(e) => setQuestion(e.target.value)} />
        </label>
        <div className="field">
          <span className="field-label">{t('chat.poll.options')}</span>
          <div className="poll-edit-options">
            {options.map((o, i) => (
              <div key={i} className="poll-edit-option">
                <input aria-label={t('chat.poll.optionN', { n: i + 1 })} value={o} maxLength={POLL_OPTION_MAX} placeholder={t('chat.poll.optionN', { n: i + 1 })} enterKeyHint={i === options.length - 1 ? 'done' : 'next'}
                  onChange={(e) => setOption(i, e.target.value)} />
                {options.length > 2 ? <button type="button" className="icon-btn" aria-label={t('chat.poll.removeOption', { n: i + 1 })} onClick={() => { haptic('tap'); setOptions(options.filter((_, j) => j !== i)); }}><Icon.Close size={16} /></button> : null}
              </div>
            ))}
            {options.length < POLL_OPTIONS_MAX ? <button type="button" className="btn sm poll-add" onClick={() => { haptic('tap'); setOptions([...options, '']); }}><Icon.Plus size={14} />{t('chat.poll.addOption')}</button> : null}
          </div>
        </div>
        <div className="poll-switches">
          <Switch label={t('chat.poll.multiLabel')} checked={multi} onChange={setMulti} />
          <Switch label={t('chat.poll.setDeadline')} hint={deadlineOn ? t('chat.poll.deadlineHint') : null} checked={deadlineOn} onChange={(on) => {
            setDeadlineOn(on);
            if (on && !deadline) setDeadline(inputValue(new Date(Date.now() + 86400000)));
            setError('');
          }} />
        </div>
        {deadlineOn ? (
          <label className="field">
            <span className="field-label">{t('chat.poll.deadlineField')}</span>
            <input type="datetime-local" value={deadline} min={inputValue(new Date())} onChange={(e) => { setDeadline(e.target.value); setError(''); }} />
          </label>
        ) : null}
      </div>
      <SheetFooter>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="sheet-actions">
          <button type="button" className="btn text lg" onClick={() => { haptic('tap'); onClose(); }}>{t('common.cancel')}</button>
          <Busy className="btn primary lg" disabled={!question.trim() || filled < 2} onClick={save}>{t('chat.poll.post')}</Busy>
        </div>
      </SheetFooter>
    </Sheet>
  );
}
