// 투표(#11): 입력칸의 "투표" 단추로 여는 만들기 창(PollDialog)과, 방 본문에 보이는 투표 카드(PollCard).
// 질문·선택지는 글과 함께 잠겨 올라가고(core/content.mjs), 서버는 선택지 수·마감 시각·누가 몇 번째를 골랐는지만 압니다.
import React, { useEffect, useRef, useState } from 'react';
import { Avatar, BusyButton, Confirm, Field, Icon, IconButton, Modal, Toggle } from '../ui.jsx';
import { POLL_OPTIONS_MAX, POLL_OPTION_MAX, POLL_QUESTION_MAX, pollIsClosed, pollProblem } from '../../core/poll.mjs';
import { cidKeeper } from '../lib/outbox.js';
import { cardPosted } from '../lib/postedCard.js';
import { closeChoices, draftDeadline, pollTally, sameOption } from '../lib/poll.js';
import { CloseChips, PollFace, PollVoters, useVote } from './PollParts.jsx';
import { inputValue, remindFromInput } from '../lib/reminders.js';
import WhenFields from './WhenFields.jsx';
import { useT } from '../lib/i18n.jsx';

// post·cidOf·onPosted: AI 제안 미리보기(ActivityPreview)의 [수정]에서 열 때 넘깁니다. 고치지 않고 올리면 미리보기와 같은 전송 번호라 두 번 올라가지 않아요.
export function PollDialog({ roomId, draft, post, cidOf, onPosted, onClose }) {
  const { t } = useT();
  const [question, setQuestion] = useState(draft?.question || '');
  // 초안(선택지가 아직 2개 미만)이면 빈 칸을 채워 적어도 두 칸을 보입니다.
  const [options, setOptions] = useState(() => { const o = draft?.options || []; return o.length >= 2 ? o : [...o, ...Array(2 - o.length).fill('')]; });
  const [multi, setMulti] = useState(draft?.multi === true);
  const [deadline, setDeadline] = useState(draft?.closesAt ? inputValue(draftDeadline(draft.closesAt)) : ''); // 마감 시각(없으면 빈 값)
  const [custom, setCustom] = useState(() => !!deadline && !closeChoices().some((c) => inputValue(c.at) === deadline)); // 날짜·시간을 직접 선택
  const deadlineOn = custom || !!deadline;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const closesAt = deadlineOn ? remindFromInput(deadline) : null;
  const poll = { question, options, multi, ...(closesAt ? { closesAt } : {}) };
  // 쓴 내용: 처음 연 모습(빈 창, 또는 AI 초안을 채운 창)에서 사용자가 바꾼 것이 있을 때만. AI 가 채운 질문만 있으면 바깥을 눌러 바로 닫습니다(초안은 대화의 카드에 남음).
  const mine = [question, options, multi, deadlineOn && deadline];
  const [start] = useState(() => JSON.stringify(mine));
  const dirty = JSON.stringify(mine) !== start;
  const setOption = (i, v) => { setOptions((list) => list.map((o, j) => (j === i ? v : o))); setError(''); };
  const same = sameOption(options);
  const [cid] = useState(() => cidOf || cidKeeper());
  // 새 선택지를 더하면 그 칸으로 바로 옮겨 가요
  const list = useRef(null);
  const added = useRef(false);
  useEffect(() => { if (added.current) { added.current = false; list.current?.querySelector('.poll-edit-option:last-of-type input')?.focus(); } }, [options.length]);
  const addOption = () => { added.current = true; setOptions([...options, '']); };
  // Enter: 다음 칸으로, 마지막 칸이면 새 칸
  const nextOption = (e, i) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (i < options.length - 1) list.current?.querySelectorAll('.poll-edit-option input')[i + 1]?.focus();
    else if (options.length < POLL_OPTIONS_MAX) addOption();
  };
  const problem = pollProblem(poll, { fresh: true }, t) || (deadlineOn && !closesAt ? t('core.poll.deadlineFuture') : ''); // 아직 올릴 수 없는 까닭: 꺼진 [투표 올리기]의 말풍선
  async function save() {
    const late = pollProblem(poll, { fresh: true }, t); // 창을 열어 둔 사이 마감이 지났을 수 있어요
    if (late) { setError(late); return; }
    setBusy(true);
    setError('');
    const content = dirty ? mine : 'draft';
    try {
      const payload = { kind: 'chat', body: '', poll, clientId: cid(content) };
      await (post ? post(payload) : window.room.api('POST', `/api/rooms/${roomId}/messages`, payload));
      onPosted?.();
      if (!post) cardPosted(roomId);
      onClose();
    } catch (e) {
      cid.failed(content, e);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={t('chat.poll.make')} lockOutside lockEscape={busy || dirty}
      onClose={() => { if (!busy) onClose(); }} foot={(cancel) => <>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn text" disabled={busy} onClick={cancel}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('chat.poll.posting')} disabled={!!problem} why={problem} onClick={save}>{t('chat.poll.post')}</BusyButton>
      </>}>
      <Field label={t('chat.poll.question')} htmlFor="poll-question">
        <input autoFocus id="poll-question" className="input" value={question} maxLength={POLL_QUESTION_MAX} disabled={busy} placeholder={t('chat.poll.example')} onChange={(e) => { setQuestion(e.target.value); setError(''); }} />
      </Field>
      <Field label={t('chat.poll.options')}>
        <div className="poll-edit-options" ref={list}>
          {options.map((o, i) => (
            <React.Fragment key={i}>
            <div className="poll-edit-option">
              <input className="input" aria-invalid={i === same || undefined} aria-label={t('chat.poll.optionN', { n: i + 1 })} value={o} maxLength={POLL_OPTION_MAX} disabled={busy} placeholder={t('chat.poll.optionN', { n: i + 1 })} onChange={(e) => setOption(i, e.target.value)}
                onKeyDown={(e) => nextOption(e, i)} />
              {options.length > 2 && <IconButton label={t('chat.poll.removeOption', { n: i + 1 })} title={t('chat.poll.remove')} disabled={busy} onClick={() => setOptions(options.filter((_, j) => j !== i))}><Icon.Close size={12} /></IconButton>}
            </div>
            {i === same && <p className="poll-same" role="status">{t('chat.poll.sameAbove')}</p>}
            </React.Fragment>
          ))}
          {options.length < POLL_OPTIONS_MAX && <button type="button" className="gs-add" disabled={busy} onClick={addOption}><Icon.Plus size={14} />{t('chat.poll.addOption')}</button>}
        </div>
      </Field>
      <div className="poll-edit-multi">
        <span>{t('chat.poll.multiLabel')}</span>
        <Toggle checked={multi} onChange={setMulti} label={t('chat.poll.multiLabel')} disabled={busy} />
      </div>
      <Field label={t('chat.poll.deadline')}>
        <CloseChips value={deadline} custom={custom} disabled={busy} onPick={(v) => { setCustom(false); setDeadline(v); setError(''); }}
          onCustom={() => { setCustom(true); if (!deadline) setDeadline(inputValue(new Date(Date.now() + 86400000))); setError(''); }} />
        {custom && <WhenFields value={deadline} now={new Date()} disabled={busy} onChange={(v) => { setDeadline(v); setError(''); }} />}
      </Field>
    </Modal>
  );
}

