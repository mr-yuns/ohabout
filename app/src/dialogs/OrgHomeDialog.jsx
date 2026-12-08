import React, { useRef, useState } from 'react';
import { BusyButton, Field, Modal, Seg } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { useT } from '../lib/i18n.jsx';

// 회사 기본 워크스페이스 정하기(대표 회사 관리자, PUT /api/org/home): 그 회사 메일로 가입한 사람은 모두 여기에 자동으로 들어가요.
// required: 아직 정하지 않은 대표가 앱에 들어왔을 때 띄우는 창이라 닫을 수 없어요(정해야 끝남). 설정 › 회사의 [바꾸기]는 닫을 수 있어요.
// org: GET /api/org(homeChoices = 고를 수 있는 다른 회사 워크스페이스). onDone: 정한 뒤 회사 정보를 다시 읽고 창을 닫는 쪽.
export default function OrgHomeDialog({ org, required = false, onClose, onDone, onToast }) {
  const { t } = useT();
  const choices = Array.isArray(org?.homeChoices) ? org.homeChoices : [];
  const [mode, setMode] = useState(choices.length ? 'pick' : 'new');
  const [pick, setPick] = useState(choices[0]?.id ?? null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const ready = mode === 'pick' ? pick !== null : !!name.trim();
  async function submit() {
    if (running.current || !ready) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const r = await window.room.api('PUT', '/api/org/home', mode === 'pick' ? { spaceId: pick } : { name: name.trim() });
      onToast?.(t('settings.org.homeSet', { name: r.homeSpace?.name || '' }));
      await onDone?.(r);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    } finally {
      running.current = false;
    }
  }
  return (
    <Modal title={t('settings.org.homeTitle')} size="sm" lockOutside={required ? 'strict' : true} lockEscape={required || !!name.trim()}
      onClose={required ? undefined : onClose} foot={(
        <>
          {!required && <button className="btn text" onClick={onClose}>{t('common.cancel')}</button>}
          <BusyButton className="btn primary" busy={busy} disabled={!ready} onClick={submit}>{t('settings.org.homeSave')}</BusyButton>
        </>
      )}>
      <p className="hint" data-org-home-desc>{required ? t('settings.org.homeRequired', { domain: `@${org?.domain || ''}` }) : t('settings.org.homeChangeDesc')}</p>
      {choices.length > 0 && (
        <Seg cols={2} aria-label={t('settings.org.homeTitle')} value={mode} onChange={setMode} options={[
          { value: 'pick', label: t('settings.org.homePick') }, { value: 'new', label: t('settings.org.homeNew') },
        ]} />
      )}
      {mode === 'pick' ? (
        <ul className="user-list flat set-card" role="radiogroup" aria-label={t('settings.org.homePick')}>
          {choices.map((sp) => (
            <li key={sp.id}>
              <label className="check-line" data-home-choice={sp.id}>
                <input type="radio" name="org-home" checked={pick === sp.id} onChange={() => setPick(sp.id)} />
                <span className="member-name">{sp.name}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <Field label={t('settings.org.homeName')} htmlFor="org-home-name">
          <input id="org-home-name" className="input" autoFocus value={name} maxLength={30} placeholder={t('settings.org.homeNamePh')} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && submit()} />
        </Field>
      )}
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}
