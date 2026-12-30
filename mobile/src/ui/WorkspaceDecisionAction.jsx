// 작업 공간의 답으로 채널에 할 일 둘(확정 시안 23): 받은 질문에 답하기(decisionReview 가 있는 답) · 동료에게 결정 부탁하기(그 밖의 답). 말과 할 수 있는 일은 Mac(ShareBox.jsx)과 같아요.
//   답하기: 누가 물었는지(제목)와 질문이 맨 위에 보이고, 그 아래 에이전트가 쓴 초안을 고쳐 보내요. 글 끝에 [결정 목록에도 남기기] 스위치와 [채널에 보내기]가 있어요.
//     단추를 화면 아래에 붙여 두지 않아서, 글을 끝까지 내려야 단추가 나와요(PA4-19 를 잠그지 않고 지키는 방법). 질문을 읽지 못하면 결정으로 남길 수 없어요.
//   부탁하기: 얼굴 줄에서 한 사람을 선택하고 글 끝의 [채널에 보내기]를 눌러요.
//   보냈는지 모를 때는 같은 시트에서 [다시 확인]을 먼저 누르게 하고, 적은 글과 고른 사람은 그대로 둬요.
import React, { useEffect, useRef, useState } from 'react';
import { authorLabelOf } from '@core/botName.mjs';
import { shownTargets } from '@core/displayNames.mjs';
import { decisionReplyDraft, decisionRequestDraft } from '@core/decisionRequest.mjs';
import { outcomeLabel } from '@app/lib/format.js';
import { QUICK_OUTCOMES } from '@app/lib/quickDecision.js';
import { useT } from '@app/lib/i18n.jsx';
import { shareAttempt, watchSent } from '@app/lib/shareAttempt.js';
import { keepPeople } from '@app/lib/profiles.js';
import { uncertainPost } from '../../../app/electron/postReceipt.mjs';
import { AutoTextarea, Avatar, Busy, ErrorLine, FailRow, Icon, LoadingLine, Sheet, Switch, errorText, haptic } from './parts.jsx';
import { Fence } from './Fence.jsx';
import { QuestionText } from './QuestionText.jsx';
import { SearchField } from './tabParts.jsx';
import { askedNameOf, decisionRecipients, postWorkspaceDecision, readDecisionQuestion } from './workspaceDecision.js';
import './workspaceDecision.css';

const TEXT_MAX = 20000;
const FACES = 8; // 얼굴 줄에 보일 사람 수. 더 있으면 끝의 [모두 보기]로 목록을 펼쳐요
const wholeText = () => Infinity; // 답이 칸 안에 가려지지 않게 글 길이만큼 늘려요(굴리는 것은 시트 하나)

export function WorkspaceDecisionAction({ room, roomId, entry, me, toast, onView }) {
  const { t } = useT();
  const review = entry.decisionReview;
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(null);
  if (sent) return <button type="button" className="ai-act" onClick={() => { haptic('tap'); onView?.(review?.questionId || sent.id); }}><Icon.Check size={16} />{t('mobile.wsScreen.viewInChannel')}</button>;
  return <>
    <button type="button" className="ai-act" onClick={() => { haptic('tap'); setOpen(true); }}>{review ? <Icon.Reply size={16} /> : <Icon.Question size={16} />}{t(review ? 'chat.shareBox.replyDecision' : 'chat.shareBox.askDecision')}</button>
    {open ? <DecisionSheet room={room} roomId={roomId} entry={entry} me={me} onClose={() => setOpen(false)} onView={onView} onSent={(message, decided) => {
      setSent(message); setOpen(false); toast?.(t(decided ? 'chat.shareBox.decisionRecorded' : review ? 'chat.shareBox.replySent' : 'chat.shareBox.askSent'));
    }} /> : null}
  </>;
}

/**
 * 답할 질문: 왼쪽 선 인용, 네 줄까지 + 더 보기. 읽는 중·읽지 못함도 이 자리에(질문이 없는 것처럼 보이지 않게).
 * issue: 읽지 못한 오류 · gone: 그사이 고쳐지거나 닫혀 이 답을 보낼 수 없음(다시 읽어도 같아서 채널로 가는 단추를 둬요)
 */
