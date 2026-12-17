import React, { useRef, useState } from 'react';
import { Ico } from '@app/components/authParts.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { MSpin } from './brand.jsx';
import { Busy, Choice, Field, Section, errorText, haptic } from './parts.jsx';
import './setupm.css';
import { useTopBackdrop } from './topBackdrop.js';

// 회사 기본 워크스페이스 정하기(폰, Mac 의 dialogs/OrgHomeDialog.jsx 와 같은 규칙·문구). PUT /api/org/home 은 대표 회사 관리자만 돼요(서버가 확인).
// homeChoices 가 있으면 그 가운데 고르거나 새로 만들고, 없으면 이름을 넣어 새로 만들어요.
const homeBody = (pick, name) => (pick !== null ? { spaceId: pick } : { name: name.trim() });

/** 설정 › 회사의 [바꾸기] 시트 안 내용. onDone: 정한 뒤 회사 정보를 다시 읽고 시트를 닫는 쪽. */
export function OrgHomeForm({ room, org, onDone, toast }) {
  const { t } = useT();
  const choices = Array.isArray(org?.homeChoices) ? org.homeChoices : [];
  const [pick, setPick] = useState(choices[0]?.id ?? null);
  const [name, setName] = useState('');
  const ready = pick !== null || !!name.trim();
  const save = async () => {
    const r = await room.api('PUT', '/api/org/home', homeBody(pick, name));
    haptic('ok');
    toast(t('settings.org.homeSet', { name: r.homeSpace?.name || '' }));
    await onDone?.(r);
  };
  return (
    <div data-org-home-form>
      <p className="sheet-note">{t('settings.org.homeChangeDesc')}</p>
      {choices.length > 0 ? (
        <Section title={t('settings.org.homePick')}>
          {choices.map((sp) => <Choice key={sp.id} name="org-home" checked={pick === sp.id} label={sp.name} onChange={() => setPick(sp.id)} />)}
          <Choice name="org-home" checked={pick === null} label={t('settings.org.homeNew')} onChange={() => setPick(null)} />
        </Section>
      ) : null}
      {pick === null ? (
        <Field label={t('settings.org.homeName')}>
          <input className="input" value={name} maxLength={30} placeholder={t('settings.org.homeNamePh')} onChange={(e) => setName(e.target.value)} />
        </Field>
      ) : null}
      <div className="sheet-actions one"><Busy className="btn lg primary" disabled={!ready} onClick={save} onError={(e) => toast(errorText(e), 'bad')}>{t('settings.org.homeSave')}</Busy></div>
    </div>
  );
}

/** 대표 회사 관리자가 아직 기본 워크스페이스를 정하지 않았을 때 앱 위에 덮는 화면. 닫는 길이 없어요(정해야 끝남). */
export function OrgHomeGate({ room, org, onDone, toast }) {
  const { t } = useT();
  const choices = Array.isArray(org?.homeChoices) ? org.homeChoices : [];
  const [pick, setPick] = useState(choices[0]?.id ?? null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const mainRef = useRef(null);
  useTopBackdrop(mainRef); // 상태 막대 자리 판(로그인 전 화면과 같음, authm.css)
  const ready = pick !== null || !!name.trim();
  const submit = async (e) => {
    e?.preventDefault?.();
    if (running.current || !ready) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const r = await room.api('PUT', '/api/org/home', homeBody(pick, name));
      haptic('ok');
      toast(t('settings.org.homeSet', { name: r.homeSpace?.name || '' }));
      await onDone?.(r);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    } finally {
      running.current = false;
    }
  };
  return (
    <main ref={mainRef} className="m-auth m-setup" aria-label={t('settings.org.homeTitle')} data-org-home-gate data-kb-restore>
      <form onSubmit={submit} style={{ display: 'contents' }}>
        <h1>{t('settings.org.homeTitle')}</h1>
        <p className="lead">{t('settings.org.homeRequired', { domain: `@${org?.domain || ''}` })}</p>
        {choices.length > 0 ? (
          <div className="m-grp" role="radiogroup" aria-label={t('settings.org.homePick')}>
            {choices.map((sp) => <Choice key={sp.id} name="org-home-gate" checked={pick === sp.id} label={sp.name} onChange={() => setPick(sp.id)} />)}
            <Choice name="org-home-gate" checked={pick === null} label={t('settings.org.homeNew')} onChange={() => setPick(null)} />
          </div>
        ) : null}
        {pick === null ? (
          <div className="flds">
            <label className="m-fld"><span>{t('settings.org.homeName')}</span>
              <input className="m-in" value={name} maxLength={30} placeholder={t('settings.org.homeNamePh')} onChange={(e) => setName(e.target.value)} /></label>
          </div>
        ) : null}
        {error ? <p className="m-err" role="alert"><Ico n="info" s={16} />{error}</p> : null}
        <div className="grow" />
        <button type="submit" className={`btn primary lg wide${busy ? ' busy' : ''}`} disabled={busy || !ready}>{busy ? <><MSpin />{t('settings.org.homeSave')}</> : t('settings.org.homeSave')}</button>
      </form>
    </main>
  );
}
