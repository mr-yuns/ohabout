import React, { useEffect, useState } from 'react';
import { AutoTextarea, BusyButton, Confirm, Icon, LoadingText, Menu, MenuItem, Select, Toggle } from '../ui.jsx';
import { SvcGlyph, SvcRoomChip, useBusy } from './ServiceBotParts.jsx';
import { copyText } from '../lib/copy.js';
import { PRESET_LABEL, agoText, connBand, connSub, nextText, providerIcon, triggerTitle, whoLabel } from '../lib/serviceBots.js';
import { connStatusOf } from '../lib/svcText.js';
import { tTable } from '../lib/tTable.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { GithubBotBody, GithubConnect, useGithubBot } from './ServiceBotGithub.jsx';
import { GitlabBotBody, GitlabConnect, gitlabSub, useGitlab, useProviderBot } from './ServiceBotGitlab.jsx';
import { JiraBotBody, JiraConnect, jiraSub, useJira } from './ServiceBotJira.jsx';
import { SlackBotBody, SlackConnect, slackSub, useSlack } from './ServiceBotSlack.jsx';
import { GoogleBotBody, GoogleConnect, googleSub, useGoogle } from './ServiceBotGoogle.jsx';
import { UpkeepCard } from './ServiceBotAuto.jsx';
import { useT } from '../lib/i18n.jsx';

// 봇 자세히의 연결 탭(서비스 봇 설계안 7.3.2, PR 8 틀)과 기억 탭(5절, 7.3, 기억 정리 기록은 PR 13).
// 연결 탭 = 카드 하나에 연결 하나: 아이콘 · 이름 · 상태 칩(연결됨·다시 로그인 필요·관리자 승인 대기·곧 끝남·꺼짐) · 요약 줄 · 부르는 법([복사]) · [관리 ▾].
//   늘 있는 카드: ohabout(채널·다이렉트 메시지에 두기·멘션) · 예약 · 웹훅(받기 주소·서명 비밀값·받은 호출)
//   외부 연결 카드: 서버에 꽂힌 공급자(GitHub·GitLab·Jira·Slack·Gmail·Google Calendar, 공급자 PR)를 이 봇에서 켠 것(GET /api/svc-bots/:id/connectors). 상태는 서버가 정해요.
//   Gmail·Calendar 는 기본 꺼짐이고 이 Mac 의 Google 로그인(키체인)으로 켜요(google 공급자 자체는 사람 단위 연결이라 카드가 없어요).
//   아직 켜지 않은 공급자는 아래 흐린 줄로("○○ 연결하기 →"): 내 연결이 있으면 바로 켜고, 없으면 설정 › 연결로 가요.

export function ConnCard({ icon, title, status = 'ok', sub, how, children, manage = null, band = null, faded = false }) {
  const { t } = useT();
  const chip = connStatusOf(status);
  const ChipIcon = chip.tone === 'ok' ? Icon.Check : chip.tone === 'bad' ? Icon.Info : chip.tone === 'warn' ? Icon.Clock : Icon.Pause;
  return (
    <div className={`svc-conn${faded ? ' faded' : ''}`} data-status={status}>
      <div className="svc-conn-h">
        <span className={`svc-conn-icon${chip.tone ? ` ${chip.tone}` : ''}`} aria-hidden="true">{icon}</span>
        <div className="svc-conn-t">
          <div><b>{title}</b><span className={`svc-st ${chip.tone}`}><ChipIcon size={11} />{chip.label}</span></div>
          {sub && <small>{sub}</small>}
        </div>
        {manage}
      </div>
      {how && <div className="svc-how"><span>{t('bots.hk.how')}</span>{how}</div>}
      {band && <div className={`svc-conn-band ${band.tone || ''}`} role={band.tone === 'bad' ? 'alert' : undefined}>{band.tone === 'bad' ? <Icon.Info size={13} /> : <Icon.Clock size={13} />}<span>{band.text}</span>{band.action}</div>}
      {children}
    </div>
  );
}

function Copyable({ text, onToast, label }) {
  const { t } = useT();
  return (
    <span className="svc-copy">
      <code>{text}</code>
      <button type="button" className="icon-btn sm" aria-label={t('bots.hk.copy')} title={t('bots.hk.copy')} onClick={() => copyText(text).then(() => onToast(label || t('bots.hk.copied')))}><Icon.Copy size={12} /></button>
    </span>
  );
}

const hookRejection = tTable('bots.hk.rej', ['signature', 'too_large', 'rate']);

