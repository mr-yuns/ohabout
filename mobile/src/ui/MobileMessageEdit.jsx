import React, { useEffect, useRef, useState } from 'react';
import { TEXT_MAX } from '@core/content.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { writeArea } from './focusZoom.js';
import { AutoTextarea, Busy, ConfirmSheet, Icon, caretToEnd, composerMax, errorText, haptic } from './parts.jsx';
import { plainPreview } from '@core/notificationPreview.mjs';
import { editAskKeys, editText } from './messageEdit.js';

const lineOf = (m) => plainPreview(m.body).replace(/\s+/g, ' ').trim();

/**
 * 내 메시지 고치기(2026-12 폰 개편 B5): 시트 대신 아래 입력칸 자리에서 고쳐요. 맨 위 "메시지 수정 중" 줄과 ✕(그만두기), 글 칸, 오른쪽 아래 저장(보내기와 같은 원 안의 체크, 한 번 더 물을 때만 글자 단추 [그래도 저장]).
 * 쓰던 새 글(입력칸 초안)은 그대로 남아 있다가 고치기를 끝내면 다시 보여요. 삭제는 방 화면의 확인 시트 [취소][삭제](U-104).
 * answers: editAnswers(...) 결과 { answered, openPolls }. 답이 달린 글이거나, 고친 글이 다시 부르는 봇의 투표가 진행 중이면 첫 [저장]에서 확인 문구를 보이고(Mac 확인 창과 같은 줄, editAskKeys), 한 번 더 눌러야 저장합니다.
 * recall(text): 고친 글이 부를 봇 id 목록(messageEdit.js editPicks)
 * onText(text): 글이 바뀔 때마다(고치던 글을 기억)
 * live: 지금 이 메시지(다른 기기에서 고치면 바뀜). 고치는 동안 바뀌면 친 글은 그대로 두고 바뀐 글을 보여 준 뒤 [그래도 저장]으로 바꿔요(PA3a-06).
 */
