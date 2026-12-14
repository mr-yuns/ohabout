import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { providerName, spaceEligible } from '@app/lib/botConsent.js';
import { Choice, ConfirmSheet, Section } from './parts.jsx';
import { installConsent } from './aiConsent.js';

export default function AiConsentPrompt({ room, userId, rooms, spaces = [], toast }) {
  const { t } = useT();
  const [prompt, setPrompt] = useState(null);
  const [selected, setSelected] = useState(null);
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const epoch = room.epoch;
  useEffect(() => {
    setPrompt(null);
    return installConsent(room, userId, (next) => {
      setSelected(next?.defaultSpaceId ?? null);
      setPrompt(next);
    }, () => toast(t('mobile.aiConsent.required'), 'bad'), (id) => roomsRef.current.find((r) => r.id === id));
  }, [room, userId, epoch, toast, t]);
  if (!prompt) return null;
  const { grant: { scope, provider, roomId }, answer } = prompt;
  const channel = rooms.find((r) => r.id === roomId);
  const title = channel?.title || '#' + roomId;
  const spaceId = spaceEligible(prompt.grant, channel) ? channel.spaceId : null;
  const all = !!spaceId && selected === spaceId;
  const spaceName = spaces.find((s) => s.id === spaceId)?.name || '#' + spaceId;
  const respond = (ok) => { setPrompt(null); answer(ok); };
  return (
    <ConfirmSheet open title={t('mobile.aiConsent.question', { provider: providerName(provider) })}
      cancel={scope === 'game' && prompt.continueGame ? t('composer.consent.gameContinue') : undefined}
      onClose={() => respond(null)} onCancel={() => respond(false)} confirm={t('composer.consent.allow')} danger={false} onConfirm={() => respond(all ? { spaceId } : true)}>
      <p className="sheet-note">{t('composer.consent.scope.' + scope)}{roomId ? ' · ' + title : ''}</p>
      <p className="sheet-note">{t('mobile.aiConsent.' + scope)}</p>
      {spaceId && <Section className="permission-range" footer={all ? t('composer.consent.spaceHint') : null}>
        <Choice name="consent-range" label={t('composer.consent.roomOnly')} checked={!all} onChange={() => setSelected(null)} />
        <Choice name="consent-range" label={t('composer.consent.spaceAll')} checked={all} onChange={() => setSelected(spaceId)}
          hint={spaceName} />
      </Section>}
      <p className="sheet-note">{t('mobile.aiConsent.future')}</p>
    </ConfirmSheet>
  );
}
