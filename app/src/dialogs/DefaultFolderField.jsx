import React, { useState } from 'react';
import { BusyButton } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';

// 개인 기본 작업 폴더. 폴더 경로는 저장할 뿐, 이 컴포넌트가 AI를 호출하거나 공유하지 않습니다.
export default function DefaultFolderField({ value = '', onChange, compact = false }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = async (pick) => {
    setBusy(true);
    setError('');
    try {
      const folder = pick ? await window.room.pickFolder() : '';
      if (folder === null || folder === undefined) return;
      if (await onChange(folder) === false) setError(t('settings.folder.saveFailed'));
    } catch (e) {
      setError(e.message || t('settings.folder.changeFailed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`default-folder${compact ? ' compact' : ''}`}>
      <div className="readonly default-folder-value" title={value || undefined}>
        {value ? <span className="mono">{value}</span> : <span className="hint">{t('settings.folder.none')}</span>}
      </div>
      <div className="set-actions left">
        <BusyButton className="btn sm" busy={busy} busyText={t('settings.folder.changing')} onClick={() => change(true)}>{value ? t('settings.folder.change') : t('settings.folder.pick')}</BusyButton>
        {value && <button type="button" className="btn text sm" disabled={busy} onClick={() => change(false)}>{t('settings.folder.clear')}</button>}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}