export default function MobileMessageEdit({ change, canWrite, onApply, onCancel, answers = null, recall = null, live = null, onText = null }) {
  const { t } = useT();
  const [text, setText] = useState(change.text ?? change.message.body ?? ''); // change.text: 고치다가 다녀온 글(@app/lib/editDrafts.js)
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(null); // 보이는 확인 줄의 사전 키 목록(없으면 null)
  const [seen, setSeen] = useState(change.message); // 고치기를 시작한 판. 저장하다 바뀐 것을 알게 되면 서버의 지금 글로
  const [leaveAsk, setLeaveAsk] = useState(false);
  const input = useRef(null);
  useEffect(() => { input.current.scrollTop = input.current.scrollHeight; }, []); // 긴 글은 끝줄부터 보여요(되살린 글도)
  const now = live && !live.deleted && !live.locked && live.bodyRev > seen.bodyRev ? live : seen;
  const changed = now.bodyRev !== change.message.bodyRev; // 고치는 동안 다른 기기에서 바뀜
  const body = editText(text);
  const tooLong = body.length > TEXT_MAX;
  const again = !!asking || changed; // 확인 줄이 보이는 동안: 무엇을 하는 단추인지 글자로
  const disabled = !canWrite || !body || tooLong || body === now.body;
  const leave = () => { haptic('tap'); if (body && body !== change.message.body && body !== now.body) setLeaveAsk(true); else onCancel(); };
  const submit = async () => {
    setProblem('');
    if (!asking) {
      const keys = editAskKeys(answers || {}, recall ? recall(text) : []);
      if (keys) { setAsking(keys); return; }
    }
    setSaving(true);
    try { await onApply(text, now); } catch (e) {
      if (e?.code !== 'message_changed' || !e.current) throw e;
      setSeen(e.current); // 친 글은 그대로, 바뀐 글을 보여 주고 다시 누르게
      haptic('bad');
    } finally { setSaving(false); }
  };
  return (
    <div className="composer composer-edit">
      {!canWrite ? <p className="inline-error" role="alert">{t('mobile.edit.unavailable')}</p> : null}
      {tooLong ? <p className="inline-error" role="alert">{t('mobile.edit.tooLong', { max: TEXT_MAX })}</p> : null}
      {asking ? <p className="composer-edit-note" role="alert">{asking.map((key) => t(key)).join(' ')}</p> : null}
      {changed ? <p className="composer-edit-note" role="alert">{t('mobile.edit.changedKeep')}<span className="composer-edit-now">{t('misc.msg.changedNow', { text: lineOf(now) })}</span></p> : null}
      {problem ? <p className="inline-error" role="alert">{problem}</p> : null}
      <div className="composer-card" {...writeArea}>
        <div className="composer-reply composer-editing">
          <Icon.Edit size={16} />
          <span className="composer-reply-text"><b>{t('mobile.edit.editing')}</b></span>
          <button type="button" className="icon-btn small" onClick={leave} aria-label={t('mobile.edit.stop')}><Icon.Close size={16} /></button>
        </div>
        <div className="composer-text">
          <AutoTextarea className="composer-input" rows={1} max={composerMax} ref={input} autoFocus={change.text == null} maxLength={TEXT_MAX + 1} readOnly={saving} value={text} aria-label={t('mobile.edit.contentLabel')}
            onFocus={change.text == null ? caretToEnd : undefined /* 되살린 글은 초점 없이 열려, 사람이 누른 자리에 커서를 둬요 */}
            onChange={(event) => { setText(event.target.value); onText?.(event.target.value); setProblem(''); setAsking(null); }} />
        </div>
        <div className="composer-tools">
          <span className="grow" />
          <Busy className={again ? 'btn sm primary composer-edit-save' : `composer-send${disabled ? '' : ' ready'}`} aria-label={again ? undefined : t('common.save')} disabled={disabled} onClick={submit} onError={(e) => setProblem(errorText(e))}>
            {again ? t('mobile.edit.saveAnyway') : <Icon.Check size={17} sw={2.4} />}
          </Busy>
        </div>
      </div>
      <ConfirmSheet open={leaveAsk} onClose={() => setLeaveAsk(false)} title={t('mobile.parts.discardQ')} confirm={t('common.close')} danger
        onConfirm={() => { setLeaveAsk(false); onCancel(); }} />
    </div>
  );
}

/**
 * 내 메시지 삭제 확인 [취소][삭제](U-104). message: 지울 글(없으면 닫힘).
 * 그사이 다른 기기에서 고친 글이면 지우지 않고, 닫지 않은 채 지금 글을 보여 주고 다시 물어요(다시 누르면 그 글 기준).
 */
export function DeleteMessageSheet({ open, message, onClose, onDelete, onFail }) {
  const { t } = useT();
  const [got, setNow] = useState(null);
  useEffect(() => { if (message) setNow(null); }, [message]);
  const now = got && (!message || got.id === message.id) ? got : null; // 다른 글을 열 때 앞 글이 스치지 않고, 닫히는 동안에는 그대로
  const submit = async () => {
    try { await onDelete(now || message); } catch (e) {
      if (e?.code !== 'message_changed' || !e.current) throw e;
      if (e.current.deleted) { onClose(); return; } // 다른 기기에서 이미 지움
      setNow(e.current);
      haptic('bad');
    }
  };
  return (
    <ConfirmSheet open={open && !!message} onClose={onClose} title={t('mobile.room.askDelete')} note={now ? '' : t('mobile.edit.deleteNote')} confirm={t('misc.msg.delete')} danger onConfirm={submit} onError={onFail}>
      {now ? <p className="sheet-note confirm-note" role="alert">{t('errors.message_changed')}<span className="composer-edit-now">{t('misc.msg.changedNow', { text: lineOf(now) })}</span></p> : null}
    </ConfirmSheet>
  );
}
