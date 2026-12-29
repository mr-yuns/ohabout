// 비밀번호 재설정의 조각(Mac·폰 공용): 로그인된 기기가 있는지 고르는 두 줄, 승인을 기다리는 줄.
import React from 'react';
import { useT } from '../lib/i18n.jsx';
import { RECOVERY_MIN } from '../lib/useRecovery.js';
import { Ico } from './authParts.jsx';
import '../recovery.css';

/** 넷째 걸음: 누르면 바로 다음으로 가요(고르고 또 누르는 단추를 두지 않음). 남는 것과 잃는 것은 고르기 전에 여기서 보여요. */
export function DeviceChoice({ onYes, onNo, disabled }) {
  const { t } = useT();
  const row = (icon, key, onClick, first) => (
    <button type="button" className="rec-pick" disabled={disabled} autoFocus={first} onClick={onClick}>
      <Ico n={icon} s={20} />
      <span className="rec-pick-text"><b>{t(`auth.recovery.${key}`)}</b><small>{t(`auth.recovery.${key}Sub`)}</small></span>
      <Ico n="chev" s={14} />
    </button>
  );
  // 승인해 준 기기도 로그아웃돼요. 고르기 전에 여기서 한 번만 말해요
  return <><div className="rec-picks">{row('device', 'yes', onYes, true)}{row('x', 'no', onNo)}</div><p className="rec-out">{t('auth.login.otherOut')}</p></>;
}

/** 기다리는 줄과 줄어드는 가는 막대. 끊기면 그렇게 말하고, 이어지면 저절로 돌아와요. */
export function WaitLine({ minutes, offline }) {
  const { t } = useT();
  return (
    <div className="rec-wait">
      <div className="rec-wait-line"><i className="spin sm accent" aria-hidden="true" />
        <span role="status">{t(offline ? 'auth.recovery.reconnecting' : 'auth.recovery.waiting')}</span>
        {!offline && <span className="rec-left">{t('auth.recovery.left', { n: minutes })}</span>}
      </div>
      <span className="rec-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (minutes / RECOVERY_MIN) * 100)}%` }} /></span>
    </div>
  );
}
