import React, { useState } from 'react';
import { BusyButton } from '../ui.jsx';

// 개인 기본 작업 폴더. 폴더 경로는 저장할 뿐, 이 컴포넌트가 AI를 호출하거나 공유하지 않습니다.
export default function DefaultFolderField({ value = '', onChange, compact = false }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = async (pick) => {
    setBusy(true);
    setError('');
    try {
      const folder = pick ? await window.room.pickFolder() : '';
      if (folder === null || folder === undefined) return;
      if (await onChange(folder) === false) setError('작업 폴더를 저장하지 못했어요. 다시 시도해 주세요.');
    } catch (e) {
      setError(e.message || '작업 폴더를 변경하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`default-folder${compact ? ' compact' : ''}`}>
      <div className="readonly default-folder-value" title={value || undefined}>
        {value ? <span className="mono">{value}</span> : <span className="hint">선택하지 않음</span>}
      </div>
      <div className="set-actions left">
        <BusyButton className="btn sm" busy={busy} busyText="변경 중" onClick={() => change(true)}>{value ? '폴더 바꾸기' : '폴더 선택'}</BusyButton>
        {value && <button type="button" className="btn text sm" disabled={busy} onClick={() => change(false)}>기본값 해제</button>}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}
