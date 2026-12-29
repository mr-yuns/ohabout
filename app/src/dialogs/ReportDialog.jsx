import React from 'react';
import { BusyButton, Modal } from '../ui.jsx';
import ReportForm from '../components/ReportForm.jsx';
import { useT } from '../lib/i18n.jsx';

export default function ReportDialog({ target, onClose, onToast }) {
  const { t } = useT();
  return (
    <Modal title={target.kind === 'message' ? t('chat.report.message') : t('chat.report.user')} size="sm" onClose={onClose} lockOutside containFocus>
      <ReportForm target={target} api={window.room.api} onCancel={onClose} Send={BusyButton} onSent={() => {
        onClose();
        onToast?.(t('chat.report.received'));
      }} />
    </Modal>
  );
}
