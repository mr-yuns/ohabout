import React, { useEffect, useState } from 'react';
import { BusyButton } from '../ui.jsx';

// Claude·Codex 로그인 단추: 터미널 앱에서 그 AI 의 로그인 명령(claude auth login · codex login)을 엽니다.
// 로그인을 마치고 ohabout으로 돌아오면(창이 다시 앞에 옴) onChecked 로 상태를 다시 확인합니다.
// ohabout 은 계정 정보를 받지 않습니다(로그인은 그 AI 의 화면에서).
export default function AiLoginButton({ ai, onChecked, onError, className = 'btn sm', label = '로그인' }) {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting) return undefined;
    const back = () => { setWaiting(false); onChecked?.(); };
    window.addEventListener('focus', back, { once: true });
    return () => window.removeEventListener('focus', back);
  }, [waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = () => window.room.aiLogin(ai)
    .then(() => setWaiting(true))
    .catch((e) => onError?.(e.message || '터미널을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
  return (
    <BusyButton className={className} title="터미널에서 로그인하고 ohabout으로 돌아오면 다시 확인해요." onClick={open}>
      {waiting ? '로그인 기다리는 중' : label}
    </BusyButton>
  );
}
