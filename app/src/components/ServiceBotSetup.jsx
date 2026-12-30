import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, Confirm, ErrorLine, Icon, PickBox } from '../ui.jsx';
import { SvcRoomChip, TriggerIcon, useBusy } from './ServiceBotParts.jsx';
import HookReceipt from './ServiceBotHook.jsx';
import { firstLine, myOtherBotIn, scheduleText, settingsPatch, setupCard, widensPermission } from '../lib/serviceBots.js';
import { ruleEvents, setupDone } from '../../core/serviceBotSetup.mjs';
import { useProviderBot } from './ServiceBotGitlab.jsx';
import { SERVICE_DOES, ServiceLogo, serviceName } from './SvcServices.jsx';
import SvcConnect, { connKeep } from './SvcConnect.jsx';
import { useKept } from '../lib/keptDraft.js';
import { namesAcross } from '../lib/members.js';
import { keepPeople } from '../lib/profiles.js';
import { connText, connsOf, draftNeed, isGoogle, usableConn } from '../lib/svcConn.js';
import { googleCan } from '../../core/hookPresets/google.mjs';
import { useGoogleAsk } from './ServiceBotGoogle.jsx';
import { useSvcRead } from '../lib/svcRead.js';
import { saveBotPatch } from '../lib/svcSave.js';
import { approveAuto } from '../lib/botConsent.js';
import { useReread } from '../lib/useReread.js';
import { useT } from '../lib/i18n.jsx';

// 봇이 답 끝에 낸 설정 제안(설계안 7.3.5)을 대화 안 카드로: 주인이 눌러야만 바뀌어요.
// 한 번의 부탁에 제안이 여럿이면 한 카드에 모아 체크하고 한 번에 켜요(DM-189). 연결은 "어떤 것을 연결할까요?" 카드 하나에 줄로 모으고,
// [연결]을 누르면 봇 설정과 같은 연결 창이 열려요(DM-217). 고를 것이 이미 다 정해졌으면 창 없이 바로 켜요.
// 승인 방식을 넓히는 제안은 칩으로 넓힐 때와 같은 확인을 받고(MA6a-02), 모은 카드에서는 처음에 꺼 둬요.
// 끝난 제안은 한 줄로 접어요. 끝난 표시는 이 기기에 남겨요(다시 열어도 또 켜라고 하지 않게).

const DONE_KEY = (bot, run, i) => `svcbot:setup:${bot}:${run}:${i}`;
const readDone = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const writeDone = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const FORM_TYPES = ['schedule', 'webhook', 'rule']; // [고치기]가 폼으로 이어지는 제안
const ROOM_TYPES = ['schedule', 'webhook', 'rule']; // 결과 올릴 채널이 있는 제안
// 모은 카드에서 켜는 차례: 설정이 먼저, 봇을 채널에 넣은 다음에 그 채널에 올리는 일
const ORDER = ['settings', 'permission', 'place', 'who', 'mention', 'schedule', 'webhook', 'rule'];

