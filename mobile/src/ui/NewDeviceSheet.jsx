// 쓰던 폰에 뜨는 물음(소유자 결정 61번): 새 기기에서 비밀번호를 새로 정하고 있을 때 '이 로그인, 내가 한 건가요?'(Mac components/NewDeviceDialog.jsx 와 같은 내용).
// 보던 화면 위에 얹혀 쓰던 것은 그대로예요. 닫으면 설정의 줄에 남아요.
import React, { useCallback, useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { PressGuard } from '@app/lib/pressGuard.js';
import { useDeviceAsk } from '@app/lib/deviceAskWhen.js';
import { DeviceAskBody, askButtons, askTitle } from '@app/components/DeviceAskBody.jsx';
import { Busy, Field, Sheet, haptic } from './parts.jsx';

/** ask: core/deviceAsk.mjs 의 상태. onAnswer(action, password) */
export function DeviceAskSheet({ ask, open = true, onAnswer }) {
  const { t } = useT();
  const [password, setPassword] = useState('');
  useEffect(() => { setPassword(''); }, [ask?.id, ask?.state]);
  const lock = !!ask?.busy;
  const need = ask?.state === 'password' && !password;
  const press = (action) => { haptic('tap'); return onAnswer(action, password); };
  const buttons = ask ? askButtons(t, ask) : [];
  return (
    <PressGuard keys ids={ask ? `${ask.id}:${ask.state}` : null}>
      <Sheet open={open && !!ask} onClose={() => { if (!lock) onAnswer('close'); }} title={ask ? askTitle(t, ask) : ''}>
        {ask && <form noValidate onSubmit={(e) => { e.preventDefault(); if (ask.state === 'password' && !need && !lock) onAnswer('reject', password); }}>
          <DeviceAskBody ask={ask}>
            {ask.state === 'password' && <div className="form-card"><Field label={t('account.login.current')}><input type="password" autoComplete="current-password" enterKeyHint="done" autoFocus data-own-keys value={password} disabled={lock} onChange={(e) => setPassword(e.target.value)} /></Field></div>}
          </DeviceAskBody>
          <div className={`sheet-actions${buttons.length > 1 ? '' : ' stack'}`}>
            {buttons.map((b) => (b.kind
              ? <Busy key={`${ask.state}:${b.action}`} type="button" className={`btn lg ${b.kind}`} disabled={lock || (b.action === 'reject' && need)} onClick={() => press(b.action)}>{b.label}</Busy>
              : <button key={b.action} type="button" className="btn lg" data-close disabled={lock} onClick={() => press('close')}>{b.label}</button>))}
          </div>
        </form>}
      </Sheet>
    </PressGuard>
  );
}

/** onHeld: 글을 쓰는 중이라 시트를 띄우지 않음(부르는 쪽이 알림 줄로 알려요) */
export default function NewDeviceSheet({ room, toast, onHeld }) {
  const listen = useCallback((fn) => { room.on('deviceAsk', fn); return () => room.off('deviceAsk', fn); }, [room]);
  const ask = useDeviceAsk(listen, { close: (id) => room.deviceAsk.answer(id, 'close'), onPush: (end) => { if (end?.said) toast(end.said, 'info'); }, onHeld });
  return <DeviceAskSheet ask={ask} onAnswer={(action, password) => (ask ? room.deviceAsk.answer(ask.id, action, password) : null)} />;
}
