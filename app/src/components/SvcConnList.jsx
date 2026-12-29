import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, Confirm, ErrorLine, FailRow, Icon, IconButton, LoadFail, Menu, MenuItem, Toggle } from '../ui.jsx';
import { num, dateText, agoText } from '../lib/format.js';
import { eventText } from '../lib/svcText.js';
import { dropKept, keptValue } from '../lib/keptDraft.js';
import { botDataOf, connName, connState, connText, connsOf, hookPut, isGoogle, sortConns, unitOf } from '../lib/svcConn.js';
import { onBot, useSvcRead } from '../lib/svcRead.js';
import { useT } from '../lib/i18n.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { HookRow, useBotConnectors } from './ServiceBotTabs.jsx';
import { ManualHook } from './ServiceBotHook.jsx';
import { startLink, useGithubBot } from './ServiceBotGithub.jsx';
import { useGitlab, useProviderBot } from './ServiceBotGitlab.jsx';
import { useJira } from './ServiceBotJira.jsx';
import { useSlack } from './ServiceBotSlack.jsx';
import { useGoogle } from './ServiceBotGoogle.jsx';
import { SERVICE_DOES, ServiceLogo, serviceName } from './SvcServices.jsx';
import { RepoName } from './SvcPicker.jsx';
import SvcConnect, { CopyLine, CopyNote, callText, connKeep, levelOf } from './SvcConnect.jsx';
import GoogleSetup from './SvcGoogleSetup.jsx';
import '../svcConnect.css';

// 봇 설정 › 연결: 연결한 것(한 줄씩, 누르면 그 연결의 화면)과 연결할 수 있는 것(하는 일 한 줄 + [연결]).
//   잘 되고 있는 연결에는 상태 글을 안 써요. 문제 있는 줄만 색과 단추가 있고 맨 위로 와요(규칙은 lib/svcConn.js).
//   연결·다시 연결·저장소 고치기는 모두 SvcConnect 창 하나예요. 웹훅 받기 주소도 연결한 것의 한 줄이에요.

const signName = (id, label) => (isGoogle(id) ? 'Google' : serviceName(id, label));
/** 다시 연결하는 창: 내 연결이 지워졌으면 처음부터 이어 가고(고른 곳은 그대로 채움), 있으면 로그인만 다시 해요 */
const againMode = (k, src) => (connState(k, src) === 'gone' ? 'connect' : 'again');

/** 서비스마다 읽어 두는 자료. has(id): 이 서버가 그 서비스를 하는지 */
export function useBotSources(bot, has) {
  const gh = useGithubBot(bot, has('github'));
  const gl = useGitlab(has('gitlab'));
  const glBot = useProviderBot('gitlab', bot, has('gitlab'));
  const jr = useJira(has('jira'));
  const jrBot = useProviderBot('jira', bot, has('jira'));
  const sl = useSlack(has('slack'));
  const slBot = useProviderBot('slack', bot, has('slack'));
  const gg = useGoogle(has('gmail') || has('calendar'));
  return { gh, gl, glBot, jr, jrBot, sl, slBot, gg };
}

/** 받은 호출(주소로 온 새 소식) */
function Deliveries({ list }) {
  const { t } = useT();
  return (
    <div className="svc-calls">
      {!list.length ? <small className="svc-mut">{t('bots.svcList.recentNone')}</small> : null}
      {list.map((x) => <div key={x.id} className="svc-call"><span>{agoText(x.at)}</span><span className={x.status >= 400 ? 'bad' : undefined}>{t(x.status >= 400 ? 'bots.hk.reject' : 'bots.hk.accepted')}</span><span>{eventText(x.event)}</span></div>)}
    </div>
  );
}

/** 자동 실행 가운데 메일 스레드에 답장 초안을 쓰는 것 */
const draftsOf = (list) => list.filter((x) => x.kind === 'gmail' && x.replySource);