/** 사람 이름을 모으는 일(누가 부를 수 있나 카드의 닿는 범위): 봇을 둔 곳의 구성원. 못 읽은 곳은 members: null(0명으로 보이지 않게, MA6a-17) */
export function usePlacedPeople(bot, need) {
  const rooms = (bot.places || []).slice(0, 10).map((p) => p.roomId).join(',');
  const [loaded, setLoaded] = useState(null);
  const again = useReread();
  useEffect(() => {
    if (!need) return undefined;
    let live = true;
    Promise.all((rooms ? rooms.split(',').map(Number) : []).map((roomId) => window.room.api('GET', `/api/rooms/${roomId}?limit=1`)
      .then(keepPeople).then((r) => ({ roomId, company: r?.room?.companyPlace === true, members: (r?.members || []).filter((m) => m.userId !== bot.ownerId && !m.bot) }), () => ({ roomId, members: null }))))
      .then((people) => { if (live) { setLoaded({ botId: bot.id, rooms, people }); again.done(); } });
    return () => { live = false; };
  }, [bot.id, bot.ownerId, need, rooms, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const people = need && loaded?.botId === bot.id && loaded.rooms === rooms ? loaded.people : null;
  return { people, failed: !!people?.some((p) => !p.members), retry: again.reread };
}

/** 승인 방식·플랫폼을 바꾸는 제안의 값 */
const settingsOf = (s, bot) => (s.type === 'permission' ? { permission: s.permission } : settingsPatch(s, bot.settings));
const wasOf = (s, bot) => (s.type === 'permission' ? { permission: bot.settings?.permission || 'ask' } : { platform: bot.settings?.platform || '' });
/** 결과를 올릴 채널에 봇이 아직 없으면 먼저 넣어요(자동 실행 폼과 같은 약속: 카드에 "켜면 이 봇을 넣어요") */
async function placeFirst(room, bot) {
  if (room && !(bot.places || []).some((p) => p.roomId === room)) await window.room.api('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: bot.id });
}
/** 이 제안이 자동 실행을 켜면 그 자동 실행(보내기 허용을 물을 것), 아니면 null */
const autoOf = (s) => (ROOM_TYPES.includes(s.type) ? { kind: s.type === 'rule' ? s.provider : s.type, action: s.action, targetRoom: s.room ?? null } : null);
/** 단추 하나로 끝나는 제안을 적용해요(설정은 부른 쪽이 모아 한 번에 저장). → 끝난 표시에 남길 값 { trigger?, hook? } */
async function applySetup(s, { bot, state }) {
  const api = window.room.api;
  if (ROOM_TYPES.includes(s.type)) {
    await placeFirst(s.room, bot);
    const body = s.type === 'schedule' ? { kind: 'schedule', schedule: s.schedule, targetRoom: s.room ?? null }
      : s.type === 'webhook' ? { kind: 'webhook', preset: s.preset, action: s.action, targetRoom: s.room ?? null }
        : { kind: s.provider, action: s.action, targetRoom: s.room ?? null, replySource: s.replySource, events: ruleEvents(s) };
    const r = await api('POST', `/api/svc-bots/${bot.id}/triggers`, body);
    if (s.instructions) await window.room.svcBotSaveTriggerText(bot.id, r.trigger.id, s.instructions, r.trigger.rev);
    return { trigger: r.trigger.id, hook: r.hook || null };
  }
  if (s.type === 'mention') {
    const mention = (state.triggers || []).find((x) => x.kind === 'mention');
    if (mention) await api('PATCH', `/api/svc-bots/${bot.id}/triggers/${mention.id}`, { state: 'on' });
    else await api('POST', `/api/svc-bots/${bot.id}/triggers`, { kind: 'mention' });
  } else if (s.type === 'place') await api('PUT', `/api/rooms/${s.room}/svc-bots/mine`, { botId: bot.id });
  else if (s.type === 'who') await api('PATCH', `/api/svc-bots/${bot.id}`, { whoCanAsk: s.whoCanAsk, ...(s.whoCanAsk === 'list' ? { askList: s.people } : {}) });
  return {};
}

const connectorOn = (state, provider) => (state.connectors || []).some((c) => c.provider === provider && c.state === 'on');
/** 켜기 전에 Google 에 답장 초안을 더 허락받아야 하는지(lib/svcConn.js draftNeed) */
const needsDraft = (s, state, bot) => (s.type === 'rule' && s.provider === 'gmail' && s.replySource ? draftNeed((state.connectors || []).find((c) => c.provider === 'gmail'), bot) : '');
/** 모은 카드에 넣을 수 있나: 연결(걸음이 있음)과, 아직 연결하지 않은 서비스의 규칙은 따로 */
const groupable = (s, state) => ORDER.includes(s.type) && (s.type !== 'rule' || connectorOn(state, s.provider));

function KindIcon({ s, size = 12 }) {
  if (s.type === 'rule') return s.provider === 'jira' ? <Icon.Ticket size={size} /> : s.provider === 'slack' ? <Icon.Hash size={size} /> : s.provider === 'gmail' ? <Icon.Mail size={size} /> : s.provider === 'calendar' ? <Icon.Calendar size={size} /> : <Icon.Branch size={size} />;
  if (s.type === 'schedule' || s.type === 'webhook') return <TriggerIcon kind={s.type} size={size} />;
  return s.type === 'place' ? <Icon.Channels size={size} /> : s.type === 'who' ? <Icon.People size={size} /> : s.type === 'permission' ? <Icon.Shield size={size} /> : s.type === 'settings' ? <Icon.Sparkle size={size} /> : <Icon.At size={size} />;
}

/** 누가 부를 수 있나를 넓힐 때 닿는 사람들 */
function Reach({ s, placed, roomTitle }) {
  const { t } = useT();
  const all = namesAcross(placed.people);
  return (
    <div className="svc-reach">
      <b><Icon.Info size={13} />{s.whoCanAsk === 'room' ? t('bots.svcChat.reachRoom') : t('bots.svcChat.reachPeople', { n: s.people.length })}</b>
      <p>{t('bots.svcChat.reachBody')}</p>
      {s.whoCanAsk === 'list' && placed.people && <p className="svc-reach-names">{s.people.map((id) => all.get(id) || t('bots.svcChat.userN', { id })).join(', ')}</p>}
      {s.whoCanAsk === 'room' && (placed.people || []).filter((p) => p.members).map((p) => <p key={p.roomId} className="svc-reach-names"><SvcRoomChip id={p.roomId} title={roomTitle(p.roomId)} /> {t('bots.svcChat.members', { n: p.members.length })}</p>)}
      {placed.failed && <ErrorLine text={t('bots.svcChat.peopleFailed')} onRetry={placed.retry} />}
    </div>
  );
}

/** 켜면 그 채널에 봇도 넣는다는 말(내 다른 봇이 있으면 바꾼다고 알려요) */
function PlaceNote({ room, bot, svc, roomTitle }) {
  const { t } = useT();
  const swap = myOtherBotIn(svc.bots, bot.id, room);
  return <p className={`svc-q-note${swap ? ' warn' : ''}`}>{swap ? t('bots.svcChat.willSwap', { room: roomTitle(room), name: swap.name }) : t('bots.svcChat.willPlace', { room: roomTitle(room) })}</p>;
}

/** 끝난 제안 한 줄. 설정에서 먼저 그렇게 해 두었으면(done 없음) 지금 값만 ✓ 로 보여요. */
function DoneLine({ s, card, line, done, hook, onHookDone, onTab }) {
  const { t } = useT();
  const said = s.type === 'settings' ? line.sub || line.title : line.title;
  return (
    <div className="svc-setup ended">
      <div className="svc-setup-f">
        {done?.later ? <span className="svc-mut">{t('bots.svcChat.later')} · {said}</span>
          : <span className="svc-setup-done"><Icon.Check size={13} />{done ? `${card.doneText} · ${said}` : said}</span>}
        <span className="grow" />
        {done && !done.later && card.tab && <button type="button" className="link-btn" onClick={() => onTab(card.tab, done.trigger ? { trigger: done.trigger } : {})}>{card.tabLabel} <Icon.Right size={11} /></button>}
      </div>
      {hook && <HookReceipt hook={hook} preset={s.preset} onDone={onHookDone} />}
    </div>
  );
}

/** 이 제안을 창 없이 바로 켤 수 있으면 보낼 값, 고를 것이 남았으면 null */
export function quickConnect(s, { cur, src }) {
  const repos = s.repos || [];
  if (isGoogle(s.provider)) { const st = src.gg?.st; const id = src.gg?.here?.id ?? st?.connId; return st?.connected && !st.relogin && googleCan(st.scopes, s.provider === 'gmail' ? { mail: true } : { calendar: true }) && id ? { connectionId: id, scopes: cur?.scopes || [] } : null; }
  if (s.provider === 'slack' || !repos.length) return null;
  const scopes = [...new Set([...(cur?.scopes || []), ...repos])];
  if (s.provider === 'github') {
    const gh = src.gh?.data;
    return gh?.app && repos.every((r) => (gh.repos || []).some((x) => x.name === r)) ? { connectionId: gh.app.id, scopes } : null;
  }
  const mine = connsOf(s.provider, src).filter(usableConn);
  const id = !cur?.gone && cur?.connectionId ? cur.connectionId : mine.length === 1 ? mine[0].id : null;
  return id ? { connectionId: id, scopes } : null;
}

/** 연결 제안 모두: 서비스마다 한 줄. 끝난 줄은 "✓ 저장소 3개"로 바뀌고, 할 일이 남으면(웹훅·관리자 승인) 그 줄이 말해요 */
function ConnectGroup({ rows, bot, svc, state, src, mark, user, onTab, onToast, onConnectors, onOpenApp, onMessageAdmin }) {
  const { t } = useT();
  const [wiz, setWiz] = useState(null); // { index, id, mode, preset }
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const all = useSvcRead('connect', () => window.room.api('GET', '/api/svc-connect'));
  const put = useRef(false); // 이 창에서 봇에 켰는지
  const curOf = (id) => (state.connectors || []).find((c) => c.provider === id) || null;
  const open = rows.filter((x) => !x.done && !x.same);
  const shown = rows.filter((x) => !x.done?.later || !open.length);
  const start = (x) => run(`c:${x.index}`, async () => {
    const s = x.setup;
    const cur = curOf(s.provider);
    setError(''); put.current = false;
    const quick = quickConnect(s, { cur, src });
    const wizard = (mode) => setWiz({ index: x.index, id: s.provider, mode, preset: s.repos?.length ? [...new Set([...(cur?.scopes || []), ...s.repos])] : null });
    if (!quick) { wizard(cur && !cur.gone && cur.state === 'on' && usableConn(cur) && s.provider !== 'slack' && !isGoogle(s.provider) ? 'places' : 'connect'); return; }
    try {
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${s.provider}`, quick);
      await onConnectors();
      mark(x.index, {});
      if (r.setup?.manual) { await (s.provider === 'jira' ? src.jrBot : src.glBot)?.load?.(); wizard('hook'); }
    } catch (e) { setError(e.message); }
  });
  const close = () => { const w = wiz; setWiz(null); if (put.current && (w.id !== 'slack' || src.slBot?.data?.app?.installed)) mark(w.index, {}); };
  return (
    <div className={`svc-setup svc-setup-conn${open.length ? '' : ' ended'}`} role="group" aria-label={t('bots.setup.conn.title')}>
      {open.length ? <div className="svc-setup-h"><b>{t('bots.setup.conn.title')}</b></div> : null}
      <ul>
        {shown.map((x) => {
          const id = x.setup.provider;
          const name = serviceName(id);
          const cur = curOf(id);
          const over = x.done || x.same;
          const l = over && !x.done?.later && cur ? connText(cur, { t, src, name: isGoogle(id) ? 'Google' : name }) : null;
          const want = (x.setup.repos || []).join(', ');
          return (
            <li key={x.index}>
              <ServiceLogo id={id} size={22} />
              <span className="svc-setup-line"><b>{name}</b><small className={l?.tone === 'bad' ? 'bad' : l?.tone === 'warn' ? 'warn' : undefined}>
                {x.done?.later ? t('bots.svcChat.later') : over ? <>{!l?.tone ? <Icon.Check size={12} /> : null}{l?.text || t('bots.setup.done.on')}</> : want || SERVICE_DOES[id] || ''}</small></span>
              {over ? <button type="button" className="link-btn" aria-label={`${name} ${t('bots.setup.tab.connections')}`} onClick={() => onTab('connections')}>{t('bots.setup.tab.connections')} <Icon.Right size={11} /></button>
                : <BusyButton className="btn sm" busy={busy === `c:${x.index}`} busyText={t('bots.svcWiz.connecting')} disabled={!!busy} aria-label={`${name} ${t('bots.svcWiz.connect')}`} onClick={() => start(x)}>{t('bots.svcWiz.connect')}</BusyButton>}
            </li>
          );
        })}
      </ul>
      {error && <ErrorLine text={error} />}
      {open.length ? (
        <div className="svc-setup-f"><span className="grow" />
          <button type="button" className="btn sm text" disabled={!!busy} onClick={() => { for (const x of open) mark(x.index, { later: true }); }}>{t('bots.svcChat.laterBtn')}</button></div>
      ) : null}
      {wiz ? (
        <SvcConnect key={`${wiz.index}:${wiz.mode}`} provider={wiz.id} mode={wiz.mode} bot={bot} k={curOf(wiz.id)} preset={wiz.preset} src={src} server={all.data?.server || null} admin={!!all.data?.admin} email={user?.email || ''}
          keep={connKeep(svc.scope, bot.id, wiz.id)} onToast={onToast} onClose={close} onDone={async (r) => { if (r?.connector || r?.setup) put.current = true; await onConnectors(); }}
          drafts={wiz.id === 'gmail' ? (svc.triggers?.[bot.id] || []).filter((x) => x.kind === 'gmail' && x.replySource) : []} onServer={onOpenApp ? () => onOpenApp('server') : null} onAskAdmin={onMessageAdmin} />
      ) : null}
    </div>
  );
}

/** 제안 하나의 카드 */
function SetupCard({ s, card, bot, svc, roomTitle, onTab, onToast, onMessageAdmin, state, placed, connFailed, mark, setHook }) {
  const { t } = useT();
  const [error, setError] = useState('');
  const [busy, run$] = useBusy();
  const [widen, setWiden] = useState(false);
  const unlinked = s.type === 'rule' && !connectorOn(state, s.provider);
  const google = useGoogleAsk({ onAskAdmin: onMessageAdmin, onToast });
  const draft = unlinked ? '' : needsDraft(s, state, bot);
  const apply = () => run$('apply', async () => {
    setError('');
    try {
      if (s.type === 'permission' || s.type === 'settings') {
        const was = wasOf(s, bot);
        await saveBotPatch(bot, settingsOf(s, bot));
        mark({ was });
      } else {
        // 연결을 아직 못 읽었으면 지금 읽고 이어서 해요. 연결이 없으면 그 연결 창을 바로 열어요.
        if (unlinked) {
          const { connectors = [] } = connFailed ? await window.room.api('GET', `/api/svc-bots/${bot.id}/connectors`) : {};
          if (!connectorOn({ connectors }, s.provider)) { onTab('connections', { connect: s.provider, jump: Date.now() }); return; }
        }
        if (draft === 'ask' && !await google.ask({ draft: true })) return;
        const auto = autoOf(s);
        if (auto && !await approveAuto(svc, bot, auto)) return;
        const { hook, ...rest } = await applySetup(s, { bot, state });
        if (hook) setHook(hook);
        mark(rest);
      }
      await svc.reloadBot(bot.id);
    } catch (e) { setError(e?.code === 'stale' ? t('bots.st.stale') : e.message); if (e?.code === 'stale') await svc.reloadBot(bot.id); }
  });
  const press = () => (s.type === 'permission' && widensPermission(bot.settings?.permission, s.permission) ? setWiden(true) : apply());
  const goPlace = ROOM_TYPES.includes(s.type) && s.room && !(bot.places || []).some((p) => p.roomId === s.room);
  return (
    <div className="svc-setup">
      <div className="svc-setup-h">
        <span className="svc-setup-kind"><KindIcon s={s} />{card.kind}</span>
        <b>{card.title}</b>
      </div>
      {card.rows.length > 0 && (
        <dl className="svc-setup-rows">
          {card.rows.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v == null || typeof v === 'object' ? (v ? <SvcRoomChip id={v.id} title={v.title} /> : t('bots.svcChat.screenOnly')) : v}</dd></React.Fragment>)}
        </dl>
      )}
      {s.instructions && <details className="svc-setup-text"><summary>{t('bots.svcChat.instructions')}</summary><p>{s.instructions}</p></details>}
      {s.type === 'who' && s.whoCanAsk !== 'me' && <Reach s={s} placed={placed} roomTitle={roomTitle} />}
      {goPlace && <PlaceNote room={s.room} bot={bot} svc={svc} roomTitle={roomTitle} />}
      {google.wait || (draft ? <p className="svc-q-note">{t(`bots.setup.draft.${draft}`)}</p> : null)}{google.win}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      <div className="svc-setup-f">
        <span className="grow" />
        {FORM_TYPES.includes(s.type) && <button type="button" className="btn sm" disabled={!!busy} onClick={() => onTab('triggers', { draft: s })}>{t('common.edit')}</button>}
        {!FORM_TYPES.includes(s.type) && <button type="button" className="btn sm text" disabled={!!busy} onClick={() => mark({ later: true })}>{s.type === 'who' || s.type === 'permission' ? t('bots.svcChat.keep') : t('bots.svcChat.laterBtn')}</button>}
        <BusyButton className="btn sm primary" busy={busy === 'apply'} busyText={t('bots.svcChat.applying')} disabled={!!busy} onClick={press}>{unlinked && !connFailed ? t('bots.start.connAct') : card.action}</BusyButton>
      </div>
      {widen && <Confirm title={t(`bots.st.widen.${s.permission}`)} confirmLabel={t('bots.setup.action.change')} danger={s.permission === 'bypass'} onClose={() => setWiden(false)} onConfirm={async () => { setWiden(false); await apply(); }} />}
    </div>
  );
}

/** 모은 카드의 한 줄 글 → { title, sub, warn } */
export function setupLine(s, { card, t, roomTitle, bot }) {
  const where = s.room ? t('bots.homeTab.toRoom', { room: roomTitle(s.room) }) : t('bots.homeTab.hereOnly');
  if (s.type === 'schedule') return { title: firstLine(s.instructions, 70) || s.title || card.title, sub: `${scheduleText(s.schedule)} · ${where}` };
  if (s.type === 'webhook' || s.type === 'rule') return { title: card.title, sub: where };
  if (s.type === 'place') return { title: t('bots.setup.line.place', { room: roomTitle(s.room) }), sub: '' };
  if (s.type === 'who') return { title: card.title, sub: '' };
  if (s.type === 'permission') {
    const widens = widensPermission(bot.settings?.permission, s.permission);
    return { title: `${t('bots.st.permMode')} · ${card.title}`, sub: widens ? t(`bots.setup.line.${s.permission}`) : '', warn: widens };
  }
  if (s.type === 'settings') return { title: t('bots.setup.line.settings'), sub: card.rows.map(([k, v]) => `${k} ${v}`).join(' · ') };
  return { title: card.title, sub: '' };
}

/** 여러 제안을 한 카드에: 체크하고 [모두 켜기]. 승인 방식을 넓히는 줄은 처음에 꺼 둬요. */
function SetupGroup({ items, cardOf, bot, svc, roomTitle, onTab, onToast, onMessageAdmin, state, placed, mark, setHook }) {
  const { t } = useT();
  const widening = (s) => s.type === 'permission' && widensPermission(bot.settings?.permission, s.permission);
  const [off, setOff] = useState(() => new Set(items.filter((x) => widening(x.setup)).map((x) => x.index)));
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null);
  const [busy, run$] = useBusy();
  const on = items.filter((x) => !off.has(x.index));
  const google = useGoogleAsk({ onAskAdmin: onMessageAdmin, onToast });
  const draft = on.map((x) => needsDraft(x.setup, state, bot)).find(Boolean) || '';
  const toggle = (index) => setOff((cur) => { const next = new Set(cur); if (next.has(index)) next.delete(index); else next.add(index); return next; });
  const apply = () => run$('apply', async () => {
    setError('');
    try {
      if (draft === 'ask' && !await google.ask({ draft: true })) return; // 그만두면 아무것도 켜지 않아요
      // 설정과 승인 방식은 한 번에 저장해요(판 번호가 하나라 따로 저장하면 뒤의 것이 밀려요)
      const saved = on.filter((x) => ['settings', 'permission'].includes(x.setup.type));
      const patch = Object.assign({}, ...saved.map((x) => settingsOf(x.setup, bot)));
      if (saved.length) {
        const was = Object.assign({}, ...saved.map((x) => wasOf(x.setup, bot)));
        await saveBotPatch(bot, patch);
        for (const x of saved) mark(x.index, { was });
      }
      const rest = on.filter((x) => !saved.includes(x)).sort((a, b) => ORDER.indexOf(a.setup.type) - ORDER.indexOf(b.setup.type));
      const now = { ...bot, settings: { ...bot.settings, ...patch } };
      const no = []; // 보내지 않기로 한 채널: 거기 올리는 자동 실행은 켜지 않고 남겨 둬요
      for (const x of rest) {
        const auto = autoOf(x.setup);
        if (auto && (no.includes(auto.targetRoom) || (!await approveAuto(svc, now, auto) && no.push(auto.targetRoom)))) continue;
        const { hook, ...v } = await applySetup(x.setup, { bot, state });
        if (hook) setHook(x.index, hook);
        mark(x.index, v);
      }
    } catch (e) { setError(e?.code === 'stale' ? t('bots.st.stale') : e.message); }
    await svc.reloadBot(bot.id);
  });
  // 켜는 일 가운데 봇이 아직 없는 채널에 올리는 것(‘채널에 넣기’ 줄이 따로 켜져 있으면 말하지 않아요)
  const joins = [...new Set(on.filter((x) => ROOM_TYPES.includes(x.setup.type) && x.setup.room).map((x) => x.setup.room))]
    .filter((id) => !(bot.places || []).some((p) => p.roomId === id) && !on.some((x) => x.setup.type === 'place' && x.setup.room === id));
  const press = () => { const w = on.find((x) => widening(x.setup)); if (w) setAsk(w.setup.permission); else void apply(); };
  return (
    <div className="svc-setup svc-setup-group" role="group" aria-label={t('bots.setup.group.title')}>
      <div className="svc-setup-h"><b>{t('bots.setup.group.title')}</b></div>
      <ul>
        {items.map(({ index, setup: s }) => {
          const line = setupLine(s, { card: cardOf(s), t, roomTitle, bot });
          const checked = !off.has(index);
          return (
            <li key={index}>
              <label className="svc-check"><PickBox state={checked} /><input type="checkbox" className="sr-only" checked={checked} disabled={!!busy} onChange={() => toggle(index)} />
                <span className="svc-setup-line"><b>{line.title}</b>{line.sub && <small className={line.warn ? 'warn' : undefined}>{line.sub}</small>}</span></label>
              {FORM_TYPES.includes(s.type) && <button type="button" className="btn sm text" disabled={!!busy} onClick={() => onTab('triggers', { draft: s })}>{t('common.edit')}</button>}
              {s.type === 'who' && s.whoCanAsk !== 'me' && checked && <Reach s={s} placed={placed} roomTitle={roomTitle} />}
            </li>
          );
        })}
      </ul>
      {joins.map((id) => <PlaceNote key={id} room={id} bot={bot} svc={svc} roomTitle={roomTitle} />)}
      {google.wait || (draft ? <p className="svc-q-note">{t(`bots.setup.draft.${draft}`)}</p> : null)}{google.win}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      <div className="svc-setup-f">
        <button type="button" className="btn sm text" disabled={!!busy} onClick={() => { for (const x of items) mark(x.index, { later: true }); }}>{t('bots.svcChat.laterBtn')}</button>
        <span className="grow" />
        <BusyButton className="btn sm primary" busy={busy === 'apply'} busyText={t('bots.svcChat.applying')} disabled={!!busy || !on.length} onClick={press}>{on.length === items.length ? t('bots.setup.group.all') : t('bots.setup.group.some', { n: on.length })}</BusyButton>
      </div>
      {ask && <Confirm title={t(`bots.st.widen.${ask}`)} confirmLabel={t('bots.setup.action.change')} danger={ask === 'bypass'} onClose={() => setAsk(null)} onConfirm={async () => { setAsk(null); await apply(); }} />}
    </div>
  );
}

/**
 * 실행 하나가 낸 제안들(setupCardsOf 의 [{ index, setup }]).
 * state: { bot, settings, triggers, connectors } 지금 봇 상태, ctx: 연결 자료 훅들, connFailed: 이 봇의 연결을 읽지 못함
 */
export default function SetupCards({ items, run, bot, svc, user = null, roomTitle, onTab, onToast, state, placed, connFailed, ctx, onConnectors, onOpenApp = null, onMessageAdmin = null }) {
  const [marks, setMarks] = useState({});
  const [hooks, setHooks] = useKept(`setup:${svc.scope}:${bot.id}:${run.id}:hooks`, {}); // 막 만든 웹훅의 주소·비밀값(한 번만 보이니 다른 화면에 갔다 와도 [다 했어요]까지 메모리에)
  const { t } = useT();
  const uses = (id) => items.some((x) => x.setup.provider === id);
  const glBot = useProviderBot('gitlab', bot, !!ctx.gl && uses('gitlab'));
  const jrBot = useProviderBot('jira', bot, !!ctx.jr && uses('jira'));
  const slBot = useProviderBot('slack', bot, !!ctx.sl && uses('slack'));
  const doneOf = (index) => (index in marks ? marks[index] : readDone(DONE_KEY(bot.id, run.id, index)));
  const mark = (index, v) => { const d = { at: Date.now(), ...v }; writeDone(DONE_KEY(bot.id, run.id, index), d); setMarks((m) => ({ ...m, [index]: d })); };
  const setHook = (index, hook) => setHooks((m) => ({ ...m, [index]: hook }));
  const cardOf = (s, done) => setupCard(s, {
    roomTitle, botName: bot.name, settings: done?.was ? { ...(bot.settings || {}), ...done.was } : bot.settings, channelName: (c) => (slBot.data?.channels || []).find((x) => x.id === c)?.name || c,
  });
  const rows = items.map((x) => { const done = doneOf(x.index); return { ...x, done, same: !done && setupDone(x.setup, state) }; });
  const links = rows.filter((x) => x.setup.type === 'connect');
  const open = rows.filter((x) => !x.done && !x.same);
  const group = open.filter((x) => groupable(x.setup, state));
  const grouped = group.length > 1;
  const common = { bot, svc, roomTitle, onTab, onToast, onMessageAdmin, state, placed };
  return rows.map((x) => {
    const { index, setup: s, done, same } = x;
    if (s.type === 'connect') {
      return x === links[0] ? <ConnectGroup key="connect" rows={links} bot={bot} svc={svc} state={state} src={{ ...ctx, glBot, jrBot, slBot }} mark={mark} user={user} onTab={onTab} onToast={onToast} onConnectors={async () => { await onConnectors(); await Promise.all([glBot, jrBot, slBot].map((r) => r.load())); }} onOpenApp={onOpenApp} onMessageAdmin={onMessageAdmin} /> : null;
    }
    if (done || same) return <DoneLine key={index} s={s} card={cardOf(s, done)} line={setupLine(s, { card: cardOf(s, done), t, roomTitle, bot })} done={done} hook={hooks[index]} onHookDone={() => setHook(index, null)} onTab={onTab} />;
    if (grouped && group.includes(x)) return x === group[0] ? <SetupGroup key="group" {...common} items={group} cardOf={cardOf} mark={mark} setHook={setHook} /> : null;
    return <SetupCard key={index} {...common} s={s} card={cardOf(s, done)} connFailed={connFailed} mark={(v) => mark(index, v)} setHook={(h) => setHook(index, h)} />;
  });
}
