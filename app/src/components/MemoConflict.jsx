import React, { useEffect, useState } from 'react';
import { copyLabel, useCopy } from '../lib/copy.js';
import { useT } from '../lib/i18n.jsx';
import { BusyButton, LoadingText, RetryButton } from '../ui.jsx';
import '../ui/memoConflict.css';

// 다른 기기에서 먼저 고친 메모: 두 글을 함께 보여 주고 어느 쪽을 남길지 고르게 해요(입력칸에는 내 글이 그대로 있어요).
// onCancel(Mac): 고치기를 그만둠. 고르는 단추와 한 줄에 둬요(폰은 시트의 닫기가 있어 주지 않음).
// onMine(latest): 다른 기기의 글을 확인했으니 그 위에 내 글로 저장. onOther(latest): 내 글을 버리고 다른 기기의 글로.
export default function MemoConflict({ base, latest, busy = false, onMine, onOther, onReload, onCancel = null }) {
  const { t } = useT();
  const readable = latest && latest.rev > base.rev && !latest.locked;
  // 다른 기기의 글을 아직 받지 못했으면 눌러 달라고 하지 않고 한 번 스스로 받아 봐요. 그래도 못 받으면 ↻.
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (readable) return undefined;
    let alive = true;
    Promise.resolve(onReload?.()).catch(() => {}).then(() => { if (alive) setTried(true); });
    return () => { alive = false; };
  }, [!!readable]);
  return (
    <div className="memo-conflict" role="alert">
      {readable ? <>
        <p>{t('chat.memo.whichOne')}</p>
        <div className="memo-conflict-other"><small>{t('chat.memo.otherDevice')}</small><div>{latest.text}</div></div>
        <div className="memo-conflict-acts">
          {onCancel && <button type="button" className="btn sm text" disabled={busy} onClick={onCancel}>{t('common.cancel')}</button>}
          <button type="button" className="btn sm" disabled={busy} onClick={() => onOther(latest)}>{t('chat.memo.useOther')}</button>
          <BusyButton className="btn sm primary" busy={busy} onClick={() => onMine(latest)}>{t('chat.memo.saveMine')}</BusyButton>
        </div>
      </> : !tried ? <p><LoadingText /></p> : <>
        <p>{t('chat.memo.checkLatest')}</p>
        <div className="memo-conflict-acts">{onCancel && <button type="button" className="btn sm text" onClick={onCancel}>{t('common.cancel')}</button>}<RetryButton onClick={onReload}>{t('chat.desk.reload')}</RetryButton></div>
      </>}
    </div>
  );
}

export function DeletedMemoDraft({ text, onClose = null }) {
  const { t } = useT();
  const [state, copy] = useCopy();
  return (
    <div className="memo-conflict" role="status">
      <p>{t('chat.memo.deleted')}</p>
      <div className="memo-conflict-acts">{onClose && <button type="button" className="btn sm text" onClick={onClose}>{t('common.close')}</button>}<button type="button" className="btn sm" onClick={() => copy(text)}>{copyLabel(state, t('chat.memo.copyDraft'))}</button></div>
    </div>
  );
}
