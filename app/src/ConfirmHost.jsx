import React, { useEffect, useState } from 'react';
import { Avatar, ConfirmModal, useDialogOpen } from './ui.jsx';
import { ViewRequestConfirm } from './components/ViewRequests.jsx';
import { addConfirm, confirmReply, dropConfirm, nextConfirm } from './lib/confirmQueue.js';
import { confirmAction } from './lib/confirmText.js';
import { useT } from './lib/i18n.jsx';

// 메인 프로세스가 묻는 확인(ui:confirm)을 모달로 보여 주고 답을 돌려줍니다. 한 번에 하나, 나머지는 줄을 세웁니다.
// 로그인 전 화면에서도 떠야 하므로 App 밖(main.jsx)에 둡니다.
export default function ConfirmHost() {
  const { t } = useT();
  const [queue, setQueue] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const offs = [
      window.room.onConfirm?.((req) => setQueue((q) => addConfirm(q, req))),
      window.room.onConfirmCancel?.(({ id }) => setQueue((q) => dropConfirm(q, id))),
    ];
    window.room.confirmReady?.().catch(() => {});
    return () => offs.forEach((off) => off?.());
  }, []);
  // 닫을 수 있는 물음(작업 흐름의 넘기기·참여 물음)은 다른 대화상자가 열려 있는 동안 띄우지 않고, 닫힌 뒤에 띄웁니다(설정을 가로막지 않게).
  // 꼭 답해야 하는 확인(폴더 연결 등 그 대화상자가 스스로 띄운 것)은 바로 띄웁니다.
  const dialogOpen = useDialogOpen();
  const req = nextConfirm(queue, dialogOpen);
  if (!req) return null;
  const reply = async (action, checked, picked) => {
    if (busy) return;
    setBusy(true);
    try {
      await window.room.confirmAnswer(confirmReply(req, action, checked, picked));
      setQueue((q) => dropConfirm(q, req.id));
    } catch { /* 승인이 사람이 직접 누른 입력이 아니면 거부됨: 질문은 그대로 두고 다시 누르게 합니다 */ } finally {
      setBusy(false);
    }
  };
  // 메시지 보기 요청: 사람마다 한 창, 채널을 골라 뺄 수 있어요(시안 35)
  if (req.person) return <ViewRequestConfirm key={req.id} req={req} busy={busy} avatar={<Avatar id={req.person.userId} name={req.person.name} size="md" />} onApprove={(picked) => reply('approve', false, picked)} onReject={() => reply('reject')} onClose={() => reply('close')} />;
  // 닫을 수 있고 단추 이름이 없는 물음(작업 흐름의 넘기기·참여 물음)은 남이 묻는 것이라 [거절] [승인].
  // 그 밖(로그아웃·연결·저장처럼 내가 누른 동작을 한 번 더 묻는 것)은 앱 안 확인 창과 같이 [취소] [동작 이름].
  const own = req.dismissable && !req.approve ? null : confirmAction(req.message);
  // ×(닫기)는 모든 확인에, ⌘↵ 는 내 동작 확인([취소] [동작])에만 있어요(ui.jsx ConfirmCard 규칙). 메인이 보내는 keys 는 이제 따로 보지 않아요.
  // 메인이 단추 이름을 정해 보냈으면(작업 공간 닫기 등, dialogText.mjs) 질문 동사 대신 그 이름을 씁니다.
  if (own && req.approve) Object.assign(own, { label: req.approve, danger: req.danger === true });
  return <ConfirmModal qkey={req.id} title={req.message} checkbox={req.checkbox} busy={busy} keys={!!own} {...(own ? { rejectLabel: req.reject || t('common.cancel'), approveLabel: own.label, danger: own.danger } : {})}
    onApprove={(checked) => reply('approve', checked)} onReject={() => reply('reject')} onClose={() => reply('close')} />;
}
