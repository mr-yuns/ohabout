// 쓰던 Mac 가운데에 뜨는 물음(소유자 결정 61번): 새 기기에서 비밀번호를 새로 정하고 있을 때 '이 로그인, 내가 한 건가요?'.
// 상태는 메인이 ui:deviceAsk 로 알려 주고, 여기서는 그리고 답만 보내요(승인은 메인이 사람이 누른 것인지 보고 받아요). × 로 닫으면 띠와 설정 › 계정에 남아요.
import React, { useEffect, useState } from 'react';
import { BusyButton, Field, Modal } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { PressGuard } from '../lib/pressGuard.js';
import { useDeviceAsk } from '../lib/deviceAskWhen.js';
import { useWait } from '../lib/useRecovery.js';
import { DeviceAskBody, askButtons, askTitle } from './DeviceAskBody.jsx';

/** ask: core/deviceAsk.mjs 의 상태. onAnswer(action, password) */
export function DeviceAskDialog({ ask, warn = '', onAnswer }) {
  const { t } = useT();
  const [password, setPassword] = useState('');
  useEffect(() => { setPassword(''); }, [ask.id, ask.state]);
  const need = ask.state === 'password' && !password;
  const lock = !!ask.busy;
  const resting = useWait(ask.rest || 0) > 0; // 화면 읽기의 macOS 창을 잇달아 취소한 뒤 잠시: 승인만 눌리지 않아요
  return (
    <PressGuard keys ids={`${ask.id}:${ask.state}`}>
      <Modal size="sm" centered title={askTitle(t, ask)} dirty={false} onClose={() => { if (!lock) onAnswer('close'); }} lockOutside={lock ? 'strict' : false} lockEscape={lock}
        foot={askButtons(t, ask).map((b) => (b.kind
          ? <BusyButton key={`${ask.state}:${b.action}`} className={`btn ${b.kind}`} busy={ask.busy === (b.action === 'reject' ? 'reject' : 'approve')} disabled={lock || (b.action === 'reject' ? need : resting)} onClick={() => onAnswer(b.action, password)}>{b.label}</BusyButton>
          : <button key={b.action} type="button" className="btn" data-close disabled={lock} onClick={() => onAnswer('close')}>{b.label}</button>))}>
        <DeviceAskBody ask={ask} warn={warn}>
          {ask.state === 'password' && <Field label={t('account.login.current')} htmlFor="da-pw"><input id="da-pw" className="input" type="password" autoComplete="current-password" data-autofocus data-own-keys value={password} disabled={lock}
            onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !need && !lock) onAnswer('reject', password); }} /></Field>}
        </DeviceAskBody>
      </Modal>
    </PressGuard>
  );
}

const listen = (fn) => window.room.onDeviceAsk?.(fn);
const send = (id, action, password = '') => window.room.keyReplacementAnswer({ id, action, password });

export default function NewDeviceDialog({ onToast }) {
  const [warn, setWarn] = useState(''); // 답이 메인에 닿지 못했거나 받지 않음
  const ask = useDeviceAsk(listen, { close: (id) => { send(id, 'close').catch(() => {}); }, onPush: (end) => { setWarn(''); if (end?.said) onToast(end.said); } });
  if (!ask) return null;
  return <DeviceAskDialog ask={ask} warn={warn} onAnswer={(action, password) => send(ask.id, action, password).catch((e) => setWarn(e.message))} />;
}
