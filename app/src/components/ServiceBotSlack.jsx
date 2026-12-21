import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, Modal, RetryButton, Select, Toggle } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { copyText } from '../lib/copy.js';
import { agoText } from '../lib/serviceBots.js';
import { connStatusOf } from '../lib/svcText.js';
import { tSlots } from '../lib/tSlots.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';

// Slack 연결 화면(서비스 봇 설계안 4.3 Slack·7.3.2·7.9, 목업 07·42, 9절 PR 11). 서버는 server/src/connectors/slack.js 예요.
//   useSlack          설정 › 연결·봇 화면이 함께 쓰는 내 Slack 워크스페이스 자료(GET /api/svc-connect/slack)
//   SlackTokenDialog  구성 토큰 붙여 넣기 창(목업 42: ① api.slack.com/apps 열기 ② Refresh Token 복사 ③ 붙여 넣기 → 서버가 바로 갱신해 확인)
//   SlackMineRows     설정 › 연결 › 내 연결: 워크스페이스(구성 토큰 보관 중·봇 앱 n개)·[다른 워크스페이스 더하기]·[토큰 잊기]·[토큰 붙여 넣기]·[끊기], [Slack 계정 잇기]
//   SlackConnect      아직 켜지 않은 봇의 [Slack 연결] 흐름(워크스페이스 → 봇 앱 만들기 → Slack에서 설치 → 채널에 초대, 단계 점)
//   SlackBotBody      봇 연결 탭 Slack 카드 안: 설치·관리자 승인·토큰 취소 띠, 들어간 채널(/invite 안내), DM 받기, [Slack에서 앱 열기]
//   SlackRuleFields   트리거 규칙 시트의 Slack 칸(채널 새 글: 채널·낱말·스레드 답·내 글 빼기)
// 토큰은 서버에 잠가 두고 화면에는 다시 보이지 않아요. 에이전트에게도 건네지 않아요.

const open = (url) => window.room.openExternal(url);
const CONFIG_RE = /^xoxe-[0-9]-[A-Za-z0-9-]{20,400}$/;

/** 설정 › 연결·봇 화면이 함께 쓰는 Slack 자료 */
export function useSlack(enabled) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    if (!enabled) return;
    try { setData(await window.room.api('GET', '/api/svc-connect/slack')); } catch { setData(null); }
  }, [enabled]);
  useEffect(() => {
    void load();
    if (!enabled) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections') void load(); });
  }, [enabled, load]);
  return { data, load };
}

