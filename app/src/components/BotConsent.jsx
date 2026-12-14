import React, { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, ConfirmModal, Modal, Seg } from '../ui.jsx';
import { splitConfirmTitle } from '../lib/confirmText.js';
import { useT } from '../lib/i18n.jsx';
import { botGrant, botGrants, gameConsentFor, ownedServiceGrant, providerName, requireGrants, spaceEligible } from '../lib/botConsent.js';

export const ConsentRooms = createContext({ rooms: [], spaces: [] });

export function spaceLabel(t, spaces, spaceId) {
  const name = spaces.find((s) => s.id === spaceId)?.name || '#' + spaceId;
  return t('composer.consent.spaceName', { name });
}

export function ConsentDialog({ grant, continueGame, finish, fallback = [] }) {
  const { t } = useT();
  const { rooms, spaces, active } = useContext(ConsentRooms);
  const room = rooms.find((r) => r.id === grant.roomId) || fallback.find((r) => r.id === grant.roomId)
    || (active?.id === grant.roomId ? active : null);
  const eligible = spaceEligible(grant, room);
  const [selected, setSelected] = useState(() => eligible ? room.spaceId : null);
  const key = grant.scope === 'workspace' ? 'composer.consent.workspaceAsk' : grant.scope === 'game' ? 'composer.consent.gameAsk' : grant.scope === 'bot' ? 'composer.consent.botAsk'
    : grant.roomId ? 'composer.consent.serviceAsk' : 'composer.consent.privateAsk';
  const title = t(key, { provider: providerName(grant.provider), room: room?.title || (grant.roomId ? '#' + grant.roomId : t('composer.consent.here')) });
  const reject = t(continueGame ? 'composer.consent.gameContinue' : 'common.cancel');
  const close = () => finish(null);
  if (!eligible) return <ConfirmModal title={title} rejectLabel={reject} approveLabel={t('composer.consent.allow')}
    onClose={close} onReject={() => finish(false)} onApprove={() => finish(true)} />;
  const { q, sub } = splitConfirmTitle(title);
  const all = selected === room.spaceId;
  return <Modal title={q} desc={sub} dirty={false} onClose={close} foot={<>
    <button type="button" className="btn text" autoFocus data-autofocus onClick={() => finish(false)}>{reject}</button>
    <BusyButton className="btn primary" onClick={() => finish(all ? { spaceId: room.spaceId } : true)}>{t('composer.consent.allow')}</BusyButton>
  </>}>
    <Seg cols={2} aria-label={t('composer.consent.scopeLabel')} value={all ? room.spaceId : null} onChange={setSelected}
      options={[{ value: null, label: t('composer.consent.roomOnly') }, { value: room.spaceId, label: spaceLabel(t, spaces, room.spaceId) }]} />
    <p className="set-row-desc">{t('composer.consent.spaceHint')}</p>
  </Modal>;
}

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
  const confirm = (grant, continueGame = false) => new Promise((resolve) => {
    if (pending.current || !current()) return resolve(false);
    pending.current = resolve;
    setPrompt({ grant, resolve, continueGame });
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
  // A declined or unavailable referee does not cancel the game. The server holds only its AI job.
  const game = async (state, path, body, members, notify) => {
    let allowed = false;
    let closed = false;
    try {
      const grant = gameConsentFor(state, path, body, members);
      if (!grant) return true;
      allowed = await requireGrants(window.room.api, [grant], async (g) => {
        const decision = await confirm(g, path !== 'resume');
        closed = decision === null;
        return decision;
      }, current);
    } catch { /* The game can still be played manually. */ }
    if (!current()) throw new Error(t('composer.consent.failed'));
    if (closed) return null;
    if (!allowed) notify?.(t('composer.consent.gameHeld'));
    return allowed;
  };
  const dialog = prompt && <ConsentDialog key={JSON.stringify(prompt.grant)} grant={prompt.grant}
    continueGame={prompt.continueGame} finish={finish} fallback={rooms} />;
  return { channel, service, summary, game, dialog };
}
