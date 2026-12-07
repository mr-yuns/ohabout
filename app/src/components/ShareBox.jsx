import React, { useEffect, useRef, useState } from 'react';
import { AutoTextarea, Avatar, BusyButton, Icon, Menu, MenuItem, Toggle } from '../ui.jsx';
import TargetMenu from './TargetMenu.jsx';
import { MSG_LIMIT } from '../lib/format.js';
import { sentenceLines } from '../lib/lines.js';
import { toWire } from '../lib/listInput.js';
import { shareAttempt } from '../lib/shareAttempt.js';
import { uncertainPost } from '../../electron/postReceipt.mjs';
import { roomWord, shareLabel } from '../../core/roomTerms.mjs';

// 방에 올리기 전에 내용을 고쳐 볼 수 있는 상자
// files: 이 답에서 내 AI 가 만들거나 고친 파일(고른 것만 글과 함께 방에 올림)
// keepEdits: 고친 글이 있어 본문 칸의 Esc 로 바로 닫지 않습니다(홈의 답변 공유 창). 채널 쪽 공유는 그대로 Esc 로 닫습니다.
const SHARE_FILES_MAX = 5;
// room: 보낼 방 또는 room.dm("채널에 공유"/"다이렉트 메시지에 공유", 모르면 종류 없는 말, core/roomTerms.mjs)
export default function ShareBox({ initial, mode, members = [], initialDecision = false, roomId, room = null, intentKey = '', files = [], onSubmit, onComplete, onCancel, recipientLabel = '', keepEdits = false, onEdit, onReviewLock, onBusyChange, onViewSent }) {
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
  const asking = mode === 'question';
  const personal = !!recipientLabel;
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

  async function submit() {
    if (submitting.current || readOnly || tooLong || !text.trim() || (asking && !readyToAsk)) return;
    submitting.current = true;
    onBusyChange?.(true);
    setBusy(true); setError('');
    try {
      const uploaded = [];
      for (const path of chosenPaths) uploaded.push(await attempt.upload(path));
      const opts = { clientId: attempt.id, ...(uploaded.length ? { files: uploaded } : {}),
        ...(asking ? { questionTo: picked[0].userId, ...(picked.length > 1 ? { targetUserIds: picked.map(m => m.userId) } : {}), needsDecision } : {}) };
      attempt.remember(true);
      const result = await onSubmit(toWire(text).trim(), opts); // 글머리표 "• " 는 마크다운 "- " 로(lib/listInput.js)
      const sent = result?.messages?.[0];
      if (!sent) throw new Error('전송 결과를 확인하지 못했어요.');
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
      else setError(text.trim() ? '아직 올라가지 않았어요. 내용을 확인하고 다시 보낼 수 있어요.'
        : personal ? '아직 전송되지 않았어요. 보낼 내용을 확인해 주세요.' : `아직 올라가지 않았어요. ${shareLabel(room)}할 내용을 다시 입력해 주세요.`);
      setUncertain(false);
    } catch (e) {
      if (e.code === 'not_found') {
        setUncertain(false);
        setError(`이 서버는 전송 확인을 지원하지 않아요. ${roomWord(room, '을/를')} 먼저 확인해 주세요.`);
      } else if (e.code === 'post_unavailable') {
        attempt.complete(); setReceipt({ deleted:true });
      } else setError(e.message);
    } finally { submitting.current = false; setBusy(false); onBusyChange?.(false); }
  }

  if (receipt) return <div className="share-box">
    <b role="status">{receipt.deleted || receipt.locked ? '이미 처리한 요청이에요.' : receipt.kind === 'question' ? '보낸 질문을 확인했어요.' : personal ? '보낸 메시지를 확인했어요.' : `${shareLabel(room)}한 메시지를 확인했어요.`}</b>
    {receipt.body && <p className="share-received selectable">{receipt.body}</p>}
    {(receipt.targetName || receipt.meta?.targets?.length > 0) && <p className="hint">담당자 · {receipt.meta?.targets?.map(person => person.name).join(', ') || receipt.targetName}</p>}
    {!!receipt.meta?.files?.length && <p className="hint">첨부 · {receipt.meta.files.map(file => file.name).join(', ')}</p>}
    {onViewSent && receipt.id && !receipt.deleted && !receipt.locked && <button type="button" className="btn sm" onClick={() => onViewSent(receipt)}>보낸 메시지 보기</button>}
    <button type="button" autoFocus className="btn sm" onClick={onCancel}>닫기</button>
  </div>;
  return (
    <div className="share-box">
      <div className="share-head">{personal ? recipientLabel : asking ? '담당자에게 질문' : shareLabel(room)}
        <span>{sentenceLines(personal ? '검토한 내용을 내 이름으로 보내요.' : `${roomWord(room)} 구성원 모두에게 보여요.`)}</span>
      </div>
      <AutoTextarea autoFocus list className="share-input" aria-label={asking ? '보낼 질문' : personal ? '보낼 내용' : `${shareLabel(room)}할 내용`} disabled={readOnly} value={text} min={64} max={240} onChange={e => { setText(e.target.value); onEdit?.(e.target.value); }}
        onKeyDown={(e) => { if (!busy && e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); if (!keepEdits) onCancel(); } }} />
      {asking && (
        <div className="share-opts">
          <button type="button" className="picker" aria-haspopup="menu" aria-expanded={!!anchor} disabled={readOnly} onClick={(e) => setAnchor(e.currentTarget)}>
            {picked.length ? <><Avatar id={picked[0].userId} name={picked[0].name} size="xs" /><span>{picked.map(m => m.name).join(', ')}</span></> : '담당자 선택'}
            <Icon.Down size={12} />
          </button>
          <label className="bar-check"><Toggle checked={needsDecision} disabled={readOnly} onChange={setNeedsDecision} label="판정 필요" /><span>판정 필요</span></label>
        </div>
      )}
      {files.length > 0 && (
        <div className="share-files">
          <span className="share-files-label">{`함께 공유할 파일 · 선택한 것만 ${roomWord(room, '에')} 공유돼요(${SHARE_FILES_MAX}개까지)`}</span>
          {files.map((p) => {
            const s = chosen[p.path];
            return (
              <div key={p.path} className="share-file">
                <label>
                  <input type="checkbox" checked={!!s?.ok} disabled={readOnly || !!s?.pending || (!s?.ok && taken >= SHARE_FILES_MAX)} onChange={() => toggle(p.path)} />
                  <Icon.Doc size={14} /><span className="file-name" title={p.path}>{p.file}</span>{p.created && <span className="mi-sub">새로 만듦</span>}
                </label>
                {(s?.warn || s?.error) && <p className={s.error ? 'error-text' : 'share-file-warn'}>{s.warn || s.error}</p>}
              </div>
            );
          })}
        </div>
      )}
      {tooLong && <p className="error-text" role="alert">{text.length.toLocaleString('ko-KR')}자예요. {asking || personal ? '보낼' : '공유할'} 내용을 {MSG_LIMIT.toLocaleString('ko-KR')}자 이내로 줄여 주세요.</p>}
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      {uncertain && <p className="hint" role="status">이전 전송 결과를 확인하고 있어요.</p>}
      <div className="share-actions">
        <button className="btn text sm" disabled={busy} onClick={onCancel}>취소</button>
        {uncertain ? <BusyButton autoFocus className="btn primary sm" busy={busy} busyText="확인하는 중" onClick={check}>전송 결과 확인</BusyButton> :
        <BusyButton className="btn primary sm" busy={busy} busyText={asking || personal ? '보내는 중' : '공유하는 중'} disabled={tooLong || !text.trim() || (asking && !readyToAsk) || files.some((p) => chosen[p.path]?.pending)} onClick={submit}>{asking ? '질문 보내기' : personal ? '메시지 보내기' : shareLabel(room)}</BusyButton>}
      </div>
      {anchor && personal && asking ? <TargetMenu anchor={anchor} others={members} targets={selectedIds} up={false}
        onPick={member => setTargets(selectedIds.includes(member.userId) ? selectedIds.filter(id => id !== member.userId) : [...selectedIds, member.userId])}
        onClose={() => setAnchor(null)} /> : anchor && (
        <Menu anchor={anchor} onClose={() => setAnchor(null)} width={220}>
          {members.length === 0 && <div className="menu-empty">아직 다른 구성원이 없어요.</div>}
          {members.map((m) => (
            <MenuItem key={m.userId} icon={<Avatar id={m.userId} name={m.name} size="sm" />} disabled={m.disabled} checked={selectedIds.includes(m.userId)} onClick={() => { setTargets([m.userId]); setAnchor(null); }}>
              {m.name}{m.role && <span className="mi-sub">{m.role}</span>}
            </MenuItem>
          ))}
        </Menu>
      )}
    </div>
  );
}
