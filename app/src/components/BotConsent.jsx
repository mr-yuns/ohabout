import React, { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, Modal, Seg, Toggle } from '../ui.jsx';
import { PressGuard } from '../lib/pressGuard.js';
import { consentAnswers, consentFacts, consentFiles, consentPlace } from '../lib/consentFacts.js';
import { useT } from '../lib/i18n.jsx';
import { botCalls, botGrant, calledRows, consentNames, gameConsentFor, ownedServiceGrant, postsHereOnly, receiverName, requireGrants, spaceEligible } from '../lib/botConsent.js';

export const ConsentRooms = createContext({ rooms: [], spaces: [] });

// posts·files·call: 봇을 부를 때 내 글·첨부한 파일도 함께 묻는지(requireGrants). post·attached: 보내는 글에서 묻는지와 첨부한 파일(useBotConsent)
// again: 직접 시키는 일은 허용했고 자동 실행만 물음 · off: 이 플랫폼에서 내 글을 끈 곳들(requireGrants)
export function ConsentDialog({ grant, posts = null, files = false, call = false, off = null, post = null, attached = [], again = false, finish, fallback = [] }) {
  const { t } = useT();
  const { rooms, spaces, active } = useContext(ConsentRooms);
  const room = rooms.find((r) => r.id === grant.roomId) || fallback.find((r) => r.id === grant.roomId)
    || (active?.id === grant.roomId ? active : null);
  const eligible = spaceEligible(grant, room);
  const [withFiles, setWithFiles] = useState(true);
  const [selected, setSelected] = useState(null); // 늘 좁은 쪽('이 채널만')이 먼저: 게임 한 판을 열려다 워크스페이스 전체에 동의하지 않게(MA3c-04, 결정 45)
  const scope = grant.scope === 'service' && !grant.roomId ? 'serviceDm' : grant.scope;
  const all = eligible && selected === room.spaceId;
  const names = consentNames(t, rooms, spaces);
  const facts = consentFacts(t, scope, { provider: receiverName(grant.provider), room: (all && names.spaceOf(room.spaceId)) || room?.title || t('composer.consent.here'), posts, files: files === 'on' ? consentFiles(t, attached) : '', place: consentPlace(room, all), again });
  const answers = consentAnswers(t, { posts, files, call, post });
  const answer = (choice) => finish(files && !withFiles && choice && choice !== 'without' ? { choice, files: false } : choice);
  // 보내기를 두 번 누르거나 Enter 를 이어 누른 손이 이 창의 답이 되지 않게(정함 172): 첫 초점은 단추가 아니라 창이고, 뜬 직후의 누름은 받지 않아요
  return <PressGuard quiet ids="ask"><Modal title={facts.title} size="sm" dirty={false} focusSelf onClose={() => finish(null)} foot={<>
    <button type="button" className="btn text" onClick={() => answer(answers.refuse)}>{answers.no}</button>
    <BusyButton className="btn primary" onClick={() => answer(all ? { spaceId: room.spaceId } : true)}>{answers.yes}</BusyButton>
  </>}>
    <ConsentFacts facts={facts} first={calledRows(t, grant)}>
      {files === true && <div className="consent-files"><dt>{t('composer.consent.facts.files')}</dt><dd><span>{consentFiles(t, attached)}</span><Toggle label={t('composer.consent.facts.files')} checked={withFiles} onChange={setWithFiles} /></dd></div>}
    </ConsentFacts>
    {eligible && <Seg cols={2} aria-label={t('composer.consent.scopeLabel')} value={all ? room.spaceId : null} onChange={setSelected}
      options={[{ value: null, label: t('composer.consent.roomOnly') }, { value: room.spaceId, label: <SpaceName parts={names.spaceParts(room.spaceId)} />, title: names.space(room.spaceId) }]} />}
    {eligible && all && <p className="hint">{t('composer.consent.spaceHint', { split: postsHereOnly(off, room.spaceId, rooms) })}</p>}
    <p className="hint">{facts.next}</p>
  </Modal></PressGuard>;
}