export function DecisionQuestion({ question, me = '', issue = null, gone = false, onRetry, onView = null }) {
  const { t } = useT();
  if (gone) return <div className="wd-gone" role="alert"><p>{t('chat.shareBox.questionChanged')}</p>{onView ? <button type="button" className="link-btn" onClick={onView}>{t('mobile.wsScreen.viewInChannel')}</button> : null}</div>;
  if (!question) return issue ? <FailRow error={issue} text={t('mobile.wsScreen.questionFailed')} onRetry={onRetry} /> : <p className="wd-note" role="status"><LoadingLine active text={t('chat.shareBox.questionLoading')} /></p>;
  return <blockquote className="wd-question"><Fence where="decision-question" id={question.id}>{() => <QuestionText m={question} names={shownTargets(question, t).map((x) => x.name)} me={me} />}</Fence></blockquote>;
}

/** 누구에게: 얼굴 줄(가로로 밀어요). 선택한 사람은 파란 테와 굵은 이름. 사람이 많으면 [모두 보기]가 이 자리에 찾는 칸과 목록을 펼쳐요. */
export function PersonStrip({ people, value, onPick, disabled = false }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const pick = (p) => { haptic('select'); onPick(String(p.userId)); setAll(false); setQ(''); };
  if (all) {
    const find = q.trim().toLowerCase();
    const found = find ? people.filter((p) => `${p.name} ${p.title || ''}`.toLowerCase().includes(find)) : people;
    return (
      <div className="wd-all">
        <SearchField value={q} onChange={setQ} label={t('mobile.wsScreen.findPerson')} />
        {found.length ? (
          <ul className="rows sheet-people">
            {found.map((p) => (
              <li key={p.userId}>
                <button type="button" className="sheet-person" aria-pressed={String(p.userId) === value} onClick={() => pick(p)}>
                  <Avatar id={p.userId} name={p.name} tone={p.tone} photoV={p.photoV} size="md" />
                  <span className="sheet-person-text"><span className="sheet-person-name">{p.name}</span></span>
                  {String(p.userId) === value ? <Icon.Check size={18} className="choice-mark" /> : null}
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="wd-note" role="status">{t('mobile.wsScreen.noPerson')}</p>}
      </div>
    );
  }
  const many = people.length > FACES;
  // 목록에서 선택한 사람이 줄 밖에 있으면 맨 앞에 보여요
  const picked = many && value ? people.find((p) => String(p.userId) === value) : null;
  const first = people.slice(0, many ? FACES - 1 : FACES);
  const shown = picked && !first.includes(picked) ? [picked, ...first.slice(0, -1)] : first;
  return (
    <div className="wd-people" role="group" aria-labelledby="wd-to">
      {shown.map((p) => (
        <button key={p.userId} type="button" aria-pressed={String(p.userId) === value} disabled={disabled} onClick={() => pick(p)}>
          <Avatar id={p.userId} name={p.name} tone={p.tone} photoV={p.photoV} size="lg" /><span>{p.name}</span>
        </button>
      ))}
      {many ? <button type="button" className="wd-more" disabled={disabled} onClick={() => { haptic('tap'); setAll(true); }}><i aria-hidden="true"><Icon.More size={20} /></i><span>{t('mobile.wsScreen.allPeople')}</span></button> : null}
    </div>
  );
}

function DecisionSheet({ room, roomId, entry, me, onClose, onSent, onView }) {
  const { t } = useT();
  const review = entry.decisionReview;
  const [epoch] = useState(room.epoch);
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const canDecideReply = !!review && !!me.features?.decisionReplyOutcome;
  const [attempt] = useState(() => shareAttempt(roomId, `workspace-decision:${room.serverUrl}:${me.id}:${roomId}:${entry.id}`, room));
  const [text, setText] = useState(() => attempt.pending || entry.cut ? '' : (review ? decisionReplyDraft : decisionRequestDraft)(entry.text));
  const [people, setPeople] = useState(null);
  const [peopleFailed, setPeopleFailed] = useState(false);
  const [to, setTo] = useState('');
  const [sending, setSending] = useState(false);
  const [issue, setIssue] = useState('');
  const [uncertain, setUncertain] = useState(attempt.pending);
  const readPeople = () => room.api('GET', `/api/rooms/${roomId}`).then(keepPeople).then(({ members }) => {
    if (alive.current) { setPeople(decisionRecipients(members, me.id)); setPeopleFailed(null); }
  }, (e) => { if (alive.current) setPeopleFailed(e || true); });
  useEffect(() => { if (!review) void readPeople(); }, [room, roomId, me.id, review]); // eslint-disable-line react-hooks/exhaustive-deps
  // 무엇에 답하는지: 원래 질문을 채널에서 다시 읽어 맨 위에 보여요. 질문을 보기 전에는 결정으로 남길 수 없어요(PA4-19).
  const [question, setQuestion] = useState(null);
  const [failed, setFailed] = useState(null); // null · 'gone' 그사이 바뀜 · 그 밖에는 읽지 못한 오류(다시 읽어도 같은 것이면 ↻ 없이 까닭만)
  const turn = useRef(0);
  const readQuestion = () => {
    const mine = ++turn.current;
    return readDecisionQuestion({ room, roomId, meId: me.id, review, t })
      .then((q) => { if (mine === turn.current) { setQuestion(q); setFailed(null); } }, (e) => { if (mine === turn.current) setFailed(e?.code === 'question_changed' ? 'gone' : e || true); });
  };
  useEffect(() => {
    if (!review) return undefined;
    void readQuestion();
    return () => { turn.current += 1; };
  }, [room, roomId, me.id, review?.questionId, review?.questionRev]); // eslint-disable-line react-hooks/exhaustive-deps
  // 결정으로도 남길지: 물은 사람이 결정을 부탁했으므로 켜 두고 시작해요. 질문을 읽지 못했으면 켤 수 없어요
  const [keep, setKeep] = useState(true);
  const decide = canDecideReply && !!question && keep;
  const [outcome, setOutcome] = useState(''); // 결정으로 남길 때 고르는 판정(채널 질문 카드와 같은 셋). 고르기 전에는 보내지 않아요
  // 보냈는지 모르면 눌러 확인하게 하지 않고 스스로 읽어 봐요(다시 보내지는 않아요, Mac 의 ShareBox 와 같음). 단추는 기다리지 않고 지금 다시 읽어요.
  const [asked, setAsked] = useState(0);
  const askDone = useRef(null);
  const checkNow = () => new Promise((done) => { askDone.current = done; setIssue(''); setAsked((n) => n + 1); });
  useEffect(() => {
    if (!uncertain) return undefined;
    const answered = () => { const done = askDone.current; askDone.current = null; done?.(); return !!done; };
    const stop = watchSent(attempt.lookup, {
      onWait: (lost) => { if (lost && answered() && room.epoch === epoch) setIssue(errorText(lost)); },
      onEnd: (end) => {
        answered();
        if (room.epoch !== epoch) return;
        if (end.message) { attempt.complete(end.message); onSent(end.message); return; }
        attempt.remember(false); setUncertain(false); // 다시 보내는 것은 사람이 눌러요
        setIssue(end.missing ? t(text.trim() ? 'chat.shareBox.notUp' : 'chat.shareBox.notSent') : errorText(end.error || end.why));
      },
    });
    return () => { stop(); answered(); };
  }, [uncertain, asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async (confirmDecision = false) => {
    if (room.epoch !== epoch || busy.current) return;
    busy.current = true;
    setSending(true); setIssue('');
    try {
      const message = await postWorkspaceDecision({ room, roomId, meId: me.id, epoch, review, confirmDecision: canDecideReply && confirmDecision === true, outcome, recipient: Number(to), text, clientId: attempt.id, t, beforeSend: () => attempt.remember(true) });
      if (!message?.id) throw new Error(t('mobile.wsScreen.checkSent'));
      if (room.epoch !== epoch) return;
      attempt.complete(message); onSent(message, confirmDecision === true);
    } catch (e) {
      if (room.epoch !== epoch) return;
      if (attempt.pending && uncertainPost(e)) { setUncertain(true); return; } // 무엇이 잘못됐는지보다 먼저 확인할 일 한 줄만 보여요
      attempt.remember(false); setUncertain(false);
      if (e?.code === 'question_changed') { setQuestion(null); setFailed('gone'); } else setIssue(errorText(e));
    } finally { busy.current = false; setSending(false); }
  };
  const title = review ? (question?.authorName ? t('chat.shareBox.replyTo', { name: authorLabelOf(question, null, t), bot: !!question.authorIsAi }) : t('chat.shareBox.replyDecision')) : t('chat.shareBox.askDecision');
  const bad = !text.trim() || text.length > TEXT_MAX;
  const locked = sending || uncertain;
  const blank = uncertain && !text; // 앱을 다시 연 뒤: 적은 글은 남기지 않아 확인하는 단추만 보여요
  const take = !entry.cut && !locked && !text; // 비어 있으면 에이전트의 답을 가져올 수 있어요
  const cannot = sending || bad || (decide && !outcome) || (review ? failed === 'gone' || (canDecideReply && !question && !failed) : !to);
  return <Sheet open onClose={() => { if (!sending) onClose(); }} title={title}>
    <div className="wd-form">
      {review ? <DecisionQuestion question={question} me={askedNameOf(question, me)} issue={failed === 'gone' ? null : failed} gone={failed === 'gone'} onRetry={readQuestion} onView={onView ? () => { onClose(); onView(review.questionId); } : null} /> : blank ? null : (
        <div className="wd-field">
          <h3 id="wd-to">{t('chat.shareBox.toWhom')}</h3>
          {people ? people.length ? <PersonStrip people={people} value={to} onPick={setTo} disabled={locked} /> : <p className="wd-note">{t('mobile.wsScreen.noRecipient')}</p>
            : peopleFailed ? <FailRow error={peopleFailed} text={t('mobile.wsScreen.peopleFailed')} onRetry={readPeople} /> : <p className="wd-note" role="status"><LoadingLine active text={t('common.loading')} /></p>}
        </div>
      )}
      {blank ? null : <div className="wd-field">
        <div className={review && !take ? 'sr-only' : 'wd-label'}><h3 id="wd-text">{t(review ? 'chat.shareBox.myReply' : 'chat.shareBox.whatToDecide')}</h3>
          {take ? <button type="button" className="link-btn" disabled={entry.text.length > TEXT_MAX} onClick={() => setText(entry.text)}>{t('chat.shareBox.useAnswer')}</button>
            : !review && !entry.cut && !locked ? <button type="button" className="link-btn" onClick={() => setText('')}>{t('chat.shareBox.clear')}</button> : null}
        </div>
        <AutoTextarea rows={review ? 3 : 4} max={wholeText} value={text} maxLength={TEXT_MAX} disabled={locked} aria-labelledby="wd-text" placeholder={t(review ? 'chat.shareBox.replyPh' : 'chat.shareBox.askPh')} onChange={(ev) => setText(ev.target.value)} />
      </div>}
      {/* 글 끝: 스위치 하나와 단추 하나(스레드 답을 채널에도 보내는 다른 메신저와 같은 모양) */}
      {canDecideReply && !uncertain && failed !== 'gone' ? <Switch label={t('chat.shareBox.keepDecision')} hint={failed ? t('chat.shareBox.keepBlocked') : ''} checked={decide} disabled={!question || sending} onChange={setKeep} /> : null}
      {decide && !uncertain ? (
        <div className="decide-btns" role="group" aria-label={t('chat.msg.decision')}>
          {QUICK_OUTCOMES.map((o) => <button key={o} type="button" className="btn decide-btn" aria-pressed={outcome === o} disabled={sending} onClick={() => { haptic('select'); setOutcome(o); }}><span>{outcomeLabel(question.meta?.decisionKind || 'tech', o)}</span></button>)}
        </div>
      ) : null}
      {uncertain && !issue ? <p className="wd-note" role="alert">{t('chat.shareBox.unsure')}</p> : issue ? <ErrorLine text={issue} /> : null}
      {uncertain ? <Busy className="btn lg wide primary" onClick={checkNow}>{t('chat.shareBox.checkAgain')}</Busy>
        : <Busy className="btn lg wide primary" disabled={cannot} onClick={() => send(decide)}>{t('chat.shareBox.sendChannel')}</Busy>}
    </div>
  </Sheet>;
}
