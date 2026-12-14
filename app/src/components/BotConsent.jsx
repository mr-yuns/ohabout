import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Confirm } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { botGrant, botGrants, ownedServiceGrant, providerName, requireGrants } from '../lib/botConsent.js';

export function useBotConsent(identity, rooms = [], userId) {
  const { t } = useT();
  const [prompt, setPrompt] = useState(null);
  const pending = useRef(null);
  const token = useMemo(() => ({}), [identity]);
  const session = useRef(null);
  useLayoutEffect(() => {
    session.current = token;
    setPrompt(null);
    return () => {
      session.current = null;
      pending.current?.(false);
      pending.current = null;
    };
  }, [token]);

  const current = () => session.current === token;
  const confirm = (grant) => new Promise((resolve) => {
    if (pending.current || !current()) return resolve(false);
    pending.current = resolve;
    setPrompt({ grant, resolve });
  });
  const finish = (ok) => {
    if (pending.current !== prompt.resolve) return;
    pending.current = null;
    setPrompt(null);
    prompt.resolve(ok);
  };
  const approve = async (resolveGrants) => {
    try {
      const grants = await resolveGrants();
      return await requireGrants(window.room.api, grants, confirm, current);
    } catch (error) {
      throw new Error(t(error?.code === 'unknown_ai_provider' ? 'composer.consent.unknown' : 'composer.consent.failed'));
    }
  };
  const channel = (options) => approve(() => botGrants({ ...options, getBot: window.room.svcBot }));
  const service = (id, roomId = null) => approve(async () => [await ownedServiceGrant(id, roomId, userId, window.room.svcBot)]);
  const summary = (provider, roomId) => approve(() => [botGrant(provider, 'bot', roomId)]);
  const g = prompt?.grant;
  const room = g?.roomId && rooms.find((r) => r.id === g.roomId);
  const dialog = g && <Confirm title={t(g.scope === 'bot' ? 'composer.consent.botAsk' : g.roomId ? 'composer.consent.serviceAsk' : 'composer.consent.privateAsk',
    { provider: providerName(g.provider), room: room?.title || t('composer.consent.here') })}
    confirmLabel={t('composer.consent.allow')} onClose={() => finish(false)} onConfirm={() => finish(true)} />;
  return { channel, service, summary, dialog };
}
