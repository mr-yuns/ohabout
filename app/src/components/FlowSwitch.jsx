// 작업 흐름 스위치: "작업 흐름" 글자 + 도움말 아이콘 + 스위치. 셋 중 어디에 마우스를 올리거나 포커스해도 도움말 말풍선이 뜨고(ui.jsx 의 Tip),
// 스위치는 같은 글을 설명(aria-describedby)으로 읽힙니다. 진행 단계 제목 줄 오른쪽 끝에 둡니다(방 정보·새 방·방 설정).
// 큰 흐름 판(FlowPanel.jsx)은 필요할 때 따로 받아서, 방 설정처럼 스위치만 쓰는 곳은 이 파일을 가져와요.
import React from 'react';
import { HelpIcon, Tip, Toggle } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { flowHelp } from '../lib/flow.js';

export function FlowSwitch({ checked, onChange, disabled }) {
  const { t } = useT();
  return (
    <Tip text={flowHelp()} className="flow-switch">
      {(tipId) => (
        <>
          <span className="flow-switch-label" aria-hidden="true">{t('flow.panel.flow')}</span>
          <HelpIcon label={t('flow.panel.flow')} describedBy={tipId} />
          <Toggle checked={checked} onChange={onChange} disabled={disabled} label={t('flow.panel.flowOn')} describedBy={tipId} />
        </>
      )}
    </Tip>
  );
}
