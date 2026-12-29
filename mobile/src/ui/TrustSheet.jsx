// 서버의 구성원 목록이 이 기기에 있던 것과 다르거나 없을 때의 물음(Mac 의 확인 창 dialogText.mjs trustBrokenText 와 같은 말).
// [나중에]면 멈춘 채로 두고, 다음에 로그인하거나 이 답이 있어야 하는 일(본인 확인·새 기기 승인)을 할 때 다시 물어요.
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { ConfirmSheet } from './parts.jsx';

/** hold: 처음 설정 중이라 기다림 */
export default function TrustSheet({ room, hold = false }) {
  const { t } = useT();
  const [ask, setAsk] = useState(() => room.trustAsk || null);
  const [open, setOpen] = useState(!!ask);
  useEffect(() => {
    const on = () => { setAsk(room.trustAsk); setOpen(!!room.trustAsk); };
    room.on('trust-broken', on);
    return () => room.off('trust-broken', on);
  }, [room]);
  const kind = ask?.local ? 'local' : 'fresh';
  const [title, note] = t(`desktop.dialog.trustBroken.${kind}`, { phone: true }).split('\n');
  const close = () => setOpen(false);
  return <ConfirmSheet open={open && !hold} onClose={close} title={title} note={note} cancel={t('desktop.dialog.trustBroken.later')} confirm={t(`desktop.dialog.trustBroken.${kind}Approve`)} danger={!ask?.local} onConfirm={() => { room.resumeTrust(); close(); }} />;
}
