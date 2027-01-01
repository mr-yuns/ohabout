// [비공개 프로필] 스위치와 임시 이름(설정 › 계정과 처음 설정이 같이 써요). 켜면 이름·직함·이메일·사진 대신 어디서나 임시 이름만 보여요.
// privacy 는 @app/lib/profileEdit.js 의 useProfilePrivacy(옛 서버면 null 이라 아무것도 안 보여요).
import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Switch, haptic } from './parts.jsx';
import './profileOpen.css';

/** [다시 뽑기] */
export function Redraw({ privacy }) {
  const { t } = useT();
  return <button type="button" className="link-btn" disabled={privacy.busy} onClick={() => { haptic('tap'); void privacy.redraw(); }}>{t('account.profile.redraw')}</button>;
}

export default function ProfileOpen({ privacy, disabled = false }) {
  const { t } = useT();
  if (!privacy) return null;
  return (
    <div className="profile-open">
      <Switch checked={privacy.on} disabled={privacy.busy || disabled} onChange={privacy.turn} label={t('account.profile.private')} hint={privacy.outside ? null : t('account.profile.privateHint')} />
      {/* 공개한 회사 계정: 회사 밖에서는 늘 임시 이름이에요 */}
      {privacy.outside && <p className="profile-alias"><span role="status">{t('account.profile.outsideAs', { name: privacy.alias })}</span><Redraw privacy={privacy} /></p>}
    </div>
  );
}
