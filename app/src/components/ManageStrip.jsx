// 홈의 세션 일괄 보관·삭제 진행 줄: 홈을 떠났거나 세션 목록을 접었을 때 위쪽 알림 줄 자리에 작게 보입니다(알림 줄 모양을 그대로 씀).
import React from 'react';
import { Icon } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { manageStripText } from '../lib/manageJob.js';

export default function ManageStrip({ job, onStop }) {
  const { t } = useT();
  if (!job) return null;
  return (
    <div className="approval-strip manage-strip" role="status">
      <Icon.Archive size={16} /><span className="grow">{manageStripText(job)}</span>
      <button type="button" className="btn sm" disabled={!!job.stopping} onClick={onStop}>{t('solo.ui.stop')}</button>
    </div>
  );
}
