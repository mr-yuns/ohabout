import React from 'react';
import { Modal } from '../ui.jsx';
import ReportForm from '../components/ReportForm.jsx';

export default function ReportDialog({ target, onClose, onToast }) {
  return (
    <Modal title={target.kind === 'message' ? '메시지 신고' : '사용자 신고'} size="sm" onClose={onClose} lockOutside containFocus>
      <ReportForm target={target} api={window.room.api} onSent={(report) => {
        onClose();
        onToast?.(`신고 #${report.id}을 접수했어요. 설정에서 상태를 확인할 수 있어요.`);
      }} />
    </Modal>
  );
}
