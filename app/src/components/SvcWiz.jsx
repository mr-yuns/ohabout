import React from 'react';
import { Modal } from '../ui.jsx';
import { ServiceLogo, serviceName } from './SvcServices.jsx';
import { useT } from '../lib/i18n.jsx';
import '../svcConnect.css';

/**
 * 서비스 연결 창의 틀: 서비스 그림과 이름, 한 화면에 한 일, 아래에 [이전]과 파란 단추 하나. 여러 걸음인 창(Google 앱 만들기)만 가는 막대와 "1/4"가 있어요.
 * dirty: 닫으면 잃는 값(토큰 등)을 적었는지. 그러면 ×·Esc·바깥 누르기 모두 한 번 물어요(MA6b-13).
 */
export default function Wiz({ id, n = 1, total = 1, head = '', title = '', desc = '', back = null, next = null, note = '', onClose, busy = false, dirty = false, children }) {
  const { t } = useT();
  return (
    <Modal title={head || t('bots.svcWiz.title', { name: serviceName(id) })} icon={<ServiceLogo id={id} size={22} />} onClose={onClose} lockOutside={busy} dirty={dirty}
      foot={next || back ? <>{back}<span className="svc-wiz-note">{note}</span>{next}</> : null}>
      <div className="svc-wiz">
        {total > 2 ? <div className="svc-wiz-bar"><span aria-hidden="true">{Array.from({ length: total }, (_, i) => <i key={i} className={i < n ? 'on' : ''} />)}</span><small>{n}/{total}</small></div> : null}
        {title ? <h2>{title}</h2> : null}
        {desc ? <p className="svc-wiz-desc">{desc}</p> : null}
        {children}
      </div>
    </Modal>
  );
}

/** 바깥 화면에서 할 일을 차례로 */
export const How = ({ items }) => <ol className="svc-wiz-how">{items.map((x) => <li key={x}>{x}</li>)}</ol>;

/** 기다리는 줄: 바깥에서 끝내면 저절로 넘어가요. 잘못 닫았으면 다시 열고, 그만둘 수도 있어요 */
export function Waiting({ text, onAgain = null, onStop = null }) {
  const { t } = useT();
  return (
    <div className="svc-wiz-wait" role="status">
      <i className="spin sm accent" aria-hidden="true" /><span>{text}</span>
      {onAgain ? <button type="button" className="link-btn" onClick={onAgain}>{t('bots.svcWiz.reopen')}</button> : null}
      {onStop ? <button type="button" className="link-btn" onClick={onStop}>{t('bots.svcWiz.stop')}</button> : null}
    </div>
  );
}
