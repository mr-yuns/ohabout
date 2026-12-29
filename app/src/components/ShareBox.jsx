import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, Avatar, BusyButton, ErrorLine, Icon, LoadingText, Menu, MenuItem, Seg, Toggle, useEscDiscard } from '../ui.jsx';
import TargetMenu from './TargetMenu.jsx';
import { MSG_LIMIT, outcomeLabel } from '../lib/format.js';
import { QUICK_OUTCOMES } from '../lib/quickDecision.js';
import { sentenceLines } from '../lib/lines.js';
import { toWire } from '../lib/listInput.js';
import { shareAttempt, watchSent } from '../lib/shareAttempt.js';
import { shareLead } from '../lib/shareLead.js';
import { isModEnter } from '../lib/submitKey.js';
import { Markdown } from '../lib/markdown.jsx';
import { mentionNamesOf } from '../lib/mentionPick.js';
import { showsMentionAll } from '../lib/mentions.js';
import { uncertainPost } from '../../electron/postReceipt.mjs';
import { answerableQuestion, waitingQuestion } from '../../core/decisionRequest.mjs';
import { authorLabelIn } from '../../core/botName.mjs';
import { shownTargets } from '../../core/displayNames.mjs';
import { roomKind } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';
import { roleLabel } from '../lib/stages.js';

// 답할 질문: 왼쪽 선 인용, 네 줄까지 + 더 보기. 읽는 중·읽지 못함·그사이 바뀜도 이 자리에(폰 WorkspaceDecisionAction.jsx DecisionQuestion 과 같은 말·차례)
function ReplyQuestion({ question, names, me, failed, onRetry, onView }) {
  const { t } = useT();
  const body = useRef(null);
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => { const el = body.current; if (el) setLong(el.scrollHeight > el.clientHeight + 2); }, [question]);
  if (failed === 'gone') return <div className="share-gone" role="alert"><span>{t('chat.shareBox.questionChanged')}</span>{onView && <button type="button" className="link-btn" onClick={onView}>{t('chat.shareBox.viewInChannel')}</button>}</div>;
  if (failed) return <ErrorLine text={t('chat.shareBox.questionFailed')} onRetry={onRetry} />;
  if (!question) return <p className="hint"><LoadingText text={t('chat.shareBox.questionLoading')} /></p>;
  return (
    <blockquote className={`share-question${all ? ' all' : ''}`}>
      <div ref={body} className="share-question-text"><Markdown text={question.body} names={names} me={me} includeAll={showsMentionAll(question.meta)} /></div>
      {long && <button type="button" className="link-btn" aria-expanded={all} onClick={() => setAll((v) => !v)}>{t(all ? 'chat.shareBox.less' : 'chat.shareBox.more')}</button>}
    </blockquote>
  );
}

