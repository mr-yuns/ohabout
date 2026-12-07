// 투표(#11): 입력칸의 "투표" 단추로 여는 만들기 창(PollDialog)과, 방 본문에 보이는 투표 카드(PollCard).
// 질문·선택지는 글과 함께 잠겨 올라가고(core/content.mjs), 서버는 선택지 수·마감 시각·누가 몇 번째를 골랐는지만 압니다.
import React, { useEffect, useState } from 'react';
import { BusyButton, Field, Icon, IconButton, Modal, Toggle } from '../ui.jsx';
import { POLL_OPTIONS_MAX, POLL_OPTION_MAX, POLL_QUESTION_MAX, pollIsClosed, pollProblem } from '../../core/poll.mjs';
import { newCid } from '../lib/outbox.js';
import { nextChoices, pollTally } from '../lib/poll.js';
import { inputValue, remindFromInput } from '../lib/reminders.js';
import { roomWord } from '../../core/roomTerms.mjs';

// post·clientId·onPosted: AI 제안 미리보기(ActivityPreview)의 [수정]에서 열 때 넘깁니다. 같은 전송 번호로 올려 미리보기와 두 번 올라가지 않게 합니다.
// dm: 올릴 방의 종류(room.dm): 설명의 "채널 구성원"/"다이렉트 메시지 구성원"(core/roomTerms.mjs)
export function PollDialog({ roomId, dm = null, draft, post, clientId, onPosted, onClose, onToast }) {
  const [question, setQuestion] = useState(draft?.question || '');
  // 초안(선택지가 아직 2개 미만)이면 빈 칸을 채워 적어도 두 칸을 보입니다.
  const [options, setOptions] = useState(() => { const o = draft?.options || []; return o.length >= 2 ? o : [...o, ...Array(2 - o.length).fill('')]; });
  const [multi, setMulti] = useState(draft?.multi === true);
  const [deadlineOn, setDeadlineOn] = useState(!!draft?.closesAt);
  const [deadline, setDeadline] = useState(draft?.closesAt ? inputValue(new Date(draft.closesAt)) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const closesAt = deadlineOn ? remindFromInput(deadline) : null;
  const poll = { question, options, multi, ...(closesAt ? { closesAt } : {}) };
  const filled = options.filter((o) => o.trim()).length;
  // 쓴 내용: 처음 연 모습(빈 창, 또는 AI 초안을 채운 창)에서 사용자가 바꾼 것이 있을 때만. AI 가 채운 질문만 있으면 바깥을 눌러 바로 닫습니다(초안은 대화의 카드에 남음).
  const [start] = useState(() => JSON.stringify([question, options, multi, deadlineOn]));
  const dirty = JSON.stringify([question, options, multi, deadlineOn]) !== start;
  const setOption = (i, v) => setOptions((list) => list.map((o, j) => (j === i ? v : o)));
  async function save() {
    if (deadlineOn && !closesAt) { setError('마감 날짜와 시간을 지금보다 뒤로 정해 주세요.'); return; }
    const problem = pollProblem(poll, { fresh: true });
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError('');
    try {
      const payload = { kind: 'chat', body: '', poll, clientId: clientId || newCid() };
      await (post ? post(payload) : window.room.api('POST', `/api/rooms/${roomId}/messages`, payload));
      onPosted?.();
      onToast?.('투표를 올렸어요.');
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="투표 만들기" desc={`질문과 선택지는 ${roomWord(dm)} 구성원만 볼 수 있어요.`} lockOutside lockEscape={busy || dirty}
      onClose={() => { if (!busy) onClose(); }} foot={<>
        <button className="btn text" disabled={busy} onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="올리는 중" disabled={!question.trim() || filled < 2} onClick={save}>투표 올리기</BusyButton>
      </>}>
      <Field label="질문" htmlFor="poll-question">
        <input autoFocus id="poll-question" className="input" value={question} maxLength={POLL_QUESTION_MAX} disabled={busy} placeholder="예: 점심 뭐 먹을까요?" onChange={(e) => setQuestion(e.target.value)} />
      </Field>
      <Field label="선택지">
        <div className="poll-edit-options">
          {options.map((o, i) => (
            <div key={i} className="poll-edit-option">
              <input className="input" aria-label={`선택지 ${i + 1}`} value={o} maxLength={POLL_OPTION_MAX} disabled={busy} placeholder={`선택지 ${i + 1}`} onChange={(e) => setOption(i, e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && i === options.length - 1 && options.length < POLL_OPTIONS_MAX) { e.preventDefault(); setOptions([...options, '']); } }} />
              {options.length > 2 && <IconButton label={`선택지 ${i + 1} 빼기`} title="빼기" disabled={busy} onClick={() => setOptions(options.filter((_, j) => j !== i))}><Icon.Close size={12} /></IconButton>}
            </div>
          ))}
          {options.length < POLL_OPTIONS_MAX && <button type="button" className="link-btn" disabled={busy} onClick={() => setOptions([...options, ''])}><Icon.Plus size={14} />선택지 추가</button>}
        </div>
      </Field>
      <div className="poll-edit-multi">
        <span id="poll-multi-label">여러 개 선택할 수 있게</span>
        <Toggle checked={multi} onChange={setMulti} label="여러 개 선택할 수 있게" disabled={busy} />
      </div>
      <div className="poll-edit-multi">
        <span>마감 시간 정하기</span>
        <Toggle checked={deadlineOn} onChange={(on) => {
          setDeadlineOn(on);
          if (on && !deadline) setDeadline(inputValue(new Date(Date.now() + 86400000)));
          setError('');
        }} label="마감 시간 정하기" disabled={busy} />
      </div>
      {deadlineOn && <Field label="마감 날짜·시간" htmlFor="poll-deadline" hint="지정한 시간이 되면 자동으로 마감돼요.">
        <input id="poll-deadline" type="datetime-local" className="input" value={deadline} min={inputValue(new Date())} disabled={busy} onChange={(e) => { setDeadline(e.target.value); setError(''); }} />
      </Field>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

// preview: 아직 올리지 않은 AI 제안을 실제 카드 모양으로만 보여 줍니다(누를 수 없고 0표, 마감하기 없음. ActivityPreview.jsx).
export function PollCard({ m = {}, poll, ctx = {}, aside, preview = false }) {
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const remaining = Date.parse(poll.closesAt) - now;
    if (poll.closedAt || !Number.isFinite(remaining) || remaining <= 0) return undefined;
    const refresh = () => setNow(Date.now());
    const timer = setTimeout(refresh, Math.min(remaining, 60000));
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearTimeout(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [poll.closesAt, poll.closedAt, now]);
  const { rows, total, mine } = pollTally(poll, preview ? [] : m.poll?.votes, ctx.user?.id);
  const closed = pollIsClosed(poll, now);
  const live = !preview && Number.isSafeInteger(m.id) && !m.pending;
  const canVote = ctx.canPost && !closed && live;
  const isAuthor = !preview && m.authorId === ctx.user?.id;
  async function call(path, body, done) {
    if (busy) return;
    if (path === 'poll' && pollIsClosed(poll)) { setNow(Date.now()); ctx.onToast?.('마감된 투표예요.'); return; }
    setBusy(true);
    try {
      await window.room.api('POST', `/api/rooms/${m.roomId}/messages/${m.id}/${path}`, body);
      if (done) ctx.onToast?.(done);
    } catch (e) {
      ctx.onToast?.(e.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }
  const card = (
    <div className={`poll-card${closed ? ' closed' : ''}${preview ? ' preview' : ''}`} aria-busy={busy || undefined}>
      <div className="poll-head"><span className="poll-badge">투표</span>{poll.multi && <span className="poll-note">여러 개 선택</span>}{closed && <span className="poll-note">마감</span>}</div>
      <div className="poll-question selectable">{poll.question}</div>
      {poll.closesAt && <div className="poll-deadline"><Icon.Clock size={12} /><time dateTime={poll.closesAt}>{new Date(poll.closesAt).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })} 마감</time></div>}
      <div className="poll-options" role="group" aria-label={poll.question}>
        {rows.map((r) => (
          <button key={r.i} type="button" className={`poll-option${r.mine ? ' mine' : ''}${closed && r.top ? ' top' : ''}`}
            aria-pressed={r.mine} disabled={!canVote || busy}
            title={r.users.length ? r.users.map((u) => u.name).join(', ') : undefined}
            onClick={() => call('poll', { choices: nextChoices(poll, mine, r.i) })}>
            <span className="poll-bar" style={{ width: `${r.pct}%` }} aria-hidden="true" />
            <span className="poll-mark" aria-hidden="true">{r.mine ? <Icon.Check size={12} /> : null}</span>
            <span className="poll-label">{r.label}</span>
            {/* 미리보기(아직 올리지 않은 초안)에는 표 수를 그리지 않습니다(결과처럼 읽히지 않게). */}
            {!preview && <span className="poll-count">{r.count}</span>}
          </button>
        ))}
      </div>
      <div className="poll-foot">
        <span>{preview ? (closed ? '마감 시각이 지났어요. 수정해서 올려 주세요.' : '올리면 구성원이 투표할 수 있어요') : total ? `${total}명 참여` : '아직 참여한 사람이 없어요'}</span>
        <span className="grow" />
        {isAuthor && !closed && live && ctx.canPost && <button type="button" className="link-btn" disabled={busy} onClick={() => call('poll/close', {}, '투표를 마감했어요.')}>마감하기</button>}
      </div>
    </div>
  );
  return aside ? <div className="mine-line">{aside}{card}</div> : card;
}
