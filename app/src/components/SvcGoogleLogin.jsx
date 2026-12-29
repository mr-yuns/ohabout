import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, ErrorLine } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { useT } from '../lib/i18n.jsx';

const cancelled = () => Object.assign(new Error('cancelled'), { code: 'cancelled' });

/**
 * 이 Mac 의 브라우저로 Google 에 로그인. login(청할 일) → 로그인 결과. 그만두면 code 'cancelled' 로 거절해요.
 * 이어 둔 것과 다른 계정으로 로그인했으면 box(까닭 한 줄과 [다시 로그인]·[이 계정으로 바꾸기])를 기다리는 줄 대신 보여 주고, 고를 때까지 기다려요.
 * 바꿨으면 결과에 switched 가 있어요: 앞 계정을 쓰던 봇은 연결이 끊긴 채예요. 바꾼 뒤 실패하고(Google 에서 체크를 뺌) 다시 로그인해 끝난 때도 같아요.
 */
export function useGoogleLogin() {
  const { t } = useT();
  const [other, setOther] = useState(null);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const cur = useRef(null); // 고르는 중: { want, resolve, reject, text, email, bots }
  const last = useRef(null); // 마지막에 연 로그인
  const moved = useRef(false); // 계정은 바뀌었는데 아직 끝나지 않았어요
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const put = (c) => { cur.current = c; if (live.current) { setError(''); setOther(c); } };
  const take = () => { const c = cur.current; if (c) put(null); return c; };
  const done = (c, r) => { const switched = moved.current; moved.current = false; c.resolve(switched ? { ...r, switched } : r); };
  const open = (c) => {
    last.current = c;
    window.room.svcGoogleLogin(c.want).then((r) => done(c, r), (e) => {
      if (e?.code !== 'other_account' || !e.detail) c.reject(e);
      else if (live.current && last.current === c) put({ ...c, text: e.message, email: e.detail.email, bots: e.detail.bots });
      else c.reject(cancelled());
    });
  };
  const login = (want) => new Promise((resolve, reject) => { take()?.reject(cancelled()); open({ want, resolve, reject }); });
  const cancel = () => { last.current = null; take()?.reject(cancelled()); void window.room.svcGoogleCancelLogin?.(); };
  const again = () => { const c = take(); if (c) open({ want: c.want, resolve: c.resolve, reject: c.reject }); };
  const swap = () => run('swap', async () => {
    const c = cur.current;
    if (!c) return;
    setError('');
    try {
      const r = await window.room.svcGoogleSwitch(c.email);
      moved.current = true;
      if (cur.current === c) { take(); done(c, r); }
    } catch (e) {
      if (e?.detail?.switched) moved.current = true;
      if (cur.current !== c) return;
      if (['cancelled', 'client_changed', 'not_granted'].includes(e?.code)) { take(); c.reject(e); } else setError(e.message); // 서버에 닿지 못했으면 그대로라 다시 누를 수 있어요
    }
  });
  const box = other ? (
    <div className="svc-wiz-other" role="status">
      <p>{other.text}</p>
      {other.bots > 0 ? <small>{t('bots.svcWiz.otherStops', { n: other.bots })}</small> : null}
      {error ? <ErrorLine text={error} /> : null}
      <div className="svc-wiz-acts">
        <button type="button" className="btn" disabled={!!busy} onClick={again}>{t('bots.svcWiz.otherAgain')}</button>
        <BusyButton className="btn primary" busy={busy === 'swap'} disabled={!!busy} onClick={swap}>{t('bots.svcWiz.otherSwap')}</BusyButton>
      </div>
    </div>
  ) : null;
  return { login, cancel, box };
}
