// 고친 것을 저장하지 않은 화면을 떠날 때 한 번 묻기(PA2-14). 쌓인 화면(설정 안쪽)용: FormScreen 처럼 덮는 화면은 스스로 물어요.
// 뒤로 단추·왼쪽 가장자리 끌기(Nav.jsx)·Android 뒤로·아래 탭이 모두 leaveThen 을 거쳐요. 알림을 눌러 다른 곳으로 가는 것은 막지 않아요.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { ConfirmSheet } from './parts.jsx';
import { holdLeave } from './leaveThen.js';

/** dirty: 저장하지 않은 것이 있음. 화면 안에 그려 두면 떠나려 할 때 물어요. */
export function LeaveAsk({ dirty }) {
  const { t } = useT();
  const mark = useRef(null);
  const [go, setGo] = useState(null);
  useEffect(() => (dirty ? holdLeave({ on: () => !!mark.current && !mark.current.closest('[inert]'), ask: (fn) => setGo(() => fn) }) : undefined), [dirty]);
  return (
    <>
      <i ref={mark} hidden />
      <ConfirmSheet open={!!go} onClose={() => setGo(null)} title={t('mobile.parts.discardQ')} confirm={t('common.close')} danger
        onConfirm={() => { const fn = go; setGo(null); fn?.(); }} />
    </>
  );
}
