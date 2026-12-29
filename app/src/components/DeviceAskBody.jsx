// 새 기기에서 비밀번호를 새로 정하고 있을 때 쓰던 기기에 뜨는 물음의 내용과 단추(소유자 결정 61번, Mac 창·폰 시트 공용).
// 무엇을 묻는지는 core/deviceAsk.mjs 가 정하고 여기서는 그리기만 해요. 승인은 이 기기를 로그아웃시키니 ⌘↵ 를 두지 않아요.
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import '../deviceAsk.css';
import { agoText } from '../lib/format.js';

const K = 'settings.newDevice.';

/** 창의 제목(상태마다) */
export const askTitle = (t, ask) => t(K + (ask.state === 'declined' ? (ask.undo ? 'revokedTitle' : 'declinedTitle') : { ask: 'ask', partial: 'partialTitle', approved: 'undoTitle', password: 'passwordTitle' }[ask.state]));

/** 단추들 [{ action, label, kind }]. 왼쪽이 첫 번째이고, 닫기는 kind 가 없어요 */
export function askButtons(t, ask) {
  const reject = { action: 'reject', label: t(ask.undo ? `${K}revoke` : 'ui.reject'), kind: 'danger' };
  if (ask.state === 'ask') return [reject, { action: 'approve', label: t('ui.approve'), kind: 'primary' }];
  if (ask.state === 'partial') return [{ action: 'close', label: t('common.cancel') }, { action: 'anyway', label: t(`${K}partialYes`), kind: 'primary' }];
  if (ask.state === 'declined') return [{ action: 'close', label: t('common.close') }];
  return [{ action: 'close', label: t(ask.undo ? 'common.close' : 'common.cancel') }, reject];
}

/** 새 기기가 스스로 알려 준 이름이라, 내 기기 이름처럼 보이지 않게 그렇게 적어요(감사 P1-1) */
function Device({ name, askedAt }) {
  const { t } = useT();
  const [, tick] = useState(0);
  useEffect(() => { const timer = setInterval(() => tick((n) => n + 1), 15e3); return () => clearInterval(timer); }, []);
  // 한참 전의 요청을 지금 온 것으로 알고 승인하지 않게, 1분이 지났으면 때도 보여요
  const ago = askedAt && Date.now() - askedAt >= 60e3 ? agoText(new Date(askedAt).toISOString()) : '';
  const notes = [name && t(`${K}reportedBy`), ago].filter(Boolean);
  return <div className="da-dev"><Icon.Laptop size={20} /><span><b>{name || t(`${K}unknown`)}</b>{notes.length > 0 && <small>{notes.join(' · ')}</small>}</span></div>;
}

/** children: 비밀번호 칸(칸 모양이 앱마다 달라요). warn: 답을 보내지 못한 까닭 */
export function DeviceAskBody({ ask, warn = '', children = null }) {
  const { t } = useT();
  const box = useRef(null);
  // 처음 포커스는 단추가 아니라 글에 둬요: 치던 키가 갓 뜬 창의 단추를 누르지 않게. 묻는 말이 바뀌면 화면 읽기도 새 글부터 읽어요.
  useEffect(() => { if (ask.state !== 'password') box.current?.focus({ preventScroll: true }); }, [ask.state]);
  const lost = ask.carry === 'some' || ask.carry === 'none' ? t(`${K}carry.${ask.carry}`) : '';
  return (
    <div className="da" ref={box} tabIndex={-1} data-autofocus={ask.state === 'password' ? undefined : true}>
      {ask.state === 'ask' && <p>{t(`${K}askText`)}</p>}
      {(ask.state === 'ask' || ask.state === 'approved') && <Device name={ask.device} askedAt={ask.askedAt} />}
      {ask.state === 'ask' && <p>{t(`${K}effect`)}{lost && ` ${lost}`}</p>}
      {ask.state === 'partial' && <p>{ask.said}</p>}
      {ask.state === 'declined' && <p>{t(`${K}advice`)}</p>}
      {children}
      {(warn || ask.warn) && <div className="error-text" role="alert">{warn || ask.warn}</div>}
    </div>
  );
}
