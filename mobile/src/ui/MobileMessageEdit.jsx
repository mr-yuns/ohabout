import React, { useState } from 'react';
import { TEXT_MAX } from '@core/content.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { AutoTextarea, Busy, SheetFooter, errorText } from './parts.jsx';
import { editText } from './messageEdit.js';

/**
 * 메시지 작업 메뉴를 연 바로 그 시트에서 수정하거나 삭제를 확인합니다.
 * answered: 고치는 글에 답(답장·스레드 답글·부른 AI 의 답 등)이 달려 있으면 첫 [저장]에서 확인 문구를 보이고, 한 번 더 눌러야 저장합니다.
 */
export default function MobileMessageEdit({ change, canWrite, onApply, answered = false, dm = false }) {
  const { t } = useT();
  const deleting = change.mode === 'delete';
  const [text, setText] = useState(change.message.body || '');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const body = editText(text);
  const tooLong = !deleting && body.length > TEXT_MAX;
  const disabled = !canWrite || (!deleting && (!body || tooLong || body === change.message.body));
  const submit = async () => {
    setProblem('');
    if (!deleting && answered && !asking) { setAsking(true); return; }
    setSaving(true);
    try { await onApply(text); } finally { setSaving(false); }
  };
  return (
    <>
      {deleting ? <p className="sheet-note">{t(dm ? 'mobile.edit.deleteInDm' : 'mobile.edit.deleteInChannel')}</p> : (
        <label className="field">
          <span className="field-label">{t('mobile.edit.contentLabel')}</span>
          <AutoTextarea rows={4} maxLength={TEXT_MAX + 1} readOnly={saving} value={text} onChange={(event) => { setText(event.target.value); setProblem(''); setAsking(false); }} />
        </label>
      )}
      {!canWrite ? <p className="inline-error" role="alert">{t('mobile.edit.unavailable')}</p> : null}
      {tooLong ? <p className="inline-error" role="alert">{t('mobile.edit.tooLong', { max: TEXT_MAX })}</p> : null}
      {/* 저장·삭제 단추는 시트 아래(스크롤 밖)에 붙여 키보드가 떠도 보이게 합니다. 확인·오류 글도 단추 바로 위에 함께. */}
      <SheetFooter>
        {asking ? <p className="sheet-note" role="alert">{t('mobile.edit.answered')}</p> : null}
        {problem ? <p className="inline-error" role="alert">{problem}</p> : null}
        <Busy
          className={deleting ? 'sheet-item danger strong' : 'btn primary wide'} disabled={disabled}
          onClick={submit} onError={(e) => setProblem(errorText(e))}
        >
          {deleting ? t('mobile.edit.deleteBtn') : asking ? t('mobile.edit.saveAnyway') : t('common.save')}
        </Busy>
      </SheetFooter>
    </>
  );
}