/** 웹훅 받기 주소 하나: 주소 복사·비밀값 바꾸기·지우기 + 받은 호출(감사 기록 hook_call·hook_reject, 최근 50) */
function HookRow({ bot, trg, calls, svc, onToast, onTab }) {
  const { t } = useT();
  const [secret, setSecret] = useState('');
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, run] = useBusy();
  const rotate = () => run('rotate', async () => {
    try { const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers/${trg.id}/rotate`, {}); setSecret(r.hook.secret); onToast(t('bots.hk.rotated')); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const drop = () => run('drop', async () => {
    try { await window.room.api('DELETE', `/api/svc-bots/${bot.id}/triggers/${trg.id}`); await svc.loadBot(bot.id); onToast(t('bots.hk.deleted')); } catch (e) { onToast(e.message, null, 'error'); } finally { setDeleting(false); }
  });
  const mine = calls.filter((c) => String(c.extId) === String(trg.id));
  return (
    <div className="svc-hook">
      <div className="svc-hook-h">
        <Icon.Hook size={13} />
        <b>{PRESET_LABEL[trg.hook?.preset] || PRESET_LABEL.generic}{trg.action === 'raw' ? ` · ${t('bots.hk.raw')}` : ''}</b>
        <span className="svc-mut">{trg.hook?.lastAt ? t('bots.hk.last', { ago: agoText(trg.hook.lastAt) }) : t('bots.hk.noneYet')}</span>
        <span className="grow" />
        <button type="button" className="btn sm" onClick={() => copyText(trg.hook?.url || '').then(() => onToast(t('bots.hk.urlCopied')))}><Icon.Copy size={12} />{t('bots.hk.copyUrl')}</button>
        <button type="button" className="btn sm" disabled={!!busy} onClick={rotate}>{t('bots.hk.rotate')}</button>
        <button type="button" className="btn sm danger-text" disabled={!!busy} onClick={() => setDeleting(true)}>{t('bots.action.delete')}</button>
      </div>
      {deleting && <Confirm title={t('bots.hk.deleteAsk')} danger confirmLabel={t('bots.action.delete')} onConfirm={drop} onClose={() => setDeleting(false)} />}
      {secret && <div className="svc-hook-once"><div><span>{t('bots.hk.newSecret')}</span><code>{secret}</code><button type="button" className="btn sm" onClick={() => copyText(secret).then(() => onToast(t('bots.svcChat.secretCopied')))}><Icon.Copy size={12} />{t('bots.hk.copy')}</button></div><small><Icon.Lock size={11} />{t('bots.hk.once')}{trg.hook?.preset === 'generic' && t('bots.hk.hmac')}</small></div>}
      <button type="button" className="link-btn svc-hook-more" onClick={() => setOpen(!open)}>{t('bots.hk.calls', { n: mine.length, open })}</button>
      {open && (
        <div className="svc-calls">
          {!mine.length && <small className="svc-mut">{t('bots.hk.noCalls')}</small>}
          {mine.map((c) => {
            const [code, ...rest] = String(c.detail || '').split(':');
            const ok = code === '202' && !['event', 'project', 'branch', 'nothing_to_post', 'paused'].includes(rest[0]);
            return (
              <div key={c.id} className="svc-call">
                <span>{agoText(c.at)}</span>
                <span className={`svc-code${c.action === 'hook_reject' ? ' bad' : ok ? ' ok' : ''}`}>{c.action === 'hook_reject' ? t('bots.hk.reject') : ok ? t('bots.hk.accepted') : t('bots.hk.filtered')}</span>
                {c.action === 'hook_reject' ? <span>{hookRejection[code] || code}</span> : <code>{rest.join(':') || code}</code>}
              </div>
            );
          })}
          <button type="button" className="link-btn" onClick={() => onTab('triggers', { trigger: trg.id })}>{t('bots.homeTab.editInTab')} <Icon.Right size={11} /></button>
        </div>
      )}
    </div>
  );
}

/** GitHub 카드 요약 줄(목업 07): "ohabout-acme 앱 · 저장소 2 · 내 계정 @kim" */
const githubSub = (k, d) => [k.connection?.extAccount ? tNow('bots.ct.ghApp', { name: k.connection.extAccount }) : '', tNow('bots.ct.ghRepos', { n: (k.scopes || []).length }), d?.account ? tNow('bots.ct.ghAccount', { name: d.account }) : ''].filter(Boolean).join(' · ');

/** 이 봇에서 켠 외부 연결 하나(공급자 카드) */
export function ProviderCard({ bot, k, onToast, onReload, onOpenSettings, gh = null, glBot = null, jrBot = null, slBot = null, gg = null }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const [busy, run] = useBusy();
  const G = Icon[providerIcon(k.provider)] || Icon.Plug;
  // Slack 은 카드 안(SlackBotBody)이 설치·관리자 승인·토큰 취소 띠를 따로 그려요(설치 전도 '끊김'으로 보이지 않게)
  // Gmail·Calendar 도 카드 안(GoogleBotBody)이 다시 로그인·테스트 모드 띠를 그려요
  const band = (k.provider === 'slack' && slBot) || (['gmail', 'calendar'].includes(k.provider) && gg) ? (k.status === 'off' ? connBand(k) : null) : connBand(k);
  const toggle = (state) => run('state', async () => {
    try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${k.provider}`, { state }); await onReload(); onToast(t(state === 'on' ? 'bots.ct.on' : 'bots.ct.off', { label: k.providerLabel })); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const drop = () => run('drop', async () => {
    try { await window.room.api('DELETE', `/api/svc-bots/${bot.id}/connectors/${k.provider}`); await onReload(); onToast(t('bots.ct.dropped', { label: k.providerLabel })); } catch (e) { onToast(e.message, null, 'error'); }
  });
  // Gmail·Calendar 는 부를 수 없어 복사할 부르는 말이 없어요(서버 how 는 설명 글)
  const how = ['gmail', 'calendar'].includes(k.provider) ? <span className="svc-mut">{(k.how || []).join(' · ')}</span>
    : (k.how || []).length
    ? <>{k.how.map((h, i) => <React.Fragment key={h}>{i > 0 && <span className="svc-mut">{t('bots.ct.or')}</span>}<Copyable text={h} onToast={onToast} /></React.Fragment>)}</>
    : <span className="svc-mut">{t('bots.ct.cantCallEvents')}</span>;
  const action = k.status === 'relogin' ? <button type="button" className="btn sm" onClick={onOpenSettings}>{t('bots.ct.openConn')}</button>
    : k.status === 'off' ? <button type="button" className="btn sm" disabled={!!busy} onClick={() => toggle('on')}>{t('bots.homeTab.turnOn')}</button>
      : k.status === 'expiring' && ['gitlab', 'jira'].includes(k.provider) ? <button type="button" className="btn sm" onClick={onOpenSettings}>{t('bots.ct.changeToken')}</button> : null;
  return (
    <ConnCard icon={<G size={17} />} title={k.providerLabel} status={k.status} sub={k.provider === 'github' ? githubSub(k, gh?.data) : k.provider === 'gitlab' && glBot ? gitlabSub(k, glBot.data) : k.provider === 'jira' && jrBot ? jiraSub(k, jrBot.data) : k.provider === 'slack' && slBot ? slackSub(k, slBot.data) : ['gmail', 'calendar'].includes(k.provider) ? googleSub(k, gg) : connSub(k)} how={how} band={band ? { ...band, action } : null}
      manage={(
        <>
          <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>{t('bots.ct.manage')}<Icon.Down size={12} /></button>
          {menu && (
            <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={220} label={t('bots.ct.manageLabel', { label: k.providerLabel })}>
              {k.state === 'on'
                ? <MenuItem icon={<Icon.Pause size={14} />} onClick={() => { setMenu(null); toggle('off'); }}>{t('bots.ct.offBot')}</MenuItem>
                : <MenuItem icon={<Icon.Play size={14} />} onClick={() => { setMenu(null); toggle('on'); }}>{t('bots.setup.action.turnOnHere')}</MenuItem>}
              <MenuItem icon={<Icon.Gear size={14} />} onClick={() => { setMenu(null); onOpenSettings(); }}>{t('bots.ct.viewInSettings')}</MenuItem>
              <MenuItem icon={<Icon.Trash size={14} />} danger onClick={() => { setMenu(null); drop(); }}>{t('bots.ct.removeBot')}</MenuItem>
            </Menu>
          )}
        </>
      )}>
      {k.provider === 'github' && gh && <GithubBotBody bot={bot} k={k} gh={gh} onToast={onToast} onReload={onReload} />}
      {k.provider === 'gitlab' && glBot && <GitlabBotBody bot={bot} k={k} glBot={glBot} onToast={onToast} onReload={onReload} />}
      {k.provider === 'jira' && jrBot && <JiraBotBody bot={bot} k={k} jrBot={jrBot} onToast={onToast} onReload={onReload} />}
      {k.provider === 'slack' && slBot && k.state === 'on' && <SlackBotBody bot={bot} slBot={slBot} onToast={onToast} onReload={onReload} />}
      {['gmail', 'calendar'].includes(k.provider) && gg && <GoogleBotBody bot={bot} k={k} g={gg} onToast={onToast} onReload={onReload} />}
      {!['github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar'].includes(k.provider) && (k.scopes || []).length > 0 && (
        <div className="svc-conn-list">
          {k.scopes.map((x) => <div key={x} className="svc-conn-row"><G size={13} /><code className="svc-scope">{x}</code></div>)}
        </div>
      )}
    </ConnCard>
  );
}

/**
 * 외부 연결 자료: 이 봇의 연결과 서버 공급자·내 연결(설정 › 연결과 같은 GET /api/svc-connect).
 * 서버가 외부 연결을 켜지 않았으면(features.svcBotConnectors 없음) 부르지 않아요.
 */
function useBotConnectors(bot, user) {
  const on = user?.features?.svcBotConnectors === true;
  const [state, setState] = useState({ connectors: [], providers: [], mine: [], loaded: !on });
  const load = async () => {
    if (!on) return;
    const [k, c] = await Promise.all([
      window.room.api('GET', `/api/svc-bots/${bot.id}/connectors`).catch(() => null),
      window.room.api('GET', '/api/svc-connect').catch(() => null),
    ]);
    setState({ connectors: k?.connectors || [], providers: c?.providers || [], mine: [...(c?.mine || []), ...(c?.serverConnections || [])], loaded: true });
  };
  useEffect(() => {
    void load();
    const off = window.room.onEvent?.((msg) => { if ((msg?.type === 'svc.changed' && msg.botId === bot.id) || msg?.type === 'svc.connections') void load(); });
    return () => off?.();
  }, [bot.id, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, on, load };
}

export function ServiceBotConnections({ bot, svc, rooms, roomTitle, onTab, onToast, user, onOpenSettings = () => {}, view = null }) {
  const { t } = useT();
  const [removingRoom, setRemovingRoom] = useState(null);
  const [audit, setAudit] = useState([]);
  const [pick, setPick] = useState('');
  const [menu, setMenu] = useState(null);
  const [ohMenu, setOhMenu] = useState(null);
  const [busy, run] = useBusy();
  const [flow, setFlow] = useState(view?.connect || null); // 그 자리에서 이어 가는 공급자 연결 흐름(GitHub·GitLab·Jira)
  const ext = useBotConnectors(bot, user);
  const has = (id) => ext.on && ext.providers.some((p) => p.id === id);
  const gh = useGithubBot(bot, has('github'));
  const gl = useGitlab(has('gitlab'));
  const glBot = useProviderBot('gitlab', bot, has('gitlab'));
  const jr = useJira(has('jira'));
  const jrBot = useProviderBot('jira', bot, has('jira'));
  const sl = useSlack(has('slack'));
  const slBot = useProviderBot('slack', bot, has('slack'));
  const gg = useGoogle(has('gmail') || has('calendar'));
  const triggers = svc.triggers[bot.id] || [];
  const hooks = triggers.filter((t) => t.kind === 'webhook');
  const schedules = triggers.filter((t) => t.kind === 'schedule');
  const mention = triggers.find((t) => t.kind === 'mention');
  const places = bot.places || [];
  useEffect(() => { window.room.api('GET', `/api/svc-bots/${bot.id}/audit?limit=200`).then((r) => setAudit((r.entries || []).filter((e) => ['hook_call', 'hook_reject'].includes(e.action)).slice(0, 50)), () => {}); }, [bot.id, triggers.length]);
  const placeable = rooms.filter((r) => !r.archived && !places.some((p) => p.roomId === r.id));
  const place = () => run('place', async () => {
    try { await window.room.api('PUT', `/api/rooms/${Number(pick)}/svc-bots/mine`, { botId: bot.id }); setPick(''); await svc.reloadBot(bot.id); onToast(t('bots.ct.placed', { room: roomTitle(Number(pick)) })); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const unplace = (roomId) => run(`un:${roomId}`, async () => {
    try { await window.room.api('DELETE', `/api/rooms/${roomId}/svc-bots/${bot.id}`); await svc.reloadBot(bot.id); onToast(t('bots.ct.unplaced', { room: roomTitle(roomId) })); } catch (e) { onToast(e.message, null, 'error'); } finally { setRemovingRoom(null); }
  });
  const setMention = (on) => run('mention', async () => {
    try {
      if (mention) await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${mention.id}`, { state: on ? 'on' : 'paused' });
      else if (on) await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers`, { kind: 'mention' });
      await svc.loadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  // 아직 이 봇에서 켜지 않은 공급자: 내 연결(또는 서버 연결)이 있으면 바로 켜고, 없으면 설정 › 연결에서 먼저 이어요
  const enable = (p) => run(`en:${p.id}`, async () => {
    if (['github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar'].includes(p.id)) { setFlow(p.id); return; } // 앱 설치·저장소/프로젝트 고르기·Google 로그인을 이 자리에서
    const conn = ext.mine.find((c) => c.provider === p.id && ['ok', 'expiring'].includes(c.status));
    if (!conn) { onOpenSettings(); return; }
    try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${p.id}`, { connectionId: conn.id }); await ext.load(); onToast(t('bots.ct.enabled', { label: p.label })); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const mentionOn = !mention || mention.state === 'on'; // 멘션 트리거가 없으면 서버는 기본으로 받아요(봇이 켜져 있으면)
  const rest = ext.providers.filter((p) => p.id !== 'google' && !ext.connectors.some((k) => k.provider === p.id)); // google 은 사람 단위 연결(봇에서는 Gmail·Calendar 를 켜요)
  const count = 1 + (schedules.length ? 1 : 0) + (hooks.length ? 1 : 0) + ext.connectors.length;
  const schedOn = schedules.filter((t) => t.state === 'on');
  const next = schedOn.map((t) => t.nextAt).filter(Boolean).sort()[0];
  return (
    <div className="svc-scroll">
      <div className="svc-conn-top">
        <span className="svc-mut">{t('bots.ct.count', { n: count })}</span>
        <span className="grow" />
        <button type="button" className="link-btn" onClick={onOpenSettings}>{t('bots.ct.openConn')}</button>
        <button type="button" className="btn sm primary" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.Plus size={13} />{t('bots.ct.add')}</button>
        {menu && (
          <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={240} label={t('bots.ct.add')}>
            {rest.map((p) => { const G = Icon[providerIcon(p.id)] || Icon.Plug; return <MenuItem key={p.id} icon={<G size={14} />} onClick={() => { setMenu(null); enable(p); }}>{t('bots.ct.connectP', { label: p.label })}</MenuItem>; })}
            <MenuItem icon={<Icon.Hook size={14} />} onClick={() => { setMenu(null); onTab('triggers', { draft: { type: 'webhook', preset: 'generic', action: 'ai', room: null, instructions: '' } }); }}>{t('bots.ct.makeHook')}</MenuItem>
            <MenuItem icon={<Icon.Clock size={14} />} onClick={() => { setMenu(null); onTab('triggers', { draft: { type: 'schedule', action: 'ai', room: null, instructions: '' } }); }}>{t('bots.ct.makeSched')}</MenuItem>
            <MenuItem icon={<Icon.Chat size={14} />} onClick={() => { setMenu(null); onTab('chat'); }}>{t('bots.ct.askChat')}</MenuItem>
          </Menu>
        )}
      </div>
      <ConnCard icon={<SvcGlyph size={17} />} title={t('bots.ct.ohTitle')} status={mentionOn || places.length ? 'ok' : 'off'} sub={t('bots.ct.ohSub', { n: places.length, who: whoLabel(bot.whoCanAsk) })}
        how={mentionOn ? <Copyable text={t('bots.ct.mentionCopy', { name: bot.name })} onToast={onToast} /> : <span className="svc-mut">{t('bots.ct.mentionOff')}</span>}
        manage={(
          <>
            <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={!!ohMenu} onClick={(e) => setOhMenu(ohMenu ? null : e.currentTarget)}>{t('bots.ct.manage')}<Icon.Down size={12} /></button>
            {ohMenu && (
              <Menu anchor={ohMenu} align="right" onClose={() => setOhMenu(null)} width={220} label={t('bots.ct.ohManage')}>
                <MenuItem icon={mentionOn ? <Icon.Pause size={14} /> : <Icon.Play size={14} />} disabled={!!busy} onClick={() => { setOhMenu(null); setMention(!mentionOn); }}>{mentionOn ? t('bots.ct.mentionTurnOff') : t('bots.ct.mentionTurnOn')}</MenuItem>
                <MenuItem icon={<Icon.Gear size={14} />} onClick={() => { setOhMenu(null); onTab('settings'); }}>{t('bots.ct.openBotSettings')}</MenuItem>
              </Menu>
            )}
          </>
        )}>
        <div className="svc-conn-list">
          {places.map((p) => (
            <div key={p.roomId} className="svc-conn-row">
              <SvcRoomChip id={p.roomId} title={roomTitle(p.roomId)} />
              <span className="svc-mut">{t('bots.ct.placedAgo', { ago: agoText(p.placedAt) })}</span>
              <span className="grow" />
              <button type="button" className="btn sm text" disabled={!!busy} onClick={() => setRemovingRoom(p.roomId)}>{t('bots.dlg.remove')}</button>
            </div>
          ))}
          {removingRoom !== null && <Confirm title={t('bots.ct.unplaceAsk', { room: roomTitle(removingRoom) })} confirmLabel={t('bots.dlg.remove')} onConfirm={() => unplace(removingRoom)} onClose={() => setRemovingRoom(null)} />}
          <div className="svc-conn-row">
            <Select size="sm" value={pick} onChange={setPick} placeholder={t('bots.ct.placePh')} aria-label={t('bots.ct.placeAria')} scratch
              options={placeable.map((r) => ({ value: String(r.id), label: r.title || t('bots.ct.noName'), group: r.dm ? t('nav.lists.dm') : t('nav.lists.channel') }))} />
            <button type="button" className="btn sm" disabled={!pick || !!busy} onClick={place}><Icon.Plus size={12} />{t('bots.ct.placeBtn')}</button>
            <small className="svc-mut">{t('bots.ct.oneEach')}</small>
            <span className="grow" />
            <label className="svc-inline"><span>{t('bots.ct.mentionCall')}</span><Toggle checked={mentionOn} label={t('bots.ct.mentionCall')} disabled={!!busy} onChange={setMention} /></label>
          </div>
        </div>
      </ConnCard>
      {ext.connectors.map((k) => <ProviderCard key={k.provider} bot={bot} k={k} onToast={onToast} onReload={ext.load} onOpenSettings={onOpenSettings} gh={k.provider === 'github' ? gh : null} glBot={k.provider === 'gitlab' ? glBot : null} jrBot={k.provider === 'jira' ? jrBot : null} slBot={k.provider === 'slack' ? slBot : null} gg={['gmail', 'calendar'].includes(k.provider) ? gg : null} />)}
      {flow === 'github' && !ext.connectors.some((k) => k.provider === 'github') && (
        <ConnCard icon={<Icon.Branch size={17} />} title={t('bots.ct.ghTitle')} status="off" sub={gh.data?.app ? t('bots.ct.ghSub', { slug: gh.data.app.slug }) : t('bots.ct.ghServerApp')}
          manage={<button type="button" className="btn sm text" onClick={() => setFlow(null)}>{t('common.close')}</button>}>
          <GithubConnect bot={bot} gh={gh} onToast={onToast} onDone={async () => { setFlow(null); await ext.load(); }} />
        </ConnCard>
      )}
      {flow === 'gitlab' && !ext.connectors.some((k) => k.provider === 'gitlab') && (
        <ConnCard icon={<Icon.Branch size={17} />} title={t('bots.ct.glTitle')} status="off" sub={(gl.data?.connections || []).length ? t('bots.ct.glSub', { hosts: gl.data.connections.map((c) => c.host).join(', ') }) : t('bots.ct.glNone')}
          manage={<button type="button" className="btn sm text" onClick={() => setFlow(null)}>{t('common.close')}</button>}>
          <GitlabConnect bot={bot} gl={gl} onToast={onToast} onDone={async () => { setFlow(null); await ext.load(); await glBot.load(); }} />
        </ConnCard>
      )}
      {flow === 'jira' && !ext.connectors.some((k) => k.provider === 'jira') && (
        <ConnCard icon={<Icon.Ticket size={17} />} title={t('bots.ct.jiraTitle')} status="off" sub={(jr.data?.connections || []).length ? t('bots.ct.jiraSub', { hosts: jr.data.connections.map((c) => c.host).join(', ') }) : t('bots.ct.jiraNone')}
          manage={<button type="button" className="btn sm text" onClick={() => setFlow(null)}>{t('common.close')}</button>}>
          <JiraConnect bot={bot} jr={jr} onToast={onToast} onDone={async () => { setFlow(null); await ext.load(); await jrBot.load(); }} />
        </ConnCard>
      )}
      {flow === 'slack' && !ext.connectors.some((k) => k.provider === 'slack') && (
        <ConnCard icon={<Icon.Hash size={17} />} title={t('bots.ct.slackTitle')} status="off" sub={(sl.data?.connections || []).length ? t('bots.ct.slackSub', { names: sl.data.connections.map((c) => c.teamName).join(', ') }) : t('bots.ct.slackNone')}
          manage={<button type="button" className="btn sm text" onClick={() => setFlow(null)}>{t('common.close')}</button>}>
          <SlackConnect bot={bot} sl={sl} slBot={slBot} onToast={onToast} onDone={async () => { setFlow(null); await ext.load(); await slBot.load(); }} />
        </ConnCard>
      )}
      {['gmail', 'calendar'].includes(flow) && !ext.connectors.some((k) => k.provider === flow) && (
        <ConnCard icon={flow === 'gmail' ? <Icon.Mail size={17} /> : <Icon.Calendar size={17} />} title={flow === 'gmail' ? t('bots.ct.gmailTitle') : t('bots.ct.calTitle')} status="off"
          sub={gg.st?.connected ? t('bots.ct.googleSub', { email: gg.st.email, testing: !!gg.st.testing }) : t('bots.ct.googleNone')}
          manage={<button type="button" className="btn sm text" onClick={() => setFlow(null)}>{t('common.close')}</button>}>
          <GoogleConnect bot={bot} provider={flow} g={gg} onToast={onToast} onDone={async () => { setFlow(null); await ext.load(); }} />
        </ConnCard>
      )}
      <ConnCard icon={<Icon.Clock size={17} />} title={t('bots.ct.schedTitle')} status={schedOn.length ? 'ok' : 'off'}
        sub={schedules.length ? t('bots.ct.schedSub', { n: schedules.length, next: next ? nextText(next) : '' }) : t('bots.ct.schedNone')} how={<span className="svc-mut">{t('bots.ct.cantCallTime')}</span>}>
        <div className="svc-conn-list">
          {schedules.map((trg) => (
            <div key={trg.id} className="svc-conn-row">
              <Icon.Clock size={13} />
              <span>{triggerTitle(trg, bot.name)}</span>
              <span className="svc-mut">{trg.state === 'on' ? (trg.nextAt ? t('bots.homeTab.next', { when: nextText(trg.nextAt) }) : '') : t('bots.paused')}</span>
              <span className="grow" />
              <button type="button" className="btn sm text" onClick={() => onTab('triggers', { trigger: trg.id })}>{t('bots.homeTab.editInTab')}</button>
            </div>
          ))}
          {!schedules.length && <button type="button" className="btn sm" onClick={() => onTab('triggers', { draft: { type: 'schedule', action: 'ai', room: null, instructions: '' } })}><Icon.Plus size={12} />{t('bots.ct.makeSched')}</button>}
        </div>
      </ConnCard>
      <ConnCard icon={<Icon.Hook size={17} />} title={t('bots.ct.hookTitle')} status={hooks.length ? 'ok' : 'off'}
        sub={hooks.length ? t('bots.ct.hookSub', { n: hooks.length }) : t('bots.ct.hookNone')} how={<span>{t('bots.ct.hookHow')}</span>}>
        <div className="svc-conn-list">
          {hooks.map((trg) => <HookRow key={trg.id} bot={bot} trg={trg} calls={audit} svc={svc} onToast={onToast} onTab={onTab} />)}
          {!hooks.length && <button type="button" className="btn sm" onClick={() => onTab('triggers', { draft: { type: 'webhook', preset: 'generic', action: 'ai', room: null, instructions: '' } })}><Icon.Plus size={12} />{t('bots.ct.hookMake')}</button>}
        </div>
      </ConnCard>
      {ext.on && ext.loaded && (
        <div className="svc-conn-more">
          {rest.filter((p) => p.id !== flow).map((p) => {
            const G = Icon[providerIcon(p.id)] || Icon.Plug;
            const mine = ext.mine.some((c) => c.provider === p.id && ['ok', 'expiring'].includes(c.status)); // 켤 수 있는 내 연결(관리자 승인 대기·다시 로그인 필요는 설정 › 연결에서 먼저)
            return (
              <button key={p.id} type="button" className="svc-conn-ghost" disabled={!!busy} onClick={() => enable(p)}>
                <G size={15} /><span>{t('bots.ct.connectP', { label: p.label })}</span><small>{p.id === 'github' ? (gh.data?.app ? t('bots.ct.sub.ghApp') : t('bots.ct.sub.ghNone')) : p.id === 'gitlab' ? ((gl.data?.connections || []).length ? t('bots.ct.sub.glHas') : t('bots.ct.sub.glNew')) : p.id === 'jira' ? ((jr.data?.connections || []).length ? t('bots.ct.sub.jiraHas') : t('bots.ct.sub.glNew')) : p.id === 'slack' ? ((sl.data?.connections || []).length ? t('bots.ct.sub.slackHas') : t('bots.ct.sub.slackNew')) : ['gmail', 'calendar'].includes(p.id) ? (gg.st?.connected ? t('bots.ct.sub.googleOn', { email: gg.st.email }) : t('bots.ct.sub.googleNew')) : mine ? t('bots.ct.sub.mine') : t('bots.ct.sub.first')}</small><Icon.Right size={13} />
              </button>
            );
          })}
          {!ext.providers.length && <p className="svc-mut svc-conn-empty"><Icon.Plug size={14} />{t('bots.ct.noProviders')}</p>}
        </div>
      )}
    </div>
  );
}

// ---------- 기억 탭

function FileCard({ title, sub, text, editing, draft, setDraft, onEdit, onSave, onCancel, actions = null, band = null, busy }) {
  const { t } = useT();
  return (
    <div className="svc-file">
      <div className="svc-file-h">
        <Icon.Doc size={16} />
        <div><b>{title}</b><small>{sub}</small></div>
        <span className="grow" />
        {actions}
        {!editing && <button type="button" className="btn sm" onClick={onEdit}><Icon.Edit size={12} />{t('common.edit')}</button>}
      </div>
      {band}
      {editing
        ? (
          <div className="svc-file-edit">
            <AutoTextarea className="svc-file-input" min={120} max={520} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={t('bots.mem.editAria', { title })} />
            <div className="svc-file-f"><button type="button" className="btn sm text" onClick={onCancel}>{t('common.cancel')}</button><button type="button" className="btn sm primary" disabled={!!busy} onClick={onSave}>{t('common.save')}</button></div>
          </div>
        )
        : <pre className="svc-file-body">{text || t('bots.mem.empty')}</pre>}
    </div>
  );
}

export function ServiceBotMemory({ bot, svc, onToast, now }) {
  const { t } = useT();
  const [files, setFiles] = useState(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, run] = useBusy();
  const load = () => window.room.svcBotFiles(bot.id).then(setFiles, (e) => setError(e.message));
  useEffect(() => { void load(); }, [bot.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const prepare = () => act('prep', () => window.room.svcBotPrepare(bot.id));
  const revert = () => act('revert', () => window.room.svcBotRevertMemory(bot.id), t('bots.mem.reverted'));
  const memoryOk = () => act('ok', () => window.room.svcBotMemoryOk(bot.id));
  const act = (key, fn, done) => run(key, async () => {
    try { await fn(); await load(); setEdit(''); void svc?.reloadBot(bot.id); if (done) onToast(done); } catch (e) { onToast(e.message, null, 'error'); }
  });
  if (bot.thisMac === false) {
    return <div className="svc-scroll"><div className="svc-note"><Icon.Info size={14} /><span>{t('bots.mem.remoteNote')}</span></div></div>;
  }
  if (error) return <div className="svc-scroll"><p role="alert" className="hint warn">{error}</p></div>;
  if (!files) return <div className="svc-loading" role="status"><LoadingText text={t('common.loading')} /></div>;
  if (!files.exists) {
    return (
      <div className="svc-scroll">
        <div className="svc-note"><Icon.Info size={14} /><span>{t('bots.mem.noFolder')}</span>
          <BusyButton className="btn sm" busy={busy === 'prep'} busyText={t('bots.dlg.creating')} disabled={!!busy} onClick={prepare}>{t('bots.mem.makeFolder')}</BusyButton></div>
      </div>
    );
  }
  const open = (which, text) => { setEdit(which); setDraft(text); };
  return (
    <div className="svc-scroll">
      <FileCard title="SOUL.md" sub={t('bots.mem.soulSub')} text={files.soul} editing={edit === 'soul'} draft={draft} setDraft={setDraft} busy={busy}
        onEdit={() => open('soul', files.soul)} onCancel={() => setEdit('')} onSave={() => act('soul', () => window.room.svcBotWriteSoul(bot.id, draft), t('bots.mem.soulSaved'))} />
      <FileCard title="MEMORY.md" sub={t('bots.mem.memSub')} text={files.memory} editing={edit === 'memory'} draft={draft} setDraft={setDraft} busy={busy}
        onEdit={() => open('memory', files.memory)} onCancel={() => setEdit('')} onSave={() => act('memory', () => window.room.svcBotWriteMemory(bot.id, draft), t('bots.mem.memSaved'))}
        actions={files.canRevert && <BusyButton className="btn sm" busy={busy === 'revert'} busyText={t('bots.mem.reverting')} disabled={!!busy} onClick={revert}><Icon.Undo size={12} />{t('bots.undo')}</BusyButton>}
        band={files.memoryReview && (
          <div className="svc-band warn">
            <Icon.Shield size={14} /><span>{t('bots.mem.warn')}</span>
            <span className="grow" />
            {files.canRevert && <BusyButton className="btn sm" busy={busy === 'revert'} busyText={t('bots.mem.reverting')} disabled={!!busy} onClick={revert}>{t('bots.undo')}</BusyButton>}
            <BusyButton className="btn sm primary" busy={busy === 'ok'} busyText={t('bots.mem.checking')} disabled={!!busy} onClick={memoryOk}>{t('bots.mem.ok')}</BusyButton>
          </div>
        )} />
      <UpkeepCard bot={bot} svc={svc} onToast={onToast} onReload={load} now={now} />
    </div>
  );
}
