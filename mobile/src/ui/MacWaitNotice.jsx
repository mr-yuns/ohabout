import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { useShownWhile } from '@app/lib/loadPhase.js';
import { MAC_WAIT_DELAY } from './macRead.js';

export function MacWaitNotice({ mac }) {
  const { t } = useT();
  const shown = useShownWhile(!!mac, { delay: MAC_WAIT_DELAY, min: 0 });
  return mac && shown ? <p className="sheet-note mac-wait" role="status">{t('mobile.bridge.waitingForMac', { name: mac.device || 'Mac' })}</p> : null;
}
