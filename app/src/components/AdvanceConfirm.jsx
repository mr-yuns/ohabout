// 단계 넘기기 확인 창. 넘기면서 다음 단계를 맡을 사람을 함께 지목할 수 있어요(선택, 받는 사람이 수락해야 담당자가 돼요).
// 진행 줄의 [넘기기](App.jsx)와 단계 목록의 [다음 단계로 넘기기](FlowPanel.jsx)가 같이 써요.
import React, { useState } from 'react';
import { Confirm, Select } from '../ui.jsx';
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
  return (
    <Confirm title={advanceAsk({ open: info.open, fromLabel: info.stage.label, toLabel: info.next?.label })} onClose={onClose}
      onConfirm={() => onConfirm(target ? nominateBody(target.value, suggest, user.id) : null)}>
      {choices.length > 0 && <div className="advance-next">
        <span id="advance-next-label">{t('flow.advance.nextOwner')}</span>
        <Select size="sm" value={target ? targetId : 0} onChange={setTargetId} aria-labelledby="advance-next-label"
          options={[{ value: 0, label: t('flow.advance.nextNone') }, ...choices]} />
        {target && target.value !== user.id && <Select size="sm" value={suggest} onChange={setSuggest} aria-label={t('flow.assignment.suggestFor', { name: target.label })}
          options={[{ value: 'handoff', label: t('flow.assignment.suggestHandoff') }, { value: 'fresh', label: t('flow.assignment.suggestFresh') }]} />}
        {target && <p className="hint">{t('flow.advance.nextHint')}</p>}
      </div>}
    </Confirm>
  );
}
