import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, Avatar, BusyButton, Icon, Menu, MenuItem, Seg, Toggle } from '../ui.jsx';
import TargetMenu from './TargetMenu.jsx';
import { MSG_LIMIT } from '../lib/format.js';
import { sentenceLines } from '../lib/lines.js';
import { toWire } from '../lib/listInput.js';
import { shareAttempt } from '../lib/shareAttempt.js';
import { shareLead } from '../lib/shareLead.js';
import { uncertainPost } from '../../electron/postReceipt.mjs';
import { roomKind } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';
import { roleLabel } from '../lib/stages.js';

// 방에 올리기 전에 내용을 고쳐 볼 수 있는 상자
// files: 이 답에서 내 AI 가 만들거나 고친 파일(고른 것만 글과 함께 방에 올림)
// keepEdits: 고친 글이 있어 본문 칸의 Esc 로 바로 닫지 않습니다(홈의 답변 공유 창). 채널 쪽 공유는 그대로 Esc 로 닫습니다.
const SHARE_FILES_MAX = 5;
// room: 보낼 방 또는 room.dm("채널에 공유"/"다이렉트 메시지에 공유", 모르면 종류 없는 말, core/roomTerms.mjs)
export default function ShareBox({ initial, mode, members = [], initialDecision = false, canDecideReply = false, replyQuestion = null, roomId, room = null, intentKey = '', files = [], onSubmit, onComplete, onCancel, recipientLabel = '', keepEdits = false, onEdit, onReviewLock, onBusyChange, onViewSent }) {
  const [attempt] = useState(() => shareAttempt(roomId, intentKey));
  // 다시 연 상자에는 공개하려던 편집본이 없습니다. 비공개 원문을 재전송 초안으로 채우지 않습니다.
  const [text, setText] = useState(() => attempt.pending ? '' : initial);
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
  // 채널에 그대로 공유할 때만: 긴 답은 전체와 앞부분 가운데 골라 올릴 수 있어요(올리기 전에 고칠 수 있음). 고친 글은 어느 쪽도 고른 것이 아니에요.
  const lead = useMemo(() => (mode === 'share' && !personal && !attempt.pending ? shareLead(initial) : ''), [mode, personal, attempt, initial]);
  const scope = text === initial ? 'full' : text === lead ? 'lead' : '';
  const pickScope = (value) => { const next = value === 'lead' ? lead : initial; setText(next); onEdit?.(next); };
  const tooLong = text.length > MSG_LIMIT; // 채널 공유도 같은 한도(파일을 다 올린 뒤에야 서버에서 거절되지 않게)
  useEffect(() => { onReviewLock?.(busy || uncertain || !!receipt); }, [busy, uncertain, receipt, onReviewLock]);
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

  async function submit(confirmDecision = false) {
    if (submitting.current || readOnly || tooLong || !text.trim() || (asking && !readyToAsk)) return;
    submitting.current = true;
    onBusyChange?.(true);
    setBusy(true); setError('');
    try {
      const uploaded = [];
      for (const path of chosenPaths) uploaded.push(await attempt.upload(path));
      const opts = { clientId: attempt.id, ...(uploaded.length ? { files: uploaded } : {}),
        ...(replying ? { replyQuestion, ...(confirmDecision === true && canDecideReply ? { confirmDecision: true } : {}) } : {}),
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
      if (attempt.pending && uncertainPost(e)) setUncertain(true);
      else attempt.remember(false);
      setError(e.message);
    } finally { submitting.current = false; setBusy(false); onBusyChange?.(false); }
  }

  async function check() {
    if (submitting.current) return;
    submitting.current = true;
    onBusyChange?.(true);
    setBusy(true);
    try {
      const message = await attempt.lookup();
      if (!attempt.active) return;
      if (message) { attempt.complete(message); setReceipt(message); }
      else setError(text.trim() ? t('chat.shareBox.notUp')
        : personal ? t('chat.shareBox.notSent') : t('chat.shareBox.notUpRetype', { kind }));
      setUncertain(false);
    } catch (e) {
      if (e.code === 'not_found') {
        setUncertain(false);
        setError(t('chat.shareBox.noReceipts', { kind }));
      } else if (e.code === 'post_unavailable') {
        attempt.complete(); setReceipt({ deleted:true });
      } else setError(e.message);
    } finally { submitting.current = false; setBusy(false); onBusyChange?.(false); }
  }

  if (receipt) return <div className="share-box">
    <b role="status">{receipt.deleted || receipt.locked ? t('chat.shareBox.handled') : receipt.kind === 'question' ? t('chat.shareBox.sentQuestion') : personal ? t('chat.shareBox.sentMessage') : t('chat.shareBox.sharedMessage', { kind })}</b>
    {receipt.body && <p className="share-received selectable">{receipt.body}</p>}
    {(receipt.targetName || receipt.meta?.targets?.length > 0) && <p className="hint">{t('chat.shareBox.owner')} · {receipt.meta?.targets?.map(person => person.name).join(', ') || receipt.targetName}</p>}
    {!!receipt.meta?.files?.length && <p className="hint">{t('chat.shareBox.attach')} · {receipt.meta.files.map(file => file.name).join(', ')}</p>}
    {onViewSent && receipt.id && !receipt.deleted && !receipt.locked && <button type="button" className="btn sm" onClick={() => onViewSent(receipt)}>{t('chat.shareBox.viewSent')}</button>}
    <button type="button" autoFocus className="btn sm" onClick={onCancel}>{t('common.close')}</button>
  </div>;
  return (
    <div className="share-box">
      <div className="share-head">{personal ? recipientLabel : replying ? t('chat.shareBox.replyDecision') : decision ? t('chat.shareBox.askDecision') : asking ? t('chat.soloShare.askOwner') : t('chat.shareBox.share', { kind })}
        <span>{sentenceLines(personal ? t('chat.shareBox.asYou') : replying ? t('chat.shareBox.replyDecisionHelp') : decision ? t('chat.shareBox.askDecisionHelp') : t('chat.shareBox.everyone', { kind }))}</span>
      </div>
      <AutoTextarea autoFocus list className="share-input" aria-label={asking ? t('chat.shareBox.ariaQuestion') : personal ? t('chat.shareBox.ariaContent') : t('chat.shareBox.ariaShare', { kind })} disabled={readOnly} value={text} min={64} max={240} onChange={e => { setText(e.target.value); onEdit?.(e.target.value); }}
        onKeyDown={(e) => { if (!busy && e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); if (!keepEdits) onCancel(); } }} />
      {lead && !asking && !replying && (
        <div className="share-opts">
          <Seg pill scratch value={scope} onChange={pickScope} aria-label={t('chat.shareBox.scope')}
            options={[{ value: 'full', label: t('chat.shareBox.scopeFull'), disabled: readOnly }, { value: 'lead', label: t('chat.shareBox.scopeLead'), disabled: readOnly }]} />
          <span className="hint">{t('chat.shareBox.scopeHint')}</span>
        </div>
      )}
      {asking && (
        <div className="share-opts">
          <button type="button" className="picker" aria-haspopup="menu" aria-expanded={!!anchor} disabled={readOnly} onClick={(e) => setAnchor(e.currentTarget)}>
            {picked.length ? <><Avatar id={picked[0].userId} name={picked[0].name} size="xs" /><span>{picked.map(m => m.name).join(', ')}</span></> : t('chat.shareBox.pickOwner')}
            <Icon.Down size={12} />
          </button>
          {!decision && <label className="bar-check"><Toggle checked={needsDecision} disabled={readOnly} onChange={setNeedsDecision} label={t('chat.turn.needsDecision')} /><span>{t('chat.turn.needsDecision')}</span></label>}
        </div>
      )}
      {files.length > 0 && (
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
      {uncertain && <p className="hint" role="status">{t('chat.shareBox.checkingPrev')}</p>}
      <div className="share-actions">
        <button className="btn text sm" disabled={busy} onClick={onCancel}>{t('common.cancel')}</button>
        {replying && canDecideReply && !uncertain && <button type="button" className="btn sm" disabled={busy || tooLong || !text.trim() || files.some(p => chosen[p.path]?.pending)} onClick={() => submit(false)}>{t('chat.shareBox.replyOnly')}</button>}
        {uncertain ? <BusyButton autoFocus className="btn primary sm" busy={busy} busyText={t('chat.shareBox.checking')} onClick={check}>{t('chat.shareBox.checkResult')}</BusyButton> :
        <BusyButton className="btn primary sm" busy={busy} busyText={asking || personal ? t('chat.feedback.sending') : t('chat.shareBox.sharing')} disabled={tooLong || !text.trim() || (asking && !readyToAsk) || files.some((p) => chosen[p.path]?.pending)} onClick={() => submit(replying && canDecideReply)}>{replying && canDecideReply ? t('chat.shareBox.finalizeReply') : replying ? t('chat.shareBox.replyDecision') : decision ? t('chat.shareBox.askDecision') : asking ? t('chat.shareBox.sendQuestion') : personal ? t('chat.shareBox.sendMessage') : t('chat.shareBox.share', { kind })}</BusyButton>}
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
