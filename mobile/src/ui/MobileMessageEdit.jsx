import React, { useState } from 'react';
import { TEXT_MAX } from '@core/content.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { AutoTextarea, Busy, Icon, composerMax, errorText, haptic } from './parts.jsx';
import { editAskKeys, editText } from './messageEdit.js';

/**
 * 내 메시지 고치기(2026-12 폰 개편 B5): 시트 대신 아래 입력칸 자리에서 고쳐요. 맨 위 "메시지 수정 중" 줄과 ✕(그만두기), 글 칸, 오른쪽 아래 [저장].
 * 쓰던 새 글(입력칸 초안)은 그대로 남아 있다가 고치기를 끝내면 다시 보여요. 삭제는 방 화면의 확인 시트 [취소][삭제](U-104).
 * answers: editAnswers(...) 결과 { answered, openPolls }. 답이 달린 글이거나, 고친 글이 다시 부르는 봇의 투표가 진행 중이면 첫 [저장]에서 확인 문구를 보이고(Mac 확인 창과 같은 줄, editAskKeys), 한 번 더 눌러야 저장합니다.
 * recall(text): 고친 글이 부를 봇 id 목록(messageEdit.js editPicks)
 */
export default function MobileMessageEdit({ change, canWrite, onApply, onCancel, answers = null, recall = null }) {
  const { t } = useT();
  const [text, setText] = useState(change.message.body || '');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(null); // 보이는 확인 줄의 사전 키 목록(없으면 null)
  const body = editText(text);
  const tooLong = body.length > TEXT_MAX;
  const disabled = !canWrite || !body || tooLong || body === change.message.body;
  const submit = async () => {
    setProblem('');
    if (!asking) {
      const keys = editAskKeys(answers || {}, recall ? recall(text) : []);
      if (keys) { setAsking(keys); return; }
    }
    setSaving(true);
    try { await onApply(text); } finally { setSaving(false); }
  };
  return (
    <div className="composer composer-edit">
      {!canWrite ? <p className="inline-error" role="alert">{t('mobile.edit.unavailable')}</p> : null}
      {tooLong ? <p className="inline-error" role="alert">{t('mobile.edit.tooLong', { max: TEXT_MAX })}</p> : null}
      {asking ? <p className="composer-edit-note" role="alert">{asking.map((key) => t(key)).join(' ')}</p> : null}
      {problem ? <p className="inline-error" role="alert">{problem}</p> : null}
      <div className="composer-card">
        <div className="composer-reply composer-editing">
          <Icon.Edit size={16} />
          <span className="composer-reply-text"><b>{t('mobile.edit.editing')}</b></span>
          <button type="button" className="icon-btn small" onClick={() => { haptic('tap'); onCancel(); }} aria-label={t('mobile.edit.stop')}><Icon.Close size={16} /></button>
        </div>
        <div className="composer-text">
          <AutoTextarea className="composer-input" rows={1} max={composerMax} autoFocus maxLength={TEXT_MAX + 1} readOnly={saving} value={text} aria-label={t('mobile.edit.contentLabel')}
            onChange={(event) => { setText(event.target.value); setProblem(''); setAsking(null); }} />
        </div>
        <div className="composer-tools">
          <span className="grow" />
          <Busy className="btn sm primary composer-edit-save" disabled={disabled} onClick={submit} onError={(e) => setProblem(errorText(e))}>
            {asking ? t('mobile.edit.saveAnyway') : t('common.save')}
          </Busy>
        </div>
      </div>
    </div>
  );
}
