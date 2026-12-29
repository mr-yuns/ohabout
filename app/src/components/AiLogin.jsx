import React, { useEffect, useState } from 'react';
import { BusyButton } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';

// Claude·Codex 로그인 단추: 터미널 앱에서 그 AI 의 로그인 명령(claude auth login · codex login)을 엽니다.
// 로그인을 마치고 ohabout으로 돌아오면(창이 다시 앞에 옴) onChecked 로 상태를 다시 확인합니다.
// name: 플랫폼 줄 오른쪽에 둘 때처럼 단추 글만으로 어느 플랫폼인지 모르면 화면 읽기에 이름을 붙여요.
// ohabout 은 계정 정보를 받지 않습니다(로그인은 그 AI 의 화면에서).
export default function AiLoginButton({ ai, onChecked, onError, className = 'btn sm', label, name = '' }) {
  const { t } = useT();
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting) return undefined;
    const back = () => { setWaiting(false); onChecked?.(); };
    window.addEventListener('focus', back, { once: true });
    return () => window.removeEventListener('focus', back);
  }, [waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = () => window.room.aiLogin(ai)
    .then(() => setWaiting(true))
    .catch((e) => onError?.(e.message || t('ai.login.openFailed')));
  return (
    <BusyButton className={className} title={t('ai.login.hint')} aria-label={name ? (waiting ? `${name} · ${t('ai.login.waiting')}` : t('ai.setup.signIn', { name })) : undefined} onClick={open}>
      {waiting ? t('ai.login.waiting') : label ?? t('ai.login.signIn')}
    </BusyButton>
  );
}