// preview: 아직 올리지 않은 AI 제안을 실제 카드 모양으로만 보여 줍니다(누를 수 없고 0표, 마감하기 없음. ActivityPreview.jsx).
export function PollCard({ m = {}, poll, ctx = {}, aside, preview = false }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [asking, setAsking] = useState(false); // [마감하기]는 한 번 물어요(다시 열 수 없음, MA3c-01)
  const [who, setWho] = useState(false); // 누가 선택했는지
  useEffect(() => {
    const remaining = Date.parse(poll.closesAt) - now;
    if (poll.closedAt || !Number.isFinite(remaining) || remaining <= 0) return undefined;
    const refresh = () => setNow(Date.now());
    const timer = setTimeout(refresh, Math.min(remaining, 60000));
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearTimeout(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [poll.closesAt, poll.closedAt, now]);
  const { votes, press } = useVote(poll, preview ? null : m.poll?.votes, ctx.user, async (choices) => {
    try { await window.room.api('POST', `/api/rooms/${m.roomId}/messages/${m.id}/poll`, { choices }); } catch (e) { ctx.onToast?.(e.message, null, 'error'); throw e; }
  });
  const { rows, total } = pollTally(poll, votes, ctx.user?.id);
  const closed = pollIsClosed(poll, now);
  const live = !preview && Number.isSafeInteger(m.id) && !m.pending;
  const canVote = ctx.canPost && !closed && live;
  const isAuthor = !preview && m.authorId === ctx.user?.id;
  const vote = (i) => {
    if (pollIsClosed(poll)) { setNow(Date.now()); ctx.onToast?.(t('chat.poll.closedToast')); return; }
    press(i);
  };
  async function close() {
    if (busy) return;
    setBusy(true);
    try {
      await window.room.api('POST', `/api/rooms/${m.roomId}/messages/${m.id}/poll/close`, {});
    } catch (e) {
      ctx.onToast?.(e.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }
  const card = (
    <PollFace poll={poll} rows={rows} total={total} closed={closed} now={now} busy={busy} canVote={canVote} preview={preview} onVote={vote} onWho={() => setWho(true)}
      onClose={isAuthor && !closed && live && ctx.canPost ? () => setAsking(true) : null}>
      {asking && !closed && <Confirm title={`${t('chat.poll.closeAsk')}\n${t('chat.poll.closeNote')}`} confirmLabel={t('chat.poll.close')} danger={false} onClose={() => setAsking(false)}
        onConfirm={async () => { await close(); setAsking(false); }} />}
      {who && <Modal title={t('chat.poll.whoPicked')} desc={poll.question} size="sm" onClose={() => setWho(false)}>
        <PollVoters rows={rows} face={(u) => <Avatar id={u.id} name={u.name} size="xs" />} />
      </Modal>}
    </PollFace>
  );
  return aside ? <div className="mine-line">{aside}{card}</div> : card;
}
