// 메시지 보기 요청: 채널마다 하나씩 묻지 않고 사람마다 한 번만(시안 35). 확인 창(Mac)과 폰의 알림 탭이 같은 목록을 써요.
// 폰은 거절만 할 수 있어요(사람이 판단하는 승인은 Mac 에서, docs/mobile-design.md 4.4).
import React, { useState } from 'react';
import { ConfirmModal } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { askPlaceText } from '../../core/viewAsks.mjs';
import '../viewRequests.css';

/** 뺀 곳을 기억해요. 목록이 줄어들면(다른 구성원이 먼저 승인함) 고른 것도 같이 줄어요. */
function usePlaces(places) {
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState(() => new Set());
  const picked = places.map((p) => p.id).filter((id) => !off.has(id));
  const pick = (id) => setOff((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return { open, toggle: () => setOpen(!open), picked, pick };
}

const approveLabel = (t, n, all) => (all === 1 ? t('settings.keyAsks.approve') : n === all || !n ? t('settings.keyAsks.approveAll') : t('settings.keyAsks.approveN', { n }));

/** 펼치는 단추와 채널 목록. onPick 이 있으면 체크해서 뺄 수 있고, 없으면(폰) 이름만 보여요. 한 곳뿐이면 글에 이름이 있어 그리지 않아요. action: 펼치는 단추와 같은 줄 오른쪽에 둘 단추(폰의 거절) */
function Places({ places, list, onPick, busy = false, action = null }) {
  const { t } = useT();
  const many = places.length > 1;
  const more = many && <button type="button" className="vr-more" aria-expanded={list.open} onClick={list.toggle}>{list.open ? t('settings.keyAsks.fold') : t('settings.keyAsks.places', { n: places.length })}</button>;
  const kind = (p) => (p.kind === 'space' ? t('settings.keyAsks.space') : p.kind === 'dm' ? t('nav.lists.dm') : '');
  const row = (p) => <><span>{p.target || (p.kind === 'room' ? t('settings.keyAsks.unnamed') : kind(p))}</span>{p.target && kind(p) && <small>{kind(p)}</small>}</>;
  return (
    <>
      {many && list.open && (
        <ul className="vr-list">
          {places.map((p) => (
            <li key={p.id}>{onPick ? <label><input type="checkbox" checked={list.picked.includes(p.id)} disabled={busy} onChange={() => onPick(p.id)} />{row(p)}</label> : <div className="vr-room">{row(p)}</div>}</li>
          ))}
        </ul>
      )}
      {action ? <div className="vr-foot">{more}{action}</div> : more}
    </>
  );
}

export const wantsText = (t, person) => t('settings.keyAsks.wants', { name: person.name, ...askPlaceText(person.places) });

/** 폰의 한 덩어리: 어디인지 펼쳐 보고 거절만 해요. avatar: 앱마다 다른 얼굴 부품 */
export function ViewRequest({ person, avatar, onDecline }) {
  const { t } = useT();
  const { places } = person;
  const list = usePlaces(places);
  const title = wantsText(t, person);
  return (
    <div className="vr" role="group" aria-label={title}>
      {avatar}
      <div className="vr-main">
        <b>{title}</b>
        {person.email && <small>{person.email}</small>}
        <Places places={places} list={list} action={<button type="button" className="btn sm" onClick={() => onDecline(places.map((p) => p.id))}>{t('ui.reject')}</button>} />
      </div>
    </div>
  );
}

/** 확인 창(메인 프로세스가 묻는 것, ConfirmHost.jsx). onApprove(고른 번호들) */
export function ViewRequestConfirm({ req, busy, onApprove, onReject, onClose, avatar }) {
  const { t } = useT();
  const { person } = req;
  const { places } = person;
  const list = usePlaces(places);
  return (
    <ConfirmModal qkey={req.id} title={req.message} busy={busy} approveLabel={approveLabel(t, list.picked.length, places.length)} cant={!list.picked.length}
      onApprove={() => onApprove(list.picked)} onReject={onReject} onClose={onClose}>
      <div className="vr-ask">
        <div className="vr-who">{avatar}<span><b>{person.name || t('settings.keyAsks.someone')}</b>{person.email && <small>{person.email}</small>}</span></div>
        <Places places={places} list={list} onPick={list.pick} busy={busy} />
      </div>
    </ConfirmModal>
  );
}
