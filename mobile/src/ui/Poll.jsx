// 투표(폰): Mac components/Poll.jsx 와 같은 카드·같은 요청·같은 글.
//   PollCard  방 본문의 투표 카드. 선택지를 누르면 투표(여러 개 고르기면 켜고 끄기), 다시 누르면 취소, 올린 사람은 [마감하기].
//             POST /api/rooms/:id/messages/:mid/poll { choices } · POST …/poll/close (마감 시각이 지나면 서버·화면 모두 막음)
//   PollSheet 입력칸 + 메뉴의 [투표 만들기]: 질문 · 선택지(2~10) · 여러 개 선택 · 마감 시간. 질문·선택지는 글과 함께 잠겨 올라가요(core/content.mjs).
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { POLL_OPTIONS_MAX, POLL_OPTION_MAX, POLL_QUESTION_MAX, pollIsClosed, pollProblem } from '@core/poll.mjs';
import { cidKeeper } from '@app/lib/outbox.js';
import { cardPosted } from '@app/lib/postedCard.js';
import { closeChoices, draftDeadline, pollGap, pollTally, sameOption } from '@app/lib/poll.js';
import { CloseChips, PollFace, PollVoters, useVote } from '@app/components/PollParts.jsx';
import { inputValue, remindFromInput } from '@app/lib/reminders.js';
import { Avatar, Busy, ConfirmSheet, Icon, Sheet, SheetFooter, Switch, askClose, errorText, haptic } from './parts.jsx';
import './poll.css';

/** 투표 카드. m: 글(m.poll.votes 는 서버가 준 표), poll: 풀린 투표(meta.poll), canPost: 쓸 수 있는 방인지 */
export function PollCard({ m, poll, room, roomId, me, canPost, toast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [asking, setAsking] = useState(false); // [마감하기]는 한 번 물어요(다시 열 수 없음, MA3c-01)
  const [who, setWho] = useState(false); // 누가 선택했는지(MA3c-05)
  // 마감 시각이 오면 다시 그려 단추를 막아요(Mac 과 같음: 1분마다·앱이 앞에 올 때)
  useEffect(() => {
    const remaining = Date.parse(poll.closesAt) - now;
    if (poll.closedAt || !Number.isFinite(remaining) || remaining <= 0) return undefined;
    const refresh = () => setNow(Date.now());
    const timer = setTimeout(refresh, Math.min(remaining, 60000));
    document.addEventListener('visibilitychange', refresh);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [poll.closesAt, poll.closedAt, now]);
  const { votes, press } = useVote(poll, m.poll?.votes, me, async (choices) => {
    try { await room.api('POST', `/api/rooms/${m.roomId}/messages/${m.id}/poll`, { choices }); } catch (e) { haptic('bad'); toast?.(errorText(e), 'bad'); throw e; } // Mac Poll.jsx 와 같은 주소(글이 가진 방 번호)
  });
  const { rows, total } = pollTally(poll, votes, me?.id);
  const closed = pollIsClosed(poll, now);
  const live = Number.isSafeInteger(m.id) && !m.pending;
  const canVote = canPost && !closed && live;
  const isAuthor = m.authorId === me?.id && !m.authorIsAi;
  const vote = (i) => {
    if (pollIsClosed(poll)) { setNow(Date.now()); toast?.(t('chat.poll.closedToast')); return; }
    haptic('select');
    press(i);
  };
  const close = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await room.api('POST', `/api/rooms/${m.roomId}/messages/${m.id}/poll/close`, {});
      haptic('ok');
    } catch (e) {
      haptic('bad');
      toast?.(errorText(e), 'bad');
    } finally { setBusy(false); }
  };
  return (
    <PollFace poll={poll} rows={rows} total={total} closed={closed} now={now} busy={busy} canVote={canVote} phone onVote={vote} onWho={() => { haptic('tap'); setWho(true); }}
      onClose={isAuthor && !closed && live && canPost ? () => { haptic('tap'); setAsking(true); } : null}>
      <ConfirmSheet open={asking && !closed} onClose={() => setAsking(false)} title={t('chat.poll.closeAsk')} note={t('chat.poll.closeNote')} confirm={t('chat.poll.close')} danger={false}
        onConfirm={async () => { await close(); setAsking(false); }} />
      <Sheet open={who} onClose={() => setWho(false)} title={t('chat.poll.whoPicked')}>
        <div className="poll-who-box"><PollVoters rows={rows} face={(u) => <Avatar id={u.id} name={u.name} size="sm" />} /></div>
      </Sheet>
    </PollFace>
  );
}

/**
 * 투표 만들기 시트(Mac PollDialog 와 같은 칸·같은 검사·같은 요청)
 * draft·post·cidOf·onPosted: AI 제안 미리보기(ActivityPreview)에서 열 때. 고치지 않고 올리면 미리보기와 같은 전송 번호라 두 번 올라가지 않아요.
 */
