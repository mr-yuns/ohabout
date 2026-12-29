import React, { useState } from 'react';
import { Confirm } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { messageText } from '../../core/l10n.mjs';
import { plainPreview } from '../../electron/plainText.mjs';

/**
 * 내 메시지 삭제 확인. 그사이 다른 기기에서 고친 글이면 지우지 않고, 창을 닫지 않은 채 지금 글을 보여 주고 다시 물어요(폰 DeleteMessageSheet 와 같음).
 * onApply(글): 지운 글이나 바뀐 글을 화면에 반영해요. onFail(오류): 그 밖의 실패(알림을 띄우고 창은 닫혀요)
 */
export default function DeleteMessageDialog({ roomId, message, onApply, onFail, onClose }) {
  const { t } = useT();
  const [now, setNow] = useState(null);
  const path = `/api/rooms/${roomId}/messages/${message.id}`;
  const remove = async () => {
    try {
      onApply((await window.room.api('DELETE', path, { expectedBodyRev: (now || message).bodyRev }))?.message);
    } catch (e) {
      const got = e?.code === 'message_changed' ? await window.room.api('GET', path).catch(() => null) : null;
      if (got?.message) onApply(got.message);
      if (got?.message && !got.message.deleted) { setNow(got.message); return; }
      if (!got?.message?.deleted) onFail(e);
    }
    onClose();
  };
  return (
    <Confirm title={t('nav.app.askDeleteMsg')} onClose={onClose} onConfirm={remove}>
      {now && <p className="confirm-sub" role="alert">{t('errors.message_changed')}<span className="confirm-now">{t('misc.msg.changedNow', { text: plainPreview(messageText(now, t)).replace(/\s+/g, ' ').trim() })}</span></p>}
    </Confirm>
  );
}