/** 연결 하나의 화면 */
function Detail({ bot, k, src, ext, autos = [], onBack, onWiz, onSetup, onAuto, onToast }) {
  const { t } = useT();
  const id = k.provider;
  const google = isGoogle(id);
  const name = serviceName(id, k.providerLabel);
  const line = connText(k, { t, src, name: signName(id, k.providerLabel) });
  const s = line.state;
  const [busy, run] = useBusy();
  const [menu, setMenu] = useState(null);
  const [more, setMore] = useState(false);
  const [ways, setWays] = useState(false);
  const [ask, setAsk] = useState(''); // 'drop' 이 봇에서 빼기 · 'rotate' 비밀값 바꾸기 · 'remake' Slack 앱 다시 만들기
  const [calls, setCalls] = useState(false);
  const [prefix, setPrefix] = useState(null);
  const read = botDataOf(id, src);
  const d = read?.data || null;
  const conn = connsOf(id, src).find((c) => c.id === k.connectionId) || null;
  const fail = (e) => { if (e?.code !== 'cancelled') onToast(e.message, null, 'error'); };
  const act = (key, fn) => run(key, async () => { try { await fn(); } catch (e) { fail(e); } });
  const api = window.room.api;
  const own = `/api/svc-bots/${bot.id}/connectors/${id}`;
  const setUse = (on) => act('state', async () => { await api('PUT', own, { state: on ? 'on' : 'off' }); await ext.load(); });
  const drop = () => act('drop', async () => { await api('DELETE', own); setAsk(''); onBack(); await ext.load(); });
  // ---------- 새 소식 받기(웹훅)
  const failed = id === 'gitlab' ? (d?.hooks || []).filter((h) => h.state === 'failed').map((h) => h.project) : [''];
  const hookAgain = (projects) => act(`r:${projects.length > 1 ? '' : projects[0]}`, async () => {
    let deaf = false;
    try {
      for (const project of projects) {
        const r = await api('POST', id === 'jira' ? `/api/svc-connect/jira/${k.connectionId}/hook` : `/api/svc-connect/gitlab/${k.connectionId}/hooks`, project ? { project } : {});
        if (r.hook?.state !== 'ok') deaf = true;
      }
    } finally { await read.load(); }
    if (deaf) onToast(t('bots.svcList.stillDeaf', { name }), null, 'error');
  });
  const rotate = () => act('rotate', async () => {
    const r = await api('POST', `/api/svc-connect/${id}/${k.connectionId}/secret`, {});
    await read.load(); setAsk('');
    const left = Array.isArray(r.manual) ? r.manual.length > 0 : !!r.manual;
    if (left) { dropKept(hookPut(id, k.connectionId)); onWiz('hook'); } else onToast(t('bots.svcGl.regenDone'));
  });
  // ---------- Google
  const level = google ? levelOf(id, k.scopes, { drafts: draftsOf(autos).length > 0, old: !ext.google }) : null;
  const g = google ? src.gg.st : null;
  const far = google && !!g && !!k.connection?.google && k.connection.google.device !== g.device; // 다른 Mac 에서 로그인한 연결은 그 Mac 에서만 바꿔요
  const [checked, setChecked] = useState('');
  const last = g?.lastCheck;
  const lastBad = !!last?.error && !(g.loginAt && Date.parse(last.at) < Date.parse(g.loginAt)); // 다시 로그인하기 전의 실패는 지난 일이에요(MA6b-10)
  const check = () => act('check', async () => {
    const r = await window.room.svcGoogleCheckNow(); await src.gg.load();
    const why = { off: 'checkOff', relogin: 'checkRelogin', not_connected: 'checkRelogin', keys: 'checkFail', server: 'checkFail', dropped: 'checkFail' }[r?.skipped] || (r?.skipped ? 'checkFail' : '');
    setChecked(t(`bots.svcList.${why || (r?.queued ? 'checkNew' : 'checkNone')}`, { n: r?.queued || 0 }));
  });
  // ---------- 부르는 말
  const say = google ? '' : callText(id, bot, src, t, k.connectionId);
  const word = t('bots.svcWiz.say');
  const others = id === 'github' ? [t('bots.svcList.label', { handle: bot.handle })] : id === 'slack' ? [t('bots.svcList.byDm')] : google ? [] : [`@${bot.handle} ${word}`, t('bots.svcList.label', { handle: bot.handle })];
  const copyable = (x) => x.startsWith('@');
  // ---------- 내 이름(내가 한 일에는 답하지 않게)
  const who = google ? null : id === 'github' ? src.gh.data?.account || '' : d ? d.account || '' : null;
  const tell = () => (id === 'github' ? startLink(onToast) : id === 'slack' ? act('me', async () => { window.room.openExternal((await api('POST', '/api/svc-connect/slack/link', { teamId: conn?.teamId })).url); }) : onWiz('link'));
  const usable = !['gone', 'relogin'].includes(s);
  const reason = conn?.lastError || k.connection?.lastError || '';
  const row = (label, value, btn = null) => <div className="svc-one-row"><span><b>{label}</b>{value ? <small>{value}</small> : null}</span>{btn}</div>;
  return (
    <div className="svc-one">
      <button type="button" className="svc-one-back" onClick={onBack}><Icon.Left size={15} />{t('bots.svcList.title')}</button>
      <header className="svc-one-h">
        <ServiceLogo id={id} size={28} />
        <div><h2>{name}</h2>{k.connection ? <small>{google ? k.connection.extAccount : conn ? connName(conn) : k.connection.label}</small> : null}</div>
        <IconButton label={t('bots.ct.manageLabel', { label: name })} active={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
        {menu ? (
          <Menu anchor={menu} align="right" width={220} label={t('bots.ct.manageLabel', { label: name })} onClose={() => setMenu(null)}>
            {!far ? <MenuItem icon={<Icon.Plug size={14} />} onClick={() => { setMenu(null); onWiz(againMode(k, src)); }}>{t('bots.svcList.again')}</MenuItem> : null}
            <MenuItem icon={<Icon.Trash size={14} />} danger onClick={() => { setMenu(null); setAsk('drop'); }}>{t('bots.svcList.remove')}</MenuItem>
          </Menu>
        ) : null}
      </header>
      {line.act && line.act !== 'on' ? (
        <div className={`svc-one-warn ${line.tone}`} role={line.tone === 'bad' ? 'alert' : undefined}>
          <span><b>{line.text}</b>{reason && line.tone === 'bad' && s !== 'removed' ? <small>{reason}</small> : null}</span>
          {far ? null : line.act === 'retry' ? <BusyButton className="btn" busy={String(busy).startsWith('r:')} onClick={() => hookAgain(failed)}>{t('bots.svcList.retry')}</BusyButton>
            : <button type="button" className={`btn${line.act === 'again' ? ' primary' : ''}`} onClick={() => onWiz(['hook', 'waiting'].includes(s) ? 'hook' : againMode(k, src))}>{t(`bots.svcList.${line.act}`)}</button>}
        </div>
      ) : null}
      {s !== 'gone' ? <div className="svc-one-row"><b>{t('bots.svcList.use')}</b><Toggle checked={k.state === 'on'} label={t('bots.svcList.use')} disabled={!!busy} onChange={setUse} /></div> : null}
      {read?.error ? <ErrorLine text={t('bots.svcList.readFailed', { name })} onRetry={read.load} /> : null}
      {far ? <p className="svc-one-note">{t('bots.svcList.farNote', { mac: k.connection.google.deviceName || 'Mac' })}</p> : null}
      {google ? (
        row(t('bots.svcList.level'), t(`bots.svcWiz.${level[1]}`), <button type="button" className="btn sm" disabled={!!busy || far || !usable} onClick={() => onWiz('places')}>{t('bots.svcList.edit')}</button>)
      ) : id === 'slack' ? (
        d?.app?.installed ? (
          <section className="svc-one-sec">
            <h3>{t('bots.svcList.see.channel')}</h3>
            {(d.channels || []).map((c) => <div key={c.id} className="svc-one-item"><Icon.Hash size={14} /><span>{c.name}</span>{c.private ? <small>{t('bots.svcSl.private')}</small> : null}</div>)}
            <p className="svc-one-note">{t((d.channels || []).length ? 'bots.svcList.inviteMore' : 'bots.svcList.invite')}</p>
            <CopyLine text={`/invite @${d.app.handle || bot.handle}`} />
          </section>
        ) : null
      ) : (
        <section className="svc-one-sec">
          <h3>{t(`bots.svcList.see.${unitOf(id)}`)}<small>{(k.scopes || []).length ? num((k.scopes || []).length) : ''}</small><span className="grow" /><button type="button" className="btn sm" disabled={!usable} onClick={() => onWiz('places')}>{t('bots.svcList.edit')}</button></h3>
          {(k.scopes || []).map((x) => {
            const h = id === 'gitlab' ? (d?.hooks || []).find((y) => y.project === x) : null;
            const lost = id === 'github' && usable && !!src.gh.data && !src.gh.error && !src.gh.data.repos.some((r) => r.name === x);
            const stuck = usable && h && ['failed', 'manual'].includes(h.state) ? h.state : '';
            return (
              <div key={x} className="svc-one-item"><RepoName id={x} />
                {lost ? <small className="bad">{t('bots.svcGh.gone')}</small> : stuck ? <><small className="warn" title={h.error || undefined}>{t(stuck === 'manual' ? 'bots.svcList.hookManual' : 'bots.svcList.hookFailed')}</small>{stuck === 'failed' ? <BusyButton className="btn sm" busy={busy === `r:${x}`} disabled={!!busy} onClick={() => hookAgain([x])}>{t('bots.svcList.retry')}</BusyButton> : <button type="button" className="btn sm" onClick={() => onWiz('hook')}>{t('bots.svcList.more')}</button>}</> : null}
              </div>
            );
          })}
        </section>
      )}
      {!google && say && (id !== 'slack' || d?.app?.installed) ? (
        <section className="svc-one-sec">
          <h3>{t('bots.svcList.how')}</h3>
          <CopyLine text={say} />
          <button type="button" className="svc-one-more" aria-expanded={ways} onClick={() => setWays(!ways)}><Icon.Right size={12} />{t('bots.svcList.ways')}</button>
          {ways ? others.map((x) => (copyable(x) ? <CopyLine key={x} text={x} /> : <p key={x} className="svc-one-note">{x}</p>)) : null}
        </section>
      ) : null}
      {/* 이 서비스를 기다리는 자동 실행이 이미 있으면 또 만들라고 하지 않아요 */}
      {['ok', 'expiring', 'waiting'].includes(s) ? row(t(`bots.svcList.when.${id}`), '', <button type="button" className="btn sm" onClick={() => onAuto(k, level)}>{t(autos.length ? 'bots.svcList.seeAuto' : 'bots.svcList.makeAuto')}</button>) : null}
      {row(t(google ? 'bots.svcList.lastNews' : 'bots.svcList.last'), k.lastEventAt ? agoText(k.lastEventAt) : t('bots.svcList.never'))}
      {google && !far && g?.testing ? row(t('bots.svcList.week'), g.loginAt ? t('bots.svcList.ends', { day: dateText(new Date(Date.parse(g.loginAt) + 7 * 86400e3).toISOString()) }) : '', g.company && !ext.google?.canSet ? null : <button type="button" className="btn sm" onClick={() => onSetup('consent')}>{t('bots.svcList.weekFix')}</button>) : null}
      {who === '' && usable && (id !== 'slack' || conn) ? <p className="svc-one-note svc-one-me">{t('bots.svcList.meNote', { name })} <button type="button" className="link-btn" disabled={!!busy} onClick={tell}>{t('bots.svcList.meTell')}</button></p> : null}
      {who ? row(t('bots.svcList.meIs'), who) : null}
      {id === 'slack' && d?.app?.installed ? <div className="svc-one-row"><b>{t('bots.svcSl.dm')}</b><Toggle checked={!!d.app.dm} label={t('bots.svcSl.dm')} disabled={!!busy} onChange={(on) => act('dm', async () => { await api('POST', `/api/svc-bots/${bot.id}/slack/dm`, { on }); await read.load(); })} /></div> : null}
      {(google ? !far && usable : id !== 'github' && k.connection && d) ? <button type="button" className="svc-one-more" aria-expanded={more} onClick={() => setMore(!more)}><Icon.Right size={12} />{t('bots.autos.more')}</button> : null}
      {more && google ? <div className="svc-one-adv">{row(t('bots.svcList.everyMin'), checked || (lastBad ? t('bots.svcList.checkFail') : last?.at && !last.error ? t('bots.svcGg.lastCheck', { ago: agoText(last.at) }) : ''), <BusyButton className="btn sm" busy={busy === 'check'} disabled={!!busy} onClick={check}>{t('bots.svcList.checkNow')}</BusyButton>)}</div> : null}
      {more && d ? (
        <div className="svc-one-adv">
          {id === 'jira' ? (
            <>
              {conn ? <div className="svc-one-row"><span><b>{t('bots.svcList.prefix')}</b><small>{t('bots.svcList.prefixNote')}</small></span>
                {prefix === null ? <><code>{conn.prefix || '/ohabout'}</code><button type="button" className="btn sm" onClick={() => setPrefix(conn.prefix || '/ohabout')}>{t('bots.svcList.change')}</button></>
                  : <><input className="input sm" autoFocus value={prefix} maxLength={20} aria-label={t('bots.svcList.prefix')} onChange={(e) => setPrefix(e.target.value)} /><button type="button" className="btn sm text" onClick={() => setPrefix(null)}>{t('common.cancel')}</button><BusyButton className="btn sm" busy={busy === 'prefix'} disabled={!prefix.trim() || prefix.trim() === conn.prefix} onClick={() => act('prefix', async () => { await api('PATCH', `/api/svc-connect/jira/${conn.id}`, { prefix: prefix.trim() }); await Promise.all([src.jr.load(), ext.load()]); setPrefix(null); })}>{t('common.save')}</BusyButton></>}
              </div> : null}
              <button type="button" className="svc-one-more" aria-expanded={calls} onClick={() => setCalls(!calls)}><Icon.Right size={12} />{t('bots.svcList.recent')} <small>{(d.deliveries || []).length ? num((d.deliveries || []).length) : ''}</small></button>
              {calls ? <Deliveries list={d.deliveries || []} /> : null}
              {d.manual?.adminText ? <details className="svc-setup-text"><summary>{t('bots.svcList.toAdmin')}</summary><CopyNote text={d.manual.adminText} /></details> : null}
            </>
          ) : null}
          {id !== 'slack' ? row(t('bots.svcList.secret'), '', <BusyButton className="btn sm" busy={busy === 'rotate'} disabled={!!busy || !usable} onClick={() => setAsk('rotate')}>{t('bots.svcList.change')}</BusyButton>) : null}
          {id === 'slack' ? (
            <>
              {d.app?.appUrl ? row(t('bots.svcList.slackApp'), '', <button type="button" className="btn sm" onClick={() => window.room.openExternal(d.app.appUrl)}>{t('bots.svcList.openSettings')}</button>) : null}
              {row(t('bots.svcList.remake'), t('bots.svcList.remakeNote'), <BusyButton className="btn sm" busy={busy === 'remake'} disabled={!!busy || conn?.hasToken === false} onClick={() => setAsk('remake')}>{t('bots.svcList.remakeBtn')}</BusyButton>)}
            </>
          ) : null}
          {id === 'gitlab' && d.manual && !d.manual.secretHidden ? <ManualHook provider="gitlab" manual={d.manual} onToast={onToast} /> : null}
        </div>
      ) : null}
      {ask === 'drop' ? <Confirm title={t('bots.svcList.removeAsk', { name })} danger confirmLabel={t('bots.svcList.remove')} onConfirm={drop} onClose={() => setAsk('')}>{id === 'slack' && d?.app ? t('bots.svcList.removeNoteS') : !google && (k.scopes || []).length ? t('bots.svcList.removeNote') : null}</Confirm> : null}
      {ask === 'rotate' ? <Confirm title={t('bots.svcGl.regenAsk')} danger confirmLabel={t('bots.svcList.change')} onConfirm={rotate} onClose={() => setAsk('')}>{t('bots.svcGl.regenBody', { name })}</Confirm> : null}
      {ask === 'remake' ? <Confirm title={t('bots.svcList.remakeAsk')} danger confirmLabel={t('bots.svcList.remakeBtn')} onClose={() => setAsk('')} onConfirm={() => act('remake', async () => { const r = await api('POST', `/api/svc-bots/${bot.id}/slack/app`, {}); await read.load(); setAsk(''); if (r.installUrl) onWiz('again'); })}>{t('bots.svcList.remakeBody')}</Confirm> : null}
    </div>
  );
}

export default function SvcConnList({ bot, svc, onTab, onToast, user, view = null, onOpenApp = null, onMessageAdmin = null, top: toList = 0 }) {
  const { t } = useT();
  const ext = useBotConnectors(bot, user);
  const has = (id) => ext.on && ext.providers.some((p) => p.id === id);
  const src = useBotSources(bot, has);
  const [wiz, setWiz] = useState(view?.connect ? { id: view.connect, mode: 'connect' } : null);
  const [setup, setSetup] = useState('');
  const [one, setOne] = useState(view?.hooks ? 'hook' : '');
  const [busy, run] = useBusy();
  const top = useRef(null);
  const autosOf = (id) => (svc.triggers[bot.id] || []).filter((x) => x.kind === id);
  // [자동 실행 만들기]: 답장 초안까지 맡겼으면 새 자동 실행도 초안을 써요
  const toAuto = (k, level) => { const a = autosOf(k.provider)[0]; onTab('triggers', a ? { trigger: a.id, jump: Date.now() } : { draft: { type: 'rule', provider: k.provider, ...(k.provider === 'gmail' && level?.[0] !== 'read' ? { replySource: true } : {}) } }); };
  const hooks = (svc.triggers[bot.id] || []).filter((x) => x.kind === 'webhook');
  const audit = useSvcRead(`hookcalls:${bot.id}:${hooks.length}`, async () => ((await window.room.api('GET', `/api/svc-bots/${bot.id}/audit?limit=200`)).entries || []).filter((e) => ['hook_call', 'hook_reject'].includes(e.action)).slice(0, 50), { on: hooks.length > 0, watch: onBot(bot.id) });
  useEffect(() => { if (view?.connect) setWiz({ id: view.connect, mode: 'connect' }); else if (view?.hooks) setOne('hook'); }, [view?.jump, view?.connect, view?.hooks]);
  useEffect(() => { if (toList) setOne(''); }, [toList]);
  const conns = ext.connectors;
  const sorted = sortConns(conns, src);
  // 무엇을 연결했는지 읽은 뒤에만 보여요(읽고 나서 줄이 위로 옮겨 가지 않게). google 은 사람 단위 연결(봇에서는 Gmail·Calendar 를 켜요)
  const rest = ext.error || !ext.loaded ? [] : ext.providers.filter((p) => p.id !== 'google' && !conns.some((k) => k.provider === p.id));
  const cur = sorted.find((k) => k.provider === one) || null;
  const turnOn = (k) => run(`on:${k.provider}`, async () => { try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${k.provider}`, { state: 'on' }); await ext.load(); } catch (e) { onToast(e.message, null, 'error'); } });
  const open = (id) => { setOne(id); requestAnimationFrame(() => top.current?.scrollIntoView?.({ block: 'start' })); };
  const keep = (id) => connKeep(svc.scope, bot.id, id);
  const wizK = wiz ? conns.find((k) => k.provider === wiz.id) || null : null;
  const window_ = (
    <>
      {wiz ? (
        <SvcConnect key={`${wiz.id}:${wiz.mode}`} provider={wiz.id} mode={wiz.mode} bot={bot} k={wizK} conn={wiz.mode === 'link' ? connsOf(wiz.id, src).find((c) => c.id === wizK?.connectionId) || null : null}
          src={src} server={ext.server} admin={ext.admin} email={user?.email || ''} keep={keep(wiz.id)} onToast={onToast} onClose={() => setWiz(null)} drafts={wiz.id === 'gmail' ? draftsOf(autosOf('gmail')) : []}
          onDone={() => Promise.all([ext.load(), wiz.id === 'gmail' ? svc.loadBot?.(bot.id) : null])} onOpen={open} onServer={onOpenApp ? () => onOpenApp('server') : null} onAskAdmin={onMessageAdmin} />
      ) : null}
      {setup ? <GoogleSetup g={src.gg} company={src.gg.st?.company ? ext.google : null} start={setup} onClose={() => setSetup('')} /> : null}
    </>
  );
  if (cur) return <div className="svc-scroll" ref={top}><Detail key={cur.provider} bot={bot} k={cur} src={src} ext={ext} autos={autosOf(cur.provider)} onAuto={toAuto} onBack={() => setOne('')} onWiz={(mode) => setWiz({ id: cur.provider, mode })} onSetup={setSetup} onToast={onToast} />{window_}</div>;
  if (one === 'hook' && hooks.length) {
    return (
      <div className="svc-scroll" ref={top}>
        <div className="svc-one">
          <button type="button" className="svc-one-back" onClick={() => setOne('')}><Icon.Left size={15} />{t('bots.svcList.title')}</button>
          <header className="svc-one-h"><ServiceLogo id="webhook" size={28} /><div><h2>{t('bots.ct.hookTitle')}</h2><small>{t('bots.svcList.hookNote')}</small></div></header>
          {audit.error ? <ErrorLine text={t('bots.svcList.callsFailed')} onRetry={audit.load} /> : null}
          {hooks.map((trg) => <HookRow key={trg.id} bot={bot} trg={trg} calls={audit.data || []} svc={svc} onToast={onToast} onTab={onTab} />)}
        </div>
      </div>
    );
  }
  return (
    <div className="svc-scroll svc-conns" ref={top}>
      {ext.error && !hooks.length && !sorted.length ? <LoadFail error={ext.error} onRetry={ext.load} /> : null}
      {!ext.loaded && !ext.error ? <div className="svc-skel" role="status" aria-label={t('common.loading')}><i /><i /><i /></div> : null}
      {sorted.length || hooks.length ? (
        <section>
          <h3 className="svc-conns-h">{t('bots.svcList.have')}</h3>
          <ul className="svc-conns-list">
            {sorted.map((k) => {
              const l = connText(k, { t, src, name: signName(k.provider, k.providerLabel) });
              const far = isGoogle(k.provider) && !!src.gg.st && !!k.connection?.google && k.connection.google.device !== src.gg.st.device;
              return (
                <li key={k.provider} className={`svc-crow${l.tone ? ` ${l.tone}` : ''}`}>
                  <button type="button" className="svc-crow-main" onClick={() => open(k.provider)}><ServiceLogo id={k.provider} /><span><b>{serviceName(k.provider, k.providerLabel)}</b><small>{l.text}</small></span></button>
                  {l.act === 'on' ? <button type="button" className="btn sm" disabled={!!busy} onClick={() => turnOn(k)}>{t('bots.svcList.turnOn')}</button>
                    : !l.act || ['retry', 'values'].includes(l.act) || far ? <Icon.Right size={14} className="svc-crow-go" />
                      : <button type="button" className="btn sm" onClick={() => setWiz({ id: k.provider, mode: l.state === 'hook' ? 'hook' : againMode(k, src) })}>{t(`bots.svcList.${l.act}`)}</button>}
                </li>
              );
            })}
            {hooks.length ? <li className="svc-crow"><button type="button" className="svc-crow-main" onClick={() => open('hook')}><ServiceLogo id="webhook" /><span><b>{t('bots.ct.hookTitle')}</b><small>{t('bots.svcList.hooks', { n: hooks.length })}</small></span></button><Icon.Right size={14} className="svc-crow-go" /></li> : null}
          </ul>
        </section>
      ) : null}
      {rest.length ? (
        <section>
          <h3 className="svc-conns-h">{t('bots.svcList.can')}</h3>
          <ul className="svc-conns-list">
            {rest.map((p) => {
              const name = serviceName(p.id, p.label);
              const half = keptValue(keep(p.id)); // 도중에 닫은 연결
              const wait = p.id === 'github' && src.gh.data?.pending > 0 && !src.gh.data.repos?.length;
              return (
                <li key={p.id} className={`svc-crow${half || wait ? ' half' : ''}`}>
                  <span className="svc-crow-main"><ServiceLogo id={p.id} /><span><b>{name}</b><small>{half ? t('bots.svcList.half') : wait ? t('bots.svcList.admin') : SERVICE_DOES[p.id] || ''}</small></span></span>
                  <button type="button" className="btn sm" aria-label={`${name} ${t(half || wait ? 'bots.svcList.more' : 'bots.svcWiz.connect')}`} onClick={() => setWiz({ id: p.id, mode: 'connect' })}>{t(half || wait ? 'bots.svcList.more' : 'bots.svcWiz.connect')}</button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {ext.error && (hooks.length || sorted.length) ? <FailRow later error={ext.error} onRetry={ext.load} /> : null}
      {ext.loaded && !ext.error && !ext.providers.length && !hooks.length ? <p className="svc-mut">{t('bots.ct.noProviders')}</p> : null}
      <div className="svc-conns-foot">
        {ext.on && onOpenApp ? <button type="button" className="link-btn" onClick={() => onOpenApp('services')}>{t('bots.svcList.mine')}<Icon.Right size={12} /></button> : null}
        <button type="button" className="link-btn" onClick={() => onTab('chat')}>{t('bots.svcList.askChat')}<Icon.Right size={12} /></button>
      </div>
      {window_}
    </div>
  );
}
