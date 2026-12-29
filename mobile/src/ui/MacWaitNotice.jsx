import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { useShownWhile } from '@app/lib/loadPhase.js';
import { WorkSpin } from '@app/ui/WorkSpin.jsx';
import { MAC_WAIT_DELAY } from './macRead.js';

/** line: 머리 바로 아래 한 줄 안내(작업 공간)와 같은 모양으로 */
export function MacWaitNotice({ mac, line = false }) {
  const { t } = useT();
  const shown = useShownWhile(!!mac, { delay: MAC_WAIT_DELAY, min: 0 });
  if (!mac || !shown) return null;
  const text = t('mobile.bridge.waitingForMac', { name: mac.device || 'Mac' });
  if (line) return <div className="ws-line" role="status"><WorkSpin size="sm" /><p>{text}</p></div>;
  return <p className="sheet-note mac-wait" role="status">{text}</p>;
}