// 방에 올리기 전에 내용을 고쳐 볼 수 있는 상자
// files: 이 답에서 내 AI 가 만들거나 고친 파일(고른 것만 글과 함께 방에 올림)
// keepEdits: 고친 글이 있어 본문 칸의 Esc 로 바로 닫지 않습니다(홈의 답변 공유 창이 따로 물어요). 채널 쪽 공유는 고친 글이 있을 때만 Esc 가 먼저 물어요.
const SHARE_FILES_MAX = 5;
// 창 안의 공유(에이전트 답변 공유)의 글 칸 높이: 긴 답도 읽으며 고칠 수 있게
export const SHARE_MIN = 160;
export const SHARE_MAX = 360;
// recipientLabel 이 있으면 창 안의 상자: 받는 곳은 창이 보여 주므로 머리를 두지 않아요. askSwitch: 글 칸 아래 줄 맨 앞의 [질문으로 보내기] · askNote: 담당자 자리에 대신 보일 것
// room: 보낼 방 또는 room.dm("채널에 공유"/"다이렉트 메시지에 공유", 모르면 종류 없는 말, core/roomTerms.mjs)
// answer: 답하기에서 에이전트의 답 전체. 초안(initial)을 따로 쓰지 않았을 때 [에이전트 답 가져오기]로만 넣어요
export default function ShareBox({ initial, original = initial, answer = '', mode, members = [], initialDecision = false, canDecideReply = false, replyQuestion = null, meId = null, roomId, room = null, intentKey = '', files = [], onSubmit, onComplete, onCancel, recipientLabel = '', keepEdits = false, onEdit, onReviewLock, onBusyChange, onViewSent, askSwitch = null, askNote = null }) {
  const [attempt] = useState(() => shareAttempt(roomId, intentKey));
  // 다시 연 상자에는 공개하려던 편집본이 없습니다. 비공개 원문을 재전송 초안으로 채우지 않습니다.
  const [targets, setTargets] = useState(null);
  const [needsDecision, setNeedsDecision] = useState(initialDecision);
  const [anchor, setAnchor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(() => attempt.pending);
  const [receipt, setReceipt] = useState(null);
  const submitting = useRef(false);
  const readOnly = busy || uncertain;
  useEffect(() => () => attempt.dispose(), [attempt]);
  const { t } = useT();
  const kind = roomKind(room) || '';
  const decision = mode === 'decision';
  const replying = mode === 'reply' && !!replyQuestion;
  const asking = mode === 'question' || decision;
  const personal = !!recipientLabel;
  // 무엇에 답하는지: 원래 질문을 채널에서 다시 읽어 글 칸 위에 보여요. 질문을 보기 전에는 결정으로 남길 수 없어요(폰과 같은 규칙, 확정 시안 23).
  const [question, setQuestion] = useState(null);
  const [failed, setFailed] = useState(''); // '' · read 읽지 못함(열쇠를 기다리는 중도) · gone 그사이 고쳐지거나 닫힘(다시 읽어도 같음)
  const askedPeople = useMemo(() => (question ? shownTargets(question, t) : []), [question, t]);
  const questionNames = useMemo(() => [...new Set([...mentionNamesOf(members), ...askedPeople.map((x) => x.name)])], [members, askedPeople]); // 질문 글의 멘션을 대화처럼 칠할 이름(members 에는 내가 없어요)
  const turn = useRef(0);
  const readQuestion = () => {
    const mine = ++turn.current;
    return window.room.api('GET', `/api/rooms/${roomId}/messages/${replyQuestion.questionId}`).then(({ message }) => {
      if (mine !== turn.current) return;
      const about = { roomId, meId, review: replyQuestion };
      const ok = answerableQuestion(message, about);
      setQuestion(ok ? message : null); setFailed(ok ? '' : waitingQuestion(message, about) ? 'read' : 'gone');
    }, (e) => { if (mine === turn.current) setFailed(e?.status === 404 || e?.code === 'not_found' ? 'gone' : 'read'); });
  };
  useEffect(() => {
    if (!replying) return undefined;
    void readQuestion();
    return () => { turn.current += 1; };
  }, [replying, roomId, meId, replyQuestion?.questionId, replyQuestion?.questionRev]); // eslint-disable-line react-hooks/exhaustive-deps
  const [keep, setKeep] = useState(true); // 결정 목록에도 남길지: 물은 사람이 결정을 부탁했으므로 켜 두고 시작해요
  const decide = replying && canDecideReply && !!question && keep;
  const [outcome, setOutcome] = useState(''); // 결정으로 남길 때 고르는 판정(채널 질문 카드의 [동의][조건부 동의][반대]와 같은 셋). 고르기 전에는 보내지 않아요
  const undecided = decide && !outcome;
  const noQuestion = replying && (failed === 'gone' || (canDecideReply && !question && !failed));
  // 채널에 그대로 공유할 때만: 긴 답은 전체와 앞부분 가운데 골라 올릴 수 있어요(올리기 전에 고칠 수 있음).
  const lead = useMemo(() => (mode === 'share' && !personal && !attempt.pending ? shareLead(initial) : ''), [mode, personal, attempt, initial]);
  // 고친 글은 전체·앞부분마다 따로 들고 있어요. 다른 쪽을 눌러 봐도 고친 것이 사라지지 않고, 돌아오면 그대로 있어요(QA MA4c-14).
  const [first] = useState(() => (attempt.pending ? '' : initial));
  const [clean] = useState(() => (attempt.pending ? '' : original)); // 고치기 전 글: 이미 고친 글로 열렸어도(보낼 곳을 고르기 전에 고침) 되돌리면 묻지 않아요
  const [scope, setScope] = useState('full');
  const [drafts, setDrafts] = useState({ full: first, lead });
  const text = drafts[scope];
  const write = (next, at = scope) => { setDrafts((d) => ({ ...d, [at]: next })); onEdit?.(next); };
  const pickScope = (value) => { setScope(value); onEdit?.(drafts[value]); };
  const edited = drafts.full !== clean || drafts.lead !== lead;
  const tooLong = text.length > MSG_LIMIT; // 채널 공유도 같은 한도(파일을 다 올린 뒤에야 서버에서 거절되지 않게)
  useEffect(() => { onReviewLock?.(busy || uncertain || !!receipt, !!receipt); }, [busy, uncertain, receipt, onReviewLock]);
  // 응답을 받지 못했거나 보냈는지 모르는 채 다시 연 상자: 눌러 확인하게 하지 않고 올라갔는지 스스로 읽어 봐요(다시 보내지는 않아요, lib/shareAttempt.js watchSent).
  // [전송 결과 확인]은 기다리지 않고 지금 다시 읽는 단추예요(asked). 이때만 단추가 돌고, 닿지 못한 까닭도 보여요.
  const [asked, setAsked] = useState(0);
  const askedNow = useRef(false);
  const askEnd = () => { if (!askedNow.current) return false; askedNow.current = false; setBusy(false); onBusyChange?.(false); return true; };
  const checkNow = () => { if (askedNow.current) return; askedNow.current = true; onBusyChange?.(true); setBusy(true); setError(''); setAsked((n) => n + 1); };
  useEffect(() => {
    if (!uncertain) return undefined;
    return watchSent(attempt.lookup, {
      onWait: (lost) => { if (lost && askEnd()) setError(lost.message); },
      onEnd: (end) => {
        askEnd();
        if (!attempt.active) return;
        if (end.message) { attempt.complete(end.message); setReceipt(end.message); }
        else if (end.gone) { attempt.complete(); setReceipt({ deleted: true }); return; }
        else setError(end.error ? end.error.message : end.noReceipts ? t('chat.shareBox.noReceipts', { kind })
          : text.trim() ? t('chat.shareBox.notUp') : personal ? t('chat.shareBox.notSent') : t('chat.shareBox.notUpRetype', { kind }));
        setUncertain(false);
      },
    });
  }, [uncertain, asked]);
  const selectedIds = targets ?? (personal && members.length === 1 ? [members[0].userId] : []);
  const picked = members.filter(m => selectedIds.includes(m.userId) && !m.disabled);
  const readyToAsk = picked.length > 0 && picked.length === selectedIds.length;
  // 고른 파일: 경로 → { ok, warn } 또는 { error }. 고를 때 올릴 수 있는지와 비밀값처럼 보이는 내용을 먼저 봅니다.
  const [chosen, setChosen] = useState({});
  const chosenPaths = files.map((p) => p.path).filter((path) => chosen[path]?.ok).slice(0, SHARE_FILES_MAX);
  const taken = files.filter((p) => chosen[p.path]?.ok || chosen[p.path]?.pending).length; // 확인 중인 것도 셉니다(빨리 눌러 상한을 넘지 않게)
  async function toggle(path) {
    if (readOnly) return;
    if (chosen[path]?.ok) { attempt.remove(path); return setChosen(({ [path]: _, ...rest }) => rest); }
    if (chosen[path]?.pending) return undefined;
    setChosen((c) => ({ ...c, [path]: { pending: true } }));
    try {
      const r = await window.room.folderCheck(roomId, path);
      setChosen((c) => ({ ...c, [path]: { ok: true, warn: r.warn } }));
    } catch (e) {
      setChosen((c) => ({ ...c, [path]: { error: e.message } }));
    }
  }

  const [onEsc, discardAsk] = useEscDiscard(edited, onCancel);

  async function submit(confirmDecision = false) {
    if (submitting.current || readOnly || tooLong || noQuestion || undecided || !text.trim() || (asking && !readyToAsk)) return;
    submitting.current = true;
    onBusyChange?.(true);
    setBusy(true); setError('');
    try {
      const uploaded = [];
      for (const path of chosenPaths) uploaded.push(await attempt.upload(path));
      const opts = { clientId: attempt.id, ...(uploaded.length ? { files: uploaded } : {}),
        ...(replying ? { replyQuestion, ...(confirmDecision === true && canDecideReply ? { confirmDecision: true, outcome } : {}) } : {}),
        ...(asking ? { questionTo: picked[0].userId, ...(picked.length > 1 ? { targetUserIds: picked.map(m => m.userId) } : {}), needsDecision: decision || needsDecision, ...(decision ? { decisionKind: 'review' } : {}) } : {}) };
      attempt.remember(true);
      const result = await onSubmit(toWire(text).trim(), opts); // 글머리표 "• " 는 마크다운 "- " 로(lib/listInput.js)
      const sent = result?.messages?.[0];
      if (!sent) throw new Error(t('chat.shareBox.noResult'));
      if (!attempt.active) return;
      attempt.complete(sent);
      if (result.repeated) setReceipt(sent);
      else onComplete(opts, sent);
    } catch (e) {
      if (attempt.pending && uncertainPost(e)) { setUncertain(true); return; } // 무엇이 잘못됐는지보다 먼저 확인할 일 한 줄만 보여요
      attempt.remember(false);
      if (e.code !== 'cancelled') setError(e.message);
    } finally { submitting.current = false; setBusy(false); onBusyChange?.(false); }
  }

  if (receipt) return <div className="share-box">
    <b role="status">{receipt.deleted || receipt.locked ? t('chat.shareBox.handled') : receipt.kind === 'question' ? t('chat.shareBox.sentQuestion') : personal ? t('chat.shareBox.sentMessage') : t('chat.shareBox.sharedMessage', { kind })}</b>
    {receipt.body && <p className="share-received selectable">{receipt.body}</p>}
    {(receipt.targetName || receipt.meta?.targets?.length > 0) && <p className="hint">{t('chat.shareBox.owner')} · {shownTargets(receipt, t).map(person => person.name).join(', ')}</p>}
    {!!receipt.meta?.files?.length && <p className="hint">{t('chat.shareBox.attach')} · {receipt.meta.files.map(file => file.name).join(', ')}</p>}
    {onViewSent && receipt.id && !receipt.deleted && !receipt.locked && <button type="button" className="btn sm" onClick={() => onViewSent(receipt)}>{t('chat.shareBox.viewSent')}</button>}
    <button type="button" autoFocus className="btn sm" onClick={onCancel}>{t('common.close')}</button>
  </div>;
  const title = replying ? (question?.authorName ? t('chat.shareBox.replyTo', { name: authorLabelIn(question, members, t), bot: !!question.authorIsAi }) : t('chat.shareBox.replyDecision'))
    : decision ? t('chat.shareBox.askDecision') : asking ? t('chat.soloShare.askOwner') : t('chat.shareBox.share', { kind });
  const blank = uncertain && !text; // 보냈는지 모르는 채 다시 연 상자: 적은 글은 남기지 않아 확인하는 단추만 보여요
  const who = (
    <button type="button" className="picker" aria-haspopup="menu" aria-expanded={!!anchor} disabled={readOnly} onClick={(e) => setAnchor(e.currentTarget)}>
      {picked.length ? <><Avatar id={picked[0].userId} name={picked[0].name} size="xs" /><span>{picked.map(m => m.name).join(', ')}</span></> : t(decision ? 'chat.shareBox.pickPerson' : 'chat.shareBox.pickOwner')}
      <Icon.Down size={12} />
    </button>
  );
  return (
    <div className="share-box">
      {/* 제목 줄 오른쪽에 [전체 | 앞부분만], 설명은 제목 아래 한 줄(좁은 칸에서 둘이 한 줄을 나눠 쓰지 않게, DM-128) */}
      {!personal && <div className="share-head">
        <b>{title}</b>
        {lead && !asking && !replying && <Seg pill scratch value={scope} onChange={pickScope} aria-label={t('chat.shareBox.scope')}
          options={[{ value: 'full', label: t('chat.shareBox.scopeFull'), disabled: readOnly }, { value: 'lead', label: t('chat.shareBox.scopeLead'), disabled: readOnly }]} />}
        {!replying && !decision && <span>{t('chat.shareBox.everyone', { kind })}</span>}
      </div>}
      {replying && <ReplyQuestion question={question} names={questionNames} me={askedPeople.find((x) => x.userId === meId)?.name} failed={failed} onRetry={readQuestion} onView={onViewSent ? () => onViewSent({ id: replyQuestion.questionId }) : null} />}
      {decision && !blank && <div className="share-field"><span>{t('chat.shareBox.toWhom')}</span>{who}</div>}
      {decision && !blank && <div className="share-field"><span>{t('chat.shareBox.whatToDecide')}</span></div>}
      {replying && !blank && !readOnly && !text && !!answer.trim() && answer.length <= MSG_LIMIT && <div className="share-field"><span>{t('chat.shareBox.myReply')}</span><button type="button" className="link-btn" onClick={() => write(answer)}>{t('chat.shareBox.useAnswer')}</button></div>}
      {!blank && <AutoTextarea autoFocus list className="share-input" aria-label={decision ? t('chat.shareBox.whatToDecide') : replying ? t('chat.shareBox.myReply') : asking ? t('chat.shareBox.ariaQuestion') : personal ? t('chat.shareBox.ariaContent') : t('chat.shareBox.ariaShare', { kind })}
        placeholder={decision ? t('chat.shareBox.askPh') : replying ? t('chat.shareBox.replyPh') : undefined} disabled={readOnly} value={text} min={personal ? SHARE_MIN : 64} max={personal ? SHARE_MAX : 200} onChange={e => write(e.target.value)}
        onKeyDown={(e) => {
          if (isModEnter(e)) { e.preventDefault(); void submit(decide); } // 다른 확인 창과 같은 ⌘↵(QA MA4c-09)
          else if (busy || e.key !== 'Escape' || e.nativeEvent.isComposing) return;
          else if (keepEdits) e.stopPropagation();
          else onEsc(e);
        }} />}
      {discardAsk}
      {((asking && !decision) || askSwitch) && !blank && (
        <div className="share-opts">
          {askSwitch}
          {asking && (askNote || <>{who}
          <label className="bar-check"><Toggle checked={needsDecision} disabled={readOnly} onChange={setNeedsDecision} label={t('chat.turn.needsDecision')} /><span>{t('chat.turn.needsDecision')}</span></label></>)}
        </div>
      )}
      {files.length > 0 && !blank && (
        <div className="share-files">
          <span className="share-files-label">{t('chat.shareBox.files', { kind, max: SHARE_FILES_MAX })}</span>
          {files.map((p) => {
            const s = chosen[p.path];
            return (
              <div key={p.path} className="share-file">
                <label>
                  <input type="checkbox" checked={!!s?.ok} disabled={readOnly || !!s?.pending || (!s?.ok && taken >= SHARE_FILES_MAX)} onChange={() => toggle(p.path)} />
                  <Icon.Doc size={14} /><span className="file-name" title={p.path}>{p.file}</span>{p.created && <span className="mi-sub">{t('chat.shareBox.created')}</span>}
                </label>
                {(s?.warn || s?.error) && <p className={s.error ? 'error-text' : 'share-file-warn'}>{s.warn || s.error}</p>}
              </div>
            );
          })}
        </div>
      )}
      {tooLong && <p className="error-text" role="alert">{t('chat.shareBox.tooLong', { n: text.length, max: MSG_LIMIT, send: asking || personal })}</p>}
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      {uncertain && <p className="hint" role="alert">{t('chat.shareBox.unsure')}</p>}
      {replying && canDecideReply && !uncertain && failed !== 'gone' && (
        <div className="share-opts">
          <label className="bar-check"><Toggle checked={decide} disabled={!question || busy} onChange={setKeep} label={t('chat.shareBox.keepDecision')} /><span>{t('chat.shareBox.keepDecision')}</span></label>
          {failed && <span className="hint">{t('chat.shareBox.keepBlocked')}</span>}
        </div>
      )}
      {decide && !uncertain && (
        <div className="decision-actions answer-picks" role="group" aria-label={t('chat.msg.decision')}>
          {QUICK_OUTCOMES.map((o) => (
            <button key={o} type="button" className={`btn sm${outcome === o ? ' picked' : ''}`} aria-pressed={outcome === o} disabled={busy} onClick={() => setOutcome(o)}>{outcome === o ? <Icon.Check size={14} /> : null}{outcomeLabel(question.meta?.decisionKind || 'tech', o)}</button>
          ))}
        </div>
      )}
      <div className="share-actions">
        <button className="btn text sm" disabled={busy} onClick={onCancel}>{t('common.cancel')}</button>
        {uncertain ? <BusyButton autoFocus className="btn primary sm" busy={busy} busyText={t('chat.shareBox.checking')} onClick={checkNow}>{t('chat.shareBox.checkAgain')}</BusyButton> :
        <BusyButton className="btn primary sm" busy={busy} busyText={asking || replying || personal ? t('chat.feedback.sending') : t('chat.shareBox.sharing')} disabled={tooLong || noQuestion || undecided || !text.trim() || (asking && !readyToAsk) || files.some((p) => chosen[p.path]?.pending)} onClick={() => submit(decide)}>{replying || decision ? t('chat.shareBox.sendChannel') : asking ? t('chat.shareBox.sendQuestion') : personal ? t('chat.shareBox.sendMessage') : t('chat.shareBox.share', { kind })}</BusyButton>}
      </div>
      {anchor && personal && asking ? <TargetMenu anchor={anchor} others={members} targets={selectedIds} up={false}
        onPick={member => setTargets(selectedIds.includes(member.userId) ? selectedIds.filter(id => id !== member.userId) : [...selectedIds, member.userId])}
        onClose={() => setAnchor(null)} /> : anchor && (
        <Menu anchor={anchor} onClose={() => setAnchor(null)} width={220}>
          {members.length === 0 && <div className="menu-empty">{t('chat.shareBox.noMembers')}</div>}
          {members.map((m) => (
            <MenuItem key={m.userId} icon={<Avatar id={m.userId} name={m.name} size="sm" />} disabled={m.disabled} checked={selectedIds.includes(m.userId)} onClick={() => { setTargets([m.userId]); setAnchor(null); }}>
              {m.name}{m.role && <span className="mi-sub">{roleLabel(m.role, t)}</span>}
            </MenuItem>
          ))}
        </Menu>
      )}
    </div>
  );
}