/** 구성 토큰 붙여 넣기 창(목업 42) */
export function SlackTokenDialog({ appsUrl = 'https://api.slack.com/apps', onClose, onToast, onSaved }) {
  const { t } = useT();
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, run] = useBusy();
  const tok = token.trim();
  const bad = !!tok && !CONFIG_RE.test(tok);
  const save = () => run('save', async () => {
    setError('');
    try {
      const r = await window.room.api('POST', '/api/svc-connect/slack', { token: tok });
      setOk(r.message);
      onToast(`${r.message}${r.linked ? t('bots.svcSl.linked') : ''}.`);
      onSaved?.(r.connection);
      onClose();
    } catch (e) { setError(e.message); }
  });
  const step = (n, done, title, body) => (
    <div className={`sl-step${done ? ' done' : ''}`}>
      <i aria-hidden="true">{done ? <Icon.Check size={11} /> : n}</i>
      <div><b>{title}</b>{body}</div>
    </div>
  );
  return (
    <Modal title={t('bots.svcSl.title')} desc={t('bots.svcSl.desc')} icon={<Icon.Hash size={18} />} onClose={onClose} lockOutside={!!busy}
      foot={<><button type="button" className="btn text" onClick={onClose}>{t('bots.svcGh.cancel')}</button><BusyButton className="btn primary" busy={busy === 'save'} busyText={t('bots.svcGl.checking')} disabled={!tok || bad || !!busy} onClick={save}>{t('bots.svcGh.connect')}</BusyButton></>}>
      <div className="sl-token">
        {step(1, true, t('bots.svcSl.s1'), <><small className="svc-mut">{t('bots.svcSl.s1a')}</small><button type="button" className="btn sm" onClick={() => open(appsUrl)}><Icon.Out size={12} />{t('bots.svcSl.s1b')}</button></>)}
        {step(2, true, t('bots.svcSl.s2'), <small className="svc-mut">{tSlots(t, 'bots.svcSl.s2a', { b: <b>Refresh Token</b> })}</small>)}
        {step(3, false, t('bots.svcSl.s3'), (
          <>
            <input className={`input mono${bad ? ' bad' : ''}`} type="password" value={token} placeholder="xoxe-1-…" onChange={(e) => setToken(e.target.value)} aria-label={t('bots.svcSl.tokenAria')} aria-invalid={bad} autoComplete="off" />
            {bad && <small className="conn-bad">{t('bots.svcSl.badToken')}</small>}
            {ok && <small className="conn-ok"><Icon.Check size={11} />{ok}</small>}
          </>
        ))}
        <div className="svc-note"><Icon.Lock size={13} /><span>{t('bots.svcSl.tokenNote')}</span></div>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** 설정 › 연결 › 내 연결의 Slack 줄들(7.9) */
export function SlackMineRows({ sl, onToast, onDrop }) {
  const { t } = useT();
  const d = sl.data;
  const [dialog, setDialog] = useState(false);
  const [sure, setSure] = useState(null);
  const [busy, run] = useBusy();
  if (!d) return null;
  const forget = (c) => run(`f:${c.id}`, async () => {
    try { await window.room.api('POST', `/api/svc-connect/slack/${c.id}/forget`, {}); await sl.load(); onToast(t('bots.svcSl.forgot')); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const link = (teamId) => run(`l:${teamId}`, async () => {
    try { const r = await window.room.api('POST', '/api/svc-connect/slack/link', { teamId }); open(r.url); onToast(t('bots.svcSl.linkToast')); } catch (e) { onToast(e.message, null, 'error'); }
  });
  return (
    <>
      {d.connections.map((c) => {
        const chip = connStatusOf(c.status);
        const warn = !c.hasToken || !!c.lastError;
        return (
          <div key={c.id} className={`conn-row${warn ? ' warn' : ''}`} data-conn={c.id}>
            <span className="conn-icon" aria-hidden="true"><Icon.Hash size={17} /></span>
            <div className="conn-text">
              <b>{t('bots.svcSl.ws', { name: c.teamName })}</b>
              <small>{t(c.hasToken ? 'bots.svcSl.tokHeld' : 'bots.svcSl.tokNone')} · {t('bots.svcSl.apps', { n: c.apps })}{c.lastEventAt ? ` · ${t('bots.svcGh.lastEvent', { ago: agoText(c.lastEventAt) })}` : ''}</small>
              {c.lastError && <small className="conn-warn">{c.lastError}</small>}
              {!c.hasToken && <small className="conn-warn">{t('bots.svcSl.needToken')}</small>}
            </div>
            {!warn && <span className={`svc-st ${chip.tone}`}><Icon.Check size={11} />{chip.label}</span>}
            {(!c.hasToken || c.lastError) && <button type="button" className="btn sm" onClick={() => setDialog(true)}>{t('bots.svcSl.pasteToken')}</button>}
            {c.hasToken && <BusyButton className="btn sm" busy={busy === `f:${c.id}`} onClick={() => forget(c)}>{t('bots.svcSl.forgetToken')}</BusyButton>}
            {sure === c.id
              ? <><button type="button" className="btn sm text" onClick={() => setSure(null)}>{t('bots.svcGh.keep')}</button><BusyButton className="btn sm danger" onClick={async () => { await onDrop(c); onToast(t('bots.svcSl.dropDone')); setSure(null); }}>{t('bots.svcGh.drop')}</BusyButton></>
              : <button type="button" className="btn sm" onClick={() => setSure(c.id)} title={t('bots.svcSl.dropTitle')}>{t('bots.svcGh.drop')}</button>}
          </div>
        );
      })}
      <div className="conn-row">
        <span className="conn-icon gray" aria-hidden="true"><Icon.Hash size={16} /></span>
        <div className="conn-text"><b>Slack</b><small>{d.connections.length ? t('bots.svcSl.moreWs') : t('bots.svcSl.firstWs')}</small></div>
        <button type="button" className="btn sm primary" disabled={!d.usable} title={d.usable ? undefined : t('bots.svcGl.fixUrl')} onClick={() => setDialog(true)}><Icon.Plus size={12} />{d.connections.length ? t('bots.svcSl.addOther') : t('bots.svcSl.title')}</button>
      </div>
      {(d.linkTeams || []).map((tm) => (
        <div key={tm.teamId} className="conn-row">
          <span className="conn-icon gray" aria-hidden="true"><Icon.People size={16} /></span>
          <div className="conn-text"><b>{t('bots.svcSl.linkRow', { team: tm.teamName })}</b><small>{t('bots.svcSl.linkRowSub')}</small></div>
          <BusyButton className="btn sm" busy={busy === `l:${tm.teamId}`} onClick={() => link(tm.teamId)}>{t('bots.svcSl.linkBtn')}</BusyButton>
        </div>
      ))}
      {dialog && <SlackTokenDialog appsUrl={d.appsUrl} onClose={() => setDialog(false)} onToast={onToast} onSaved={sl.load} />}
    </>
  );
}

/** 관리자에게 보낼 글(Slack 관리자 승인) */
const adminText = (bot, app) => tNow('bots.svcSl.adminText', { name: bot.name, handle: app?.handle || bot.handle, url: app?.appUrl || '' });

/** 설치·관리자 승인 단추 줄(연결 흐름과 카드가 함께 씀) */
function InstallLine({ bot, app, onToast, onReload, compact = false }) {
  const { t } = useT();
  const [busy, run] = useBusy();
  const install = () => run('install', async () => {
    try { const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/slack/install`, {}); open(r.url); onToast(t('bots.svcSl.installToast')); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const admin = (pending) => run('admin', async () => {
    try { await window.room.api('POST', `/api/svc-bots/${bot.id}/slack/admin`, { pending }); await onReload(); } catch (e) { onToast(e.message, null, 'error'); }
  });
  if (app?.pendingAdmin) {
    return (
      <div className="svc-conn-band warn" role="status">
        <Icon.Clock size={13} /><span>{t('bots.svcSl.waitAdmin')}</span>
        <BusyButton className="link-btn" onClick={async () => { await copyText(adminText(bot, app)); onToast(t('bots.svcSl.adminCopied')); }}>{t('bots.svcSl.adminCopy')}</BusyButton>
        <BusyButton className="btn sm" busy={busy === 'install'} onClick={install}>{t('bots.svcSl.installBtn')}</BusyButton>
        {!compact && <button type="button" className="btn sm text" disabled={!!busy} onClick={() => admin(false)}>{t('bots.svcGh.cancel')}</button>}
      </div>
    );
  }
  return (
    <div className={`svc-conn-band ${app?.revoked ? 'bad' : 'warn'}`} role="status">
      <Icon.Info size={13} /><span>{app?.revoked ? t('bots.svcSl.revoked') : t('bots.svcSl.finish')}</span>
      {app?.revoked
        ? <RetryButton className="btn sm primary" busy={busy === 'install'} onClick={install}>{t('bots.svcSl.reinstall')}</RetryButton>
        : <BusyButton className="btn sm primary" busy={busy === 'install'} onClick={install}>{t('bots.svcSl.installBtn')}</BusyButton>}
      {!app?.revoked && <button type="button" className="btn sm text" disabled={!!busy} onClick={() => admin(true)}>{t('bots.svcSl.askedAdmin')}</button>}
    </div>
  );
}

/** 아직 켜지 않은 봇의 Slack 연결 흐름(워크스페이스 → 봇 앱 → 설치 → 채널 초대) */
export function SlackConnect({ bot, sl, slBot, onToast, onDone, compact = false }) {
  const { t } = useT();
  const conns = sl.data?.connections || [];
  const [connId, setConnId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const app = slBot?.data?.app || null;
  const cid = connId ?? conns.find((c) => c.hasToken)?.id ?? conns[0]?.id ?? null;
  const installed = !!app?.installed;
  useEffect(() => { if (installed && !compact) onDone?.(); }, [installed]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sl.data) return <p className="svc-mut">{t('bots.svcSl.checking')}</p>;
  const create = () => run('create', async () => {
    setError('');
    try {
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/slack`, { connectionId: cid });
      await slBot?.load();
      if (r.setup?.error) { setError(r.setup.error); return; }
      onToast(t('bots.svcSl.made', { name: bot.name }));
      if (r.setup?.installUrl) open(r.setup.installUrl);
      if (!compact) onDone?.();
    } catch (e) { setError(e.message); }
  });
  const step = !conns.length ? 0 : !app ? 1 : !installed ? 2 : 3;
  return (
    <div className={`gh-flow${compact ? ' compact' : ''}`}>
      <ol className="gh-steps" aria-label={t('bots.svcGh.stepsAria')}>
        {[t('bots.svcSl.step1'), t('bots.svcSl.step2'), t('bots.svcSl.step3'), t('bots.svcSl.step4')].map((lb, i) => <li key={i} className={i < step ? 'done' : i === step ? 'now' : ''}><i aria-hidden="true">{i < step ? <Icon.Check size={10} /> : i + 1}</i>{lb}</li>)}
      </ol>
      <div className="gh-how"><span className="svc-mut">{t('bots.svcGh.howCall')}</span><code>{t('bots.svcSl.callMsg', { handle: bot.handle })}</code><span className="svc-mut">{t('bots.svcSl.orDm')}</span></div>
      {step === 0 && (
        <div className="gh-line"><span>{t('bots.svcSl.firstToken')}</span>
          <button type="button" className="btn sm primary" disabled={!sl.data.usable} onClick={() => setAdding(true)}>{t('bots.svcSl.title')}</button></div>
      )}
      {step === 1 && (
        <>
          {conns.length > 1 && <Select size="sm" value={String(cid ?? '')} onChange={(v) => setConnId(Number(v))} aria-label={t('bots.svcSl.wsAria')} options={conns.map((c) => ({ value: String(c.id), label: `${c.teamName}${c.hasToken ? '' : t('bots.svcSl.noTok')}` }))} />}
          <div className="gh-line">
            <span className="svc-mut">{t('bots.svcSl.createInfo', { name: bot.name, handle: bot.handle })}</span>
            <span className="grow" />
            <BusyButton className="btn sm primary" busy={busy === 'create'} busyText={t('bots.svcSl.creating')} disabled={!cid || !!busy} onClick={create}>{t('bots.svcSl.createInstall')}</BusyButton>
          </div>
        </>
      )}
      {step === 2 && <InstallLine bot={bot} app={app} onToast={onToast} onReload={() => slBot.load()} compact={compact} />}
      {step === 3 && (
        <div className="gh-line"><Icon.Check size={13} /><span>{tSlots(t, 'bots.svcSl.installed', { code: <code>/invite @{bot.handle}</code> })}</span><span className="grow" />{compact && <button type="button" className="btn sm primary" onClick={() => onDone?.()}>{t('bots.svcGl.allDone')}</button>}</div>
      )}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {adding && <SlackTokenDialog appsUrl={sl.data.appsUrl} onClose={() => setAdding(false)} onToast={onToast} onSaved={sl.load} />}
    </div>
  );
}

/** 봇 연결 탭 Slack 카드 안 */
export function SlackBotBody({ bot, slBot, onToast, onReload }) {
  const { t } = useT();
  const d = slBot.data;
  const [busy, run] = useBusy();
  if (!d) return null;
  const app = d.app;
  const reload = async () => { await slBot.load(); await onReload(); };
  const remake = () => run('remake', async () => {
    try { const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/slack/app`, {}); await reload(); onToast(t('bots.svcSl.remadeToast')); if (r.installUrl) open(r.installUrl); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const dm = (on) => run('dm', async () => {
    try { await window.room.api('POST', `/api/svc-bots/${bot.id}/slack/dm`, { on }); await slBot.load(); onToast(on ? t('bots.svcSl.dmOn') : t('bots.svcSl.dmOff')); } catch (e) { onToast(e.message, null, 'error'); }
  });
  if (!app) {
    return (
      <div className="svc-conn-band bad" role="alert">
        <Icon.Info size={13} /><span>{t('bots.svcSl.noApp')}</span>
        <RetryButton busy={busy === 'remake'} onClick={remake}>{t('bots.svcSl.remake')}</RetryButton>
      </div>
    );
  }
  return (
    <div className="svc-conn-list">
      {!app.installed && <InstallLine bot={bot} app={app} onToast={onToast} onReload={reload} />}
      {app.installed && (
        <>
          {d.channels.map((c) => (
            <div key={c.id} className="svc-conn-row"><Icon.Hash size={13} /><code className="svc-scope">#{c.name}</code>{c.private && <span className="svc-chip">{t('bots.svcSl.private')}</span>}<span className="svc-mut">{t('bots.svcSl.joined')}</span></div>
          ))}
          <div className="svc-conn-row">
            <Icon.Info size={13} /><span className="svc-mut">{tSlots(t, d.channels.length ? 'bots.svcSl.inviteMore' : 'bots.svcSl.inviteNone', { code: <code>/invite @{app.handle}</code> })}</span>
          </div>
          <div className="svc-conn-row">
            <label className="svc-inline"><span>{t('bots.svcSl.dm')}</span><Toggle checked={app.dm} label={t('bots.svcSl.dm')} disabled={!!busy} onChange={dm} /></label>
            <span className="grow" />
            <button type="button" className="btn sm" onClick={() => open(app.appUrl)}><Icon.Out size={12} />{t('bots.svcSl.openApp')}</button>
          </div>
        </>
      )}
      {!d.linked && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>{t('bots.svcSl.notLinked')}</span></div>}
    </div>
  );
}

/** Slack 카드 요약 줄(목업 07): "Acme Slack 워크스페이스 · 앱 @ci-guard · #backend, #deploy" */
export function slackSub(k, d) {
  const c = (d?.connections || []).find((x) => x.id === k.connectionId);
  const team = c?.teamName || k.connection?.label || '';
  const app = d?.app;
  const ch = (d?.channels || []).map((x) => `#${x.name}`).slice(0, 3).join(', ');
  return [team ? tNow('bots.svcSl.subWs', { team }) : '', app ? tNow(app.installed ? 'bots.svcSl.subApp' : 'bots.svcSl.subMade', { handle: app.handle }) : '', ch].filter(Boolean).join(' · ');
}

// ---------- 규칙 시트(채널 새 글)

export const SLACK_RULE_DEFAULT = { channels: [], words: [], people: [], threads: false, skipOwn: true };
export const slackRuleOf = (events) => ({ ...SLACK_RULE_DEFAULT, ...(events || {}) });
export const slackRuleOut = (r) => ({ channels: r.channels, words: r.words, people: r.people, threads: r.threads, skipOwn: r.skipOwn });
const list = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);

export function SlackRuleFields({ rule, setRule, channels = [], handle = '' }) {
  const { t } = useT();
  const set = (patch) => setRule({ ...rule, ...patch });
  const known = new Set(channels.map((c) => c.id));
  const extra = rule.channels.filter((c) => !known.has(c));
  return (
    <>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.source')}</span>
        <div className="svc-form-v">
          <div className="gh-src"><Icon.Hash size={14} /><b>Slack</b>
            <div className="gh-repo-chips">
              {[...channels, ...extra.map((id) => ({ id, name: id }))].map((c) => (
                <label key={c.id} className={`gh-repo sm${rule.channels.includes(c.id) ? ' on' : ''}`}>
                  <input type="checkbox" checked={rule.channels.includes(c.id)} onChange={(e) => set({ channels: e.target.checked ? [...rule.channels, c.id] : rule.channels.filter((x) => x !== c.id) })} /><code>#{c.name}</code>
                </label>
              ))}
            </div>
          </div>
          <small className="svc-mut">{channels.length ? t('bots.svcSl.pickCh') : t('bots.svcSl.noCh', { handle })}</small>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.what')}</span>
        <div className="svc-form-v">
          <div className="svc-form-line"><span className="svc-mut">{t('bots.svcSl.newMsg')}</span></div>
          <div className="svc-form-line"><span className="svc-mut">{t('bots.svcSl.words')}</span><input className="input sm" value={rule.words.join(', ')} placeholder={t('bots.svcSl.wordsPh')} onChange={(e) => set({ words: list(e.target.value) })} aria-label={t('bots.svcSl.words')} /></div>
          <label className="svc-form-line"><span className="svc-mut">{t('bots.svcSl.threads')}</span><Toggle checked={rule.threads} label={t('bots.svcSl.threads')} onChange={(v) => set({ threads: v })} /><span className="svc-mut">{t('bots.svcSl.threadsOff')}</span></label>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.filter')}</span>
        <div className="svc-form-v gh-filters">
          <label className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcSl.skipOwn')}</span><Toggle checked={rule.skipOwn} label={t('bots.svcSl.skipOwn')} onChange={(v) => set({ skipOwn: v })} /><span className="svc-mut">{t('bots.svcGh.defOn')}</span></label>
          {rule.skipOwn
            ? <div className="svc-note gh-own"><Icon.Info size={14} /><span><b>{t('bots.svcSl.ownHead')}</b> {tSlots(t, 'bots.svcSl.ownBody', { code: <code>@{handle}</code> })}</span></div>
            : <div className="svc-note warn"><Icon.Info size={14} /><span>{t('bots.svcSl.ownWake')}</span></div>}
        </div>
      </div>
    </>
  );
}
