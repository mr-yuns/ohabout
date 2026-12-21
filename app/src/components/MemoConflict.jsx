import React from 'react';
import { copyLabel, useCopy } from '../lib/copy.js';
import { useT } from '../lib/i18n.jsx';
import { RetryButton } from '../ui.jsx';

// 서버의 글을 확인한 뒤에만 편집 기준을 바꿔요. 입력칸에는 작성 중인 글을 그대로 둡니다.
export default function MemoConflict({ base, latest, onRebase, onReload }) {
  const { t } = useT();
  const readable = latest && latest.rev > base.rev && !latest.locked;
  return (
    <div role="alert">
      {readable ? <>
        <small>{t('chat.memo.otherDevice')}</small>
        <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '10em', overflowY: 'auto' }}>{latest.text}</div>
        <button type="button" className="btn sm" onClick={() => onRebase(latest)}>{t('chat.memo.continue')}</button>
      </> : <>
        <small>{t('chat.memo.checkLatest')}</small>
        <RetryButton onClick={onReload}>{t('chat.desk.reload')}</RetryButton>
      </>}
    </div>
  );
}

export function DeletedMemoDraft({ text }) {
  const { t } = useT();
  const [state, copy] = useCopy();
  return (
    <div role="status">
        <small>{t('chat.memo.deleted')}</small>
      <button type="button" className="btn sm" onClick={() => copy(text)}>{copyLabel(state, t('chat.memo.copyDraft'))}</button>
    </div>
  );
}
