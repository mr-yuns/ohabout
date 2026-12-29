// 단계 넘기기 확인 창. 넘기면서 다음 단계를 맡을 사람을 함께 지목할 수 있어요(선택, 받는 사람이 수락해야 담당자가 되고, 나를 고르면 바로 맡아요).
// 진행 줄의 [넘기기](App.jsx)와 단계 목록의 [다음 단계로 넘기기](FlowPanel.jsx)가 같이 써요.
import React, { useEffect, useState } from 'react';
import { Confirm, Select, Toggle } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { advanceAsk } from '../lib/flow.js';
import { advanceNomineeStart, nextOwnerChoices, nominateBody } from '../lib/stageAssignment.js';
import './stageAssignment.css';

/**
 * @param {{ info: { open: number, stage: { label: string }, next?: { label: string }, nominee?: { targetId: number, suggest?: string } | null }, room: object, members: object[], user: object,
 *   onClose: () => void, onConfirm: (next: { targetId: number, suggest?: string } | null) => any }} props
 */
export default function AdvanceConfirm({ info, room, members, user, onClose, onConfirm }) {
  const { t } = useT();
  // 끝나지 않은 할 일 때문에 다시 묻는 창이면 처음에 고른 담당자·권한 시작 방식(info.nominee)으로 시작해요(두 입구가 같게).
  const [targetId, setTargetId] = useState(() => advanceNomineeStart(info.nominee).targetId);
  const [suggest, setSuggest] = useState(() => advanceNomineeStart(info.nominee).suggest);
  const choices = nextOwnerChoices({ room, members, user }, t);
  const target = choices.find(c => c.value === targetId);
  // 묻는 동안 다른 사람이 먼저 넘기면 닫아요(옛 단계를 묻는 창이 남지 않게. 바뀐 단계는 알림과 대화의 줄이 말해요)
  useEffect(() => { if (info.stage.id && room.stage && room.stage !== info.stage.id) onClose(); }, [room.stage]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Confirm title={advanceAsk({ open: info.open, fromLabel: info.stage.label, toLabel: info.next?.label })} onClose={onClose}
      onConfirm={() => onConfirm(target ? nominateBody(target.value, suggest, user.id) : null)}>
      {choices.length > 0 && <div className="advance-next">
        <span id="advance-next-label">{t('flow.advance.nextOwner')}</span>
        <Select size="sm" value={target ? targetId : 0} onChange={setTargetId} aria-labelledby="advance-next-label"
          options={[{ value: 0, label: t('flow.advance.nextNone') }, ...choices]} />
        {target && target.value !== user.id && <span className="advance-carry"><span>{t('flow.assignment.carry')}</span><Toggle checked={suggest !== 'fresh'} onChange={(on) => setSuggest(on ? 'handoff' : 'fresh')} label={t('flow.assignment.carry')} /></span>}
      </div>}
    </Confirm>
  );
}
