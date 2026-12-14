import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { providerName } from '@app/lib/botConsent.js';
import { ConfirmSheet } from './parts.jsx';
import { installConsent } from './aiConsent.js';

export default function AiConsentPrompt({ room, userId, rooms, toast }) {
  const { t } = useT();
  const [prompt, setPrompt] = useState(null);
  const epoch = room.epoch;
  useEffect(() => {
    setPrompt(null);
    return installConsent(room, userId, setPrompt, () => toast(t('mobile.aiConsent.required'), 'bad'));
  }, [room, userId, epoch, toast, t]);
  if (!prompt) return null;
  const { grant: { scope, provider, roomId }, answer } = prompt;
  const title = rooms.find((r) => r.id === roomId)?.title || '#' + roomId;
  const respond = (ok) => { setPrompt(null); answer(ok); };
  return (
    <ConfirmSheet open title={t('mobile.aiConsent.question', { provider: providerName(provider) })}
      onClose={() => respond(false)} confirm={t('composer.consent.allow')} danger={false} onConfirm={() => respond(true)}>
      <p className="sheet-note">{t('composer.consent.scope.' + scope)}{roomId ? ' · ' + title : ''}</p>
      <p className="sheet-note">{t('mobile.aiConsent.' + scope)}</p>
      <p className="sheet-note">{t('mobile.aiConsent.future')}</p>
    </ConfirmSheet>
  );
}