/** "가나다 팀 전체": 자리가 모자라면 이름만 줄여요 */
const SpaceName = ({ parts: [before, name, after] }) => <span className="consent-space">{before}<span>{name}</span>{after}</span>;

/** (남의 봇이면 부르는 봇) · 보내는 것 · 보내지 않는 것 · 사용하는 곳 · (첨부한 파일의 스위치) */
export const ConsentFacts = ({ facts, first = [], children }) => <dl className="consent-facts">
  {[...first, ...facts.rows].map((r) => <div key={r.id}><dt>{r.label}</dt><dd>{r.text}</dd></div>)}
  {children}
</dl>;

export function useBotConsent(identity, rooms = [], userId) {
  const { t } = useT();
  const [prompt, setPrompt] = useState(null);
  const pending = useRef(null);
  const asked = useRef(0);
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
  const confirm = (grant, more) => new Promise((resolve) => {
    if (pending.current || !current()) return resolve(false);
    pending.current = resolve;
    setPrompt({ grant, ...more, id: (asked.current += 1), resolve });
  });
  const finish = (ok) => {
    if (pending.current !== prompt.resolve) return;
    pending.current = null;
    setPrompt(null);
    prompt.resolve(ok);
  };
  const approve = async (resolveGrants, about) => {
    try {
      const grants = await resolveGrants();
      return await requireGrants(window.room.api, grants, (grant, more) => confirm(grant, { ...more, ...about }), current);
    } catch (error) {
      throw new Error(t({ unknown_ai_provider: 'composer.consent.unknown', bot_settings_unsigned: 'composer.consent.unsigned', ai_mention_unavailable: 'errors.ai_mention_unavailable' }[error?.code] || 'composer.consent.failed'));
    }
  };
  /** 봇을 부르는 글을 보내도 되는지. how: 새 글 'send' · 고친 글 'save' · 다시 부르기는 없음 → 보낼 meta(허용하지 않은 봇과 파일은 빠짐), 창을 닫았거나 물을 수 없으면 null */
  const channel = async (options, how = null) => {
    let calls;
    const ok = await approve(async () => (calls = await botCalls({ ...options, getBot: window.room.svcBot, api: window.room.api })).grants, { post: how, attached: options.files });
    return ok ? (ok.without ? calls.without(ok.without) : options.meta) : null;
  };
  /** auto: 자동 실행을 켜거나 다시 할 때(직접 시키는 일만 허용했으면 한 번 더 물음) */
  const service = (id, roomId = null, auto = false) => approve(async () => [{ ...await ownedServiceGrant(id, roomId, userId, window.room.svcBot), ...(auto ? { auto } : {}) }]);
  const work = (grants) => approve(async () => grants);
  const summary = (provider, roomId) => approve(() => [botGrant(provider, 'bot', roomId)]);
  // A declined or unavailable referee does not cancel the game. The server holds only its AI job.
  const game = async (state, path, body, members, notify) => {
    let allowed = false;
    let closed = false;
    try {
      const grant = gameConsentFor(state, path, body, members);
      if (!grant) return true;
      allowed = await requireGrants(window.room.api, [grant], async (g, more) => {
        const decision = await confirm(g, more);
        closed = decision === null;
        return decision;
      }, current);
    } catch { /* The game can still be played manually. */ }
    if (!current()) throw new Error(t('composer.consent.failed'));
    if (closed) return null;
    if (!allowed) notify?.(t('composer.consent.gameHeld'));
    return allowed;
  };
  const dialog = prompt && <ConsentDialog key={prompt.id} grant={prompt.grant} posts={prompt.posts} files={prompt.files} call={prompt.call} again={prompt.again} off={prompt.off}
    post={prompt.post} attached={prompt.attached} finish={finish} fallback={rooms} />;
  return { channel, service, summary, game, work, dialog };
}
