// 이름·직함·이메일 칸 바로 아래의 공개 스위치(설정 › 계정과 처음 설정이 같이 써요). 이름을 공개하지 않는 동안에는 남에게 보이는 임시 이름과 [다시 뽑기]가 한 줄 붙어요.
// privacy 는 @app/lib/profileEdit.js 의 useProfilePrivacy(옛 서버면 null 이라 아무것도 안 보여요).
import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Switch, haptic } from './parts.jsx';
import './profileOpen.css';

export default function ProfileOpen({ privacy, field, disabled = false }) {
  const { t } = useT();
  if (!privacy) return null;
  return (
    <div className="profile-open">
      <Switch checked={privacy.shows[field]} disabled={privacy.busy || disabled} onChange={(on) => privacy.show(field, on)} label={t(privacy.text.openTo[field])} hint={privacy.shows[field] ? t('account.profile.advised') : null} />
      {field === 'name' && !privacy.shows.name && <p className="profile-alias"><span role="status">{t(privacy.text.seenAs, { name: privacy.alias })}</span>
        <button type="button" className="link-btn" disabled={privacy.busy} onClick={() => { haptic('tap'); void privacy.redraw(); }}>{t('account.profile.redraw')}</button></p>}
    </div>
  );
}