export function PollSheet({ open, room, roomId, draft = null, post = null, cidOf = null, onPosted = null, onClose }) {
  const { t } = useT();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multi, setMulti] = useState(false);
  const [deadline, setDeadline] = useState(''); // 마감 시각(없으면 빈 값)
  const [custom, setCustom] = useState(false); // 날짜·시간을 직접 선택
  const deadlineOn = custom || !!deadline;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false); // 올리는 동안 나가는 길을 꺼요(게임 설정 시트와 같음)
  const cid = useRef(null);
  const start = useRef(''); // 처음 연 모습(빈 시트, 또는 AI 초안을 채운 시트)
  useEffect(() => {
    if (!open) return;
    const o = draft?.options || [];
    const first = [draft?.question || '', o.length >= 2 ? o : [...o, ...Array(2 - o.length).fill('')], draft?.multi === true, !!draft?.closesAt && inputValue(draftDeadline(draft.closesAt))];
    start.current = JSON.stringify(first);
    cid.current = cidOf || cidKeeper();
    setQuestion(first[0]); setOptions(first[1]); setMulti(first[2]); setDeadline(first[3] || ''); setCustom(!!first[3] && !closeChoices().some((c) => inputValue(c.at) === first[3])); setError('');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = [question, options, multi, deadlineOn && deadline];
  const dirty = JSON.stringify(mine) !== start.current; // 쓴 내용(글뿐 아니라 스위치·마감도, Mac 과 같음)
  const closesAt = deadlineOn ? remindFromInput(deadline) : null;
  const poll = { question, options, multi, ...(closesAt ? { closesAt } : {}) };
  const setOption = (i, v) => { setOptions((list) => list.map((o, j) => (j === i ? v : o))); setError(''); };
  const same = sameOption(options);
  // 새 선택지를 더하면 그 칸으로 바로 옮겨 가고, 자판의 [다음]은 다음 칸(마지막이면 새 칸)으로 가요(DP-97)
  const list = useRef(null);
  const ask = useRef(null); // 질문 칸
  const added = useRef(false);
  useEffect(() => { if (added.current) { added.current = false; list.current?.querySelector('.poll-edit-option:last-of-type input')?.focus(); } }, [options.length]);
  const addOption = () => { added.current = true; setOptions([...options, '']); };
  const nextOption = (e, i) => {
    if (e.key !== 'Enter' || e.nativeEvent?.isComposing) return;
    e.preventDefault();
    if (i < options.length - 1) list.current?.querySelectorAll('.poll-edit-option input')[i + 1]?.focus();
    else if (options.length < POLL_OPTIONS_MAX && options[i].trim()) addOption();
    else e.currentTarget.blur();
  };
  const save = async () => {
    const gap = pollGap(question, options);
    if (gap != null) (gap < 0 ? ask.current : list.current?.querySelectorAll('input')[gap])?.focus();
    const problem = pollProblem(poll, { fresh: true }, t) || (deadlineOn && !closesAt ? t('core.poll.deadlineFuture') : '');
    if (problem) { setError(problem); return; }
    setError('');
    const content = dirty ? mine : 'draft';
    setBusy(true);
    try {
      const body = { kind: 'chat', body: '', poll, clientId: cid.current(content) };
      await (post ? post(body) : room.api('POST', `/api/rooms/${roomId}/messages`, body));
      haptic('ok');
      onPosted?.();
      if (!post) cardPosted(roomId);
      onClose();
    } catch (e) { cid.current.failed(content, e); setError(errorText(e)); throw e; } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} dirty={dirty} locked={busy} onClose={onClose} title={t('chat.poll.make')}>
      <div className="poll-form">
        <label className="field">
          <span className="field-label">{t('chat.poll.question')}</span>
          <input ref={ask} value={question} maxLength={POLL_QUESTION_MAX} placeholder={t('chat.poll.example')} onChange={(e) => { setQuestion(e.target.value); setError(''); }} />
        </label>
        <div className="field">
          <span className="field-label">{t('chat.poll.options')}</span>
          <div className="poll-edit-options" ref={list}>
            {options.map((o, i) => (
              <React.Fragment key={i}>
              <div className="poll-edit-option">
                <input aria-invalid={i === same || undefined} aria-label={t('chat.poll.optionN', { n: i + 1 })} value={o} maxLength={POLL_OPTION_MAX} placeholder={t('chat.poll.optionN', { n: i + 1 })} enterKeyHint={i === POLL_OPTIONS_MAX - 1 ? 'done' : 'next'}
                  onChange={(e) => setOption(i, e.target.value)} onKeyDown={(e) => nextOption(e, i)} />
                {options.length > 2 ? <button type="button" className="icon-btn" aria-label={t('chat.poll.removeOption', { n: i + 1 })} onClick={() => { haptic('tap'); setOptions(options.filter((_, j) => j !== i)); }}><Icon.Close size={16} /></button> : null}
              </div>
              {i === same ? <p className="poll-same" role="status">{t('chat.poll.sameAbove')}</p> : null}
              </React.Fragment>
            ))}
            {options.length < POLL_OPTIONS_MAX ? <button type="button" className="gs-add" onClick={() => { haptic('tap'); addOption(); }}><Icon.Plus size={14} />{t('chat.poll.addOption')}</button> : null}
          </div>
        </div>
        <Switch label={t('chat.poll.multiLabel')} checked={multi} onChange={setMulti} />
        <div className="field">
          <span className="field-label">{t('chat.poll.deadline')}</span>
          <CloseChips value={deadline} custom={custom} onPick={(v) => { haptic('select'); setCustom(false); setDeadline(v); setError(''); }}
            onCustom={() => { haptic('select'); setCustom(true); if (!deadline) setDeadline(inputValue(new Date(Date.now() + 86400000))); setError(''); }} />
          {custom ? <input type="datetime-local" aria-label={t('chat.poll.deadlineField')} value={deadline} min={inputValue(new Date())} onChange={(e) => { setDeadline(e.target.value); setError(''); }} /> : null}
        </div>
      </div>
      <SheetFooter>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="sheet-actions">
          <button type="button" className="btn text lg" disabled={busy} onClick={(e) => { haptic('tap'); askClose(e); }}>{t('common.cancel')}</button>
          <Busy className="btn primary lg" disabled={same >= 0} onClick={save}>{t('chat.poll.post')}</Busy>
        </div>
      </SheetFooter>
    </Sheet>
  );
}
