import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, IconButton, Modal, Select } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { copyText } from '../lib/copy.js';
import { agoText, shortWhen } from '../lib/serviceBots.js';
import { connStatusOf } from '../lib/svcText.js';
import { tTable } from '../lib/tTable.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';

// GitLab 연결 화면(서비스 봇 설계안 4.3 GitLab·7.3.2·7.9, 목업 07·40, 9절 PR 10). 서버는 server/src/connectors/gitlab.js 예요.
//   GitlabMineRows   설정 › 연결 › 내 연결: GitLab 연결(주소·토큰 종류·웹훅 수·만료)·[토큰 바꾸기]·[끊기]·[GitLab 계정 잇기]·[GitLab 연결 더하기]
//   GitlabConnect    아직 켜지 않은 봇의 [GitLab 연결] 흐름(연결 고르기 → 프로젝트 고르기 → 서버가 웹훅을 만듦, 권한이 없으면 손으로 만들기 안내)
//   GitlabBotBody    봇 연결 탭 GitLab 카드 안: 프로젝트마다 웹훅 상태·[빼기]·[프로젝트 더하기]·손으로 만들기 안내
//   ManualHook       손으로 웹훅을 만들 때의 주소·비밀값·켤 이벤트(Jira 도 씀)
// 토큰은 서버에 잠가 두고 화면에는 다시 보이지 않아요.


/** 설정 › 연결·봇 화면이 함께 쓰는 GitLab 자료(GET /api/svc-connect/gitlab) */
export function useGitlab(enabled) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    if (!enabled) return;
    try { setData(await window.room.api('GET', '/api/svc-connect/gitlab')); } catch { setData(null); }
  }, [enabled]);
  useEffect(() => {
    void load();
    if (!enabled) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections') void load(); });
  }, [enabled, load]);
  return { data, load };
}
/** 봇의 공급자 자료(GET /api/svc-bots/:id/<gitlab|jira>): 내 연결·이 봇의 웹훅 상태·손으로 만들기 안내 */
export function useProviderBot(provider, bot, on = true) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    if (!on) return;
    try { setData(await window.room.api('GET', `/api/svc-bots/${bot.id}/${provider}`)); } catch { setData(null); }
  }, [bot.id, on, provider]);
  useEffect(() => {
    void load();
    if (!on) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections' || (msg?.type === 'svc.changed' && msg.botId === bot.id)) void load(); });
  }, [bot.id, on, load]);
  return { data, load };
}

function CopyLine({ label, value, secret = false, onToast }) {
  const { t } = useT();
  const [shown, setShown] = useState(!secret);
  return (
    <div className="ext-copy">
      <span className="svc-mut">{label}</span>
      <code>{shown ? value : '•'.repeat(Math.min(24, value.length))}</code>
      {secret && <button type="button" className="btn sm text" onClick={() => setShown(!shown)}>{t(shown ? 'bots.svcGl.hide' : 'bots.svcGl.show')}</button>}
      <IconButton label={t('bots.svcGl.copy', { label })} className="xs" onClick={async () => { await copyText(value); onToast?.(t('bots.svcGl.copied', { label })); }}><Icon.Copy size={12} /></IconButton>
    </div>
  );
}

/** Jira 웹훅 이벤트의 Jira 화면 이름 */
const JIRA_EVENT_NAME = tTable('bots.svcGl.jiraEv', { 'jira:issue_created': 'created', 'jira:issue_updated': 'updated', comment_created: 'comment' });
/** 손으로 웹훅 만들기 안내: GitLab 은 프로젝트 설정 › 웹훅, Jira 는 관리자 웹훅 또는 자동화 "웹 요청 보내기" */
export function ManualHook({ provider, manual: given, onToast, onRetry = null }) {
  const { t } = useT();
  // 받기 비밀값은 처음 보여 줄 때부터 10분만 서버가 보여 줘요(secretHidden). 다시 보려면 새로 만들어요(서버 보안 검토 14번).
  const [fresh, setFresh] = useState(null);
  if (!given) return null;
  const manual = fresh || given;
  const jira = provider === 'jira';
  const regenerate = async () => {
    try {
      const r = await window.room.api('POST', `/api/svc-connect/${jira ? 'jira' : 'gitlab'}/${given.connectionId}/secret`, {});
      const next = jira ? r.manual : (r.secret ? { ...given, secret: r.secret, secretHidden: false } : null);
      if (next) setFresh(next);
      onToast?.(t(next ? 'bots.svcGl.regenNext' : 'bots.svcGl.regenDone'));
    } catch (e) { onToast?.(e.message, null, 'error'); }
  };
  return (
    <div className="ext-manual" role="note">
      <div className="ext-manual-h"><Icon.Info size={13} /><b>{t(jira ? 'bots.svcGl.manualJira' : 'bots.svcGl.manualGl')}</b></div>
      <p className="svc-mut">{t(jira ? 'bots.svcGl.helpJira' : 'bots.svcGl.helpGl')}</p>
      <CopyLine label={t('bots.svcGl.address')} value={manual.url} onToast={onToast} />
      {manual.secretHidden
        ? <div className="gh-line"><small className="svc-mut">{t(jira ? 'bots.svcGl.onceJira' : 'bots.svcGl.onceGl')}</small><span className="grow" />{given.connectionId && <BusyButton className="btn sm" onClick={regenerate}>{t('bots.svcGl.regen')}</BusyButton>}</div>
        : <>
          <CopyLine label={t(jira ? 'bots.svcGl.secretJira' : 'bots.svcGl.secretGl')} value={manual.secret} secret onToast={onToast} />
          {jira && <CopyLine label={t('bots.svcGl.autoHeader')} value={`${manual.header}: ${manual.secret}`} secret onToast={onToast} />}
        </>}
      {jira && manual.jql && <CopyLine label="JQL" value={manual.jql} onToast={onToast} />}
      <div className="ext-events"><span className="svc-mut">{t('bots.svcGl.events')}</span>{(manual.events || []).map((e) => <span key={e} className="svc-chip">{JIRA_EVENT_NAME[e] || e}</span>)}</div>
      <div className="gh-line">
        {jira && <BusyButton className="btn sm" onClick={async () => { await copyText(manual.adminText); onToast?.(t('bots.svcGl.adminCopied')); }}><Icon.Copy size={12} />{t('bots.svcGl.adminCopy')}</BusyButton>}
        <span className="grow" />
        {onRetry && <BusyButton className="btn sm" onClick={onRetry}>{t('bots.svcGl.tryAgain')}</BusyButton>}
        <small className="svc-mut">{t('bots.svcGl.firstDelivery')}</small>
      </div>
    </div>
  );
}

/** GitLab 연결 더하기·토큰 바꾸기 창 */
export function GitlabTokenDialog({ conn = null, onClose, onToast, onSaved }) {
  const { t } = useT();
  const [baseUrl, setBaseUrl] = useState(conn?.baseUrl || 'https://gitlab.com');
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const save = () => run('save', async () => {
    setError('');
    try {
      const r = await window.room.api('POST', '/api/svc-connect/gitlab', { ...(conn ? { id: conn.id } : {}), baseUrl: baseUrl.trim(), token: token.trim() });
      onToast(conn ? t('bots.svcGl.tokenChanged') : t(r.linked ? 'bots.svcGl.connectedLinked' : 'bots.svcGl.connected', { host: r.connection.host }));
      onSaved?.(r.connection);
      onClose();
    } catch (e) { setError(e.message); }
  });
  return (
    <Modal title={conn ? t('bots.svcGl.changeTitle') : t('bots.svcGl.addTitle')} desc={t('bots.svcGl.connDesc')} icon={<Icon.Branch size={18} />} onClose={onClose} lockOutside={!!busy}
      foot={<><button type="button" className="btn text" onClick={onClose}>{t('bots.svcGh.cancel')}</button><BusyButton className="btn primary" busy={busy === 'save'} busyText={t('bots.svcGl.checking')} disabled={!baseUrl.trim() || token.trim().length < 16 || !!busy} onClick={save}>{t('bots.svcGl.checkLink')}</BusyButton></>}>
      <div className="gh-create">
        <label className="svc-lab" htmlFor="gl-base">{t('bots.svcGl.url')} <small>{t('bots.svcGl.urlHint')}</small></label>
        <input id="gl-base" className="input" value={baseUrl} disabled={!!conn} placeholder="https://gitlab.example.com" onChange={(e) => setBaseUrl(e.target.value)} />
        <label className="svc-lab" htmlFor="gl-token">{t('bots.svcGl.token')}</label>
        <input id="gl-token" className="input mono" type="password" value={token} placeholder="glpat-…" onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        <div className="gl-kinds">
          <div><b>{t('bots.svcGl.projTokenH')}</b><small>{t('bots.svcGl.projTokenB')}</small></div>
          <div><b>{t('bots.svcGl.persTokenH')}</b><small>{t('bots.svcGl.persTokenB')}</small></div>
        </div>
        <small className="svc-mut"><Icon.Lock size={11} />{t('bots.svcGl.tokenNote')}</small>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

function LinkDialog({ baseUrl, onClose, onToast, onSaved }) {
  const { t } = useT();
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const save = () => run('save', async () => {
    try { const r = await window.room.api('POST', '/api/svc-connect/gitlab/link', { baseUrl, token: token.trim() }); onToast(t('bots.svcGl.linkedAcct', { label: r.identity.label })); onSaved?.(); onClose(); } catch (e) { setError(e.message); }
  });
  return (
    <Modal title={t('bots.svcGl.linkTitle')} desc={baseUrl.replace(/^https?:\/\//, '')} icon={<Icon.People size={18} />} onClose={onClose}
      foot={<><button type="button" className="btn text" onClick={onClose}>{t('bots.svcGh.cancel')}</button><BusyButton className="btn primary" disabled={token.trim().length < 16 || !!busy} onClick={save}>{t('bots.svcGl.checkLink')}</BusyButton></>}>
      <div className="gh-create">
        <p>{t('bots.svcGl.linkBody')}</p>
        <input className="input mono" type="password" value={token} placeholder="glpat-…" onChange={(e) => setToken(e.target.value)} aria-label={t('bots.svcGl.persTokenH')} autoComplete="off" />
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

const kindText = (c) => (c.tokenKind === 'personal' ? tNow('bots.svcGl.kindPersonal', { name: c.user?.username || c.account }) : tNow(c.tokenKind === 'group' ? 'bots.svcGl.kindGroup' : 'bots.svcGl.kindProject', { name: c.user?.name || c.account }));

/** 설정 › 연결 › 내 연결의 GitLab 줄들 */
export function GitlabMineRows({ gl, onToast, onDrop }) {
  const { t } = useT();
  const d = gl.data;
  const [dialog, setDialog] = useState(null);
  const [sure, setSure] = useState(null);
  if (!d) return null;
  const linked = d.linked || [];
  return (
    <>
      {d.connections.map((c) => {
        const chip = connStatusOf(c.status);
        const hooks = c.hooks || [];
        const needs = hooks.filter((h) => h.state !== 'ok').length;
        return (
          <div key={c.id} className={`conn-row${['relogin', 'expiring'].includes(c.status) ? ` ${chip.tone}` : ''}`} data-conn={c.id}>
            <span className="conn-icon" aria-hidden="true"><Icon.Branch size={17} /></span>
            <div className="conn-text">
              <b>GitLab · {c.host}</b>
              <small>{[kindText(c), t('bots.svcGl.hooksLine', { n: hooks.length, needs }), c.expiresAt ? t('bots.svcGl.tokenUntil', { when: shortWhen(c.expiresAt) }) : '', c.lastDeliveryAt ? t('bots.svcGh.lastDelivery', { ago: agoText(c.lastDeliveryAt) }) : ''].filter(Boolean).join(' · ')}</small>
              {c.lastError && c.status === 'relogin' && <small className="conn-bad">{c.lastError}</small>}
              {c.tokenKind !== 'personal' && !linked.some((l) => l.extId.startsWith(`${c.host}/`)) && <small className="conn-warn">{t('bots.svcGl.relink')}</small>}
            </div>
            <span className={`svc-st ${chip.tone}`}>{chip.tone === 'ok' ? <Icon.Check size={11} /> : <Icon.Clock size={11} />}{chip.label}</span>
            {c.tokenKind !== 'personal' && !linked.some((l) => l.extId.startsWith(`${c.host}/`)) && <button type="button" className="btn sm" onClick={() => setDialog({ link: c })}>{t('bots.svcGl.linkBtn')}</button>}
            <button type="button" className="btn sm" onClick={() => setDialog({ edit: c })}>{t('bots.svcGl.changeToken')}</button>
            {sure === c.id
              ? <><button type="button" className="btn sm text" onClick={() => setSure(null)}>{t('bots.svcGh.keep')}</button><BusyButton className="btn sm danger" onClick={async () => { await onDrop(c); onToast(t('bots.svcGl.dropDone')); setSure(null); }}>{t('bots.svcGh.drop')}</BusyButton></>
              : <button type="button" className="btn sm" onClick={() => setSure(c.id)} title={t('bots.svcGl.dropTitle')}>{t('bots.svcGh.drop')}</button>}
          </div>
        );
      })}
      <div className="conn-row">
        <span className="conn-icon gray" aria-hidden="true"><Icon.Branch size={16} /></span>
        <div className="conn-text"><b>GitLab</b><small>{d.connections.length ? t('bots.svcGl.moreConn') : t('bots.svcGl.firstConn')}</small></div>
        <button type="button" className="btn sm primary" disabled={!d.usable} title={d.usable ? undefined : t('bots.svcGl.fixUrl')} onClick={() => setDialog({ add: true })}><Icon.Plus size={12} />{t('bots.svcGl.addTitle')}</button>
      </div>
      {dialog?.add && <GitlabTokenDialog onClose={() => setDialog(null)} onToast={onToast} onSaved={gl.load} />}
      {dialog?.edit && <GitlabTokenDialog conn={dialog.edit} onClose={() => setDialog(null)} onToast={onToast} onSaved={gl.load} />}
      {dialog?.link && <LinkDialog baseUrl={dialog.link.baseUrl} onClose={() => setDialog(null)} onToast={onToast} onSaved={gl.load} />}
    </>
  );
}

/** 프로젝트 고르기(그 연결의 토큰으로 닿는 것, 찾기) */
function ProjectPicker({ connId, chosen, onChange, exclude = [] }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!connId) return undefined;
    let live = true;
    const tm = setTimeout(() => {
      window.room.api('GET', `/api/svc-connect/gitlab/${connId}/projects${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`)
        .then((r) => { if (live) { setList(r.projects || []); setError(''); } }, (e) => { if (live) { setList([]); setError(e.message); } });
    }, 250);
    return () => { live = false; clearTimeout(tm); };
  }, [connId, q]);
  const shown = (list || []).filter((p) => !exclude.includes(p.path));
  return (
    <div className="gl-picker">
      <input className="input sm" value={q} placeholder={t('bots.svcGl.findProject')} onChange={(e) => setQ(e.target.value)} aria-label={t('bots.svcGl.findProject')} />
      {list === null && <p className="svc-mut">{t('bots.svcGl.loadingProjects')}</p>}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {list && !shown.length && !error && <p className="svc-mut gh-empty">{t('bots.svcGl.noProjects')}</p>}
      {shown.length > 0 && (
        <div className="gh-repos" role="group" aria-label={t('bots.svcGl.projects')}>
          {shown.map((p) => (
            <label key={p.path} className={`gh-repo${chosen.includes(p.path) ? ' on' : ''}`}>
              <input type="checkbox" checked={chosen.includes(p.path)} onChange={(e) => onChange(e.target.checked ? [...chosen, p.path] : chosen.filter((x) => x !== p.path))} />
              <Icon.Branch size={13} /><code>{p.path}</code>{p.visibility === 'public' && <span className="svc-chip">{t('bots.svcGh.public')}</span>}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** 아직 켜지 않은 봇의 GitLab 연결 흐름: 연결 고르기 → 프로젝트 → [연결] → (권한이 없으면) 손으로 만들기 */
export function GitlabConnect({ bot, gl, preset = [], onToast, onDone, compact = false }) {
  const { t } = useT();
  const conns = gl.data?.connections || [];
  const [connId, setConnId] = useState(null);
  const [chosen, setChosen] = useState(preset);
  const [manual, setManual] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const cid = connId ?? conns.find((c) => ['ok', 'expiring'].includes(c.status))?.id ?? null;
  if (!gl.data) return <p className="svc-mut">{t('bots.svcGl.checkingConn')}</p>;
  const connect = () => run('on', async () => {
    setError('');
    try {
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/gitlab`, { connectionId: cid, scopes: chosen });
      onToast(t('bots.svcGl.on', { n: chosen.length }));
      if (r.setup?.manual) setManual(r.setup.manual);
      else onDone?.();
    } catch (e) { setError(e.message); }
  });
  const step = !conns.length ? 0 : manual ? 2 : 1;
  return (
    <div className={`gh-flow${compact ? ' compact' : ''}`}>
      <ol className="gh-steps" aria-label={t('bots.svcGh.stepsAria')}>
        {[t('bots.svcGl.step1'), t('bots.svcGl.step2'), t('bots.svcGl.step3')].map((lb, i) => <li key={i} className={i < step ? 'done' : i === step ? 'now' : ''}><i aria-hidden="true">{i < step ? <Icon.Check size={10} /> : i + 1}</i>{lb}</li>)}
      </ol>
      <div className="gh-how"><span className="svc-mut">{t('bots.svcGh.howCall')}</span><code>/ohabout {bot.handle} {t('bots.svcGh.sayWhat')}</code><span className="svc-mut">{t('bots.svcGh.or')}</span><code>@{bot.handle}</code><span className="svc-mut">{t('bots.svcGh.or')}</span><code>{t('bots.svcGh.labelCode', { handle: bot.handle })}</code></div>
      {step === 0 && (
        <div className="gh-line"><span>{t('bots.svcGl.connFirst')}</span>
          <button type="button" className="btn sm primary" disabled={!gl.data.usable} onClick={() => setAdding(true)}>{t('bots.svcGl.addTitle')}</button></div>
      )}
      {step === 1 && (
        <>
          {conns.length > 1 && <Select size="sm" value={String(cid ?? '')} onChange={(v) => setConnId(Number(v))} aria-label={t('bots.svcGl.glConn')} options={conns.map((c) => ({ value: String(c.id), label: `${c.host} · ${c.tokenKind === 'personal' ? `@${c.user?.username}` : c.user?.name}` }))} />}
          <ProjectPicker connId={cid} chosen={chosen} onChange={setChosen} />
          <div className="gh-line">
            <button type="button" className="link-btn" onClick={() => setAdding(true)}>{t('bots.svcGl.moreOther')}</button>
            <span className="grow" />
            <BusyButton className="btn sm primary" busy={busy === 'on'} busyText={t('bots.svcGl.makingHook')} disabled={!chosen.length || !cid || !!busy} onClick={connect}>{t('bots.svcGh.connect')}</BusyButton>
          </div>
        </>
      )}
      {step === 2 && (
        <>
          <ManualHook provider="gitlab" manual={manual} onToast={onToast} />
          <div className="gh-line"><span className="grow" /><button type="button" className="btn sm primary" onClick={() => onDone?.()}>{t('bots.svcGl.allDone')}</button></div>
        </>
      )}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {adding && <GitlabTokenDialog onClose={() => setAdding(false)} onToast={onToast} onSaved={gl.load} />}
    </div>
  );
}

const HOOK_LABEL = tTable('bots.svcGl.hook', ['ok', 'manual', 'failed', 'none']);
/** 봇 연결 탭 GitLab 카드 안: 프로젝트·웹훅 상태·빼기·더하기 */
export function GitlabBotBody({ bot, k, glBot, onToast, onReload }) {
  const { t } = useT();
  const d = glBot.data;
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [manual, setManual] = useState(null);
  const [busy, run] = useBusy();
  const scopes = k.scopes || [];
  const save = (next, msg) => run('save', async () => {
    try {
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/gitlab`, { scopes: next });
      if (r.setup?.manual) setManual(r.setup.manual);
      await onReload(); await glBot.load(); onToast(msg); setAdding(false); setChosen([]);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const retry = (project) => run(`r:${project}`, async () => {
    try { const r = await window.room.api('POST', `/api/svc-connect/gitlab/${k.connectionId}/hooks`, { project }); if (r.manual) setManual(r.manual); await glBot.load(); onToast(t(r.hook?.state === 'ok' ? 'bots.svcGl.hookMade' : 'bots.svcGl.hookNot', { project })); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const hooks = d?.hooks || [];
  const showManual = manual || d?.manual || null;
  return (
    <div className="svc-conn-list">
      {scopes.map((s) => {
        const h = hooks.find((x) => x.project === s) || { state: 'none' };
        return (
          <div key={s} className="svc-conn-row">
            <Icon.Branch size={13} /><code className="svc-scope">{s}</code>
            <span className={`svc-mut${h.state === 'failed' ? ' bad' : h.state === 'manual' ? ' warn' : ''}`}>{HOOK_LABEL[h.state] || h.state}{h.state === 'ok' && h.lastEventAt ? ` · ${t('bots.svcGh.lastEvent', { ago: agoText(h.lastEventAt) })}` : ''}</span>
            <span className="grow" />
            {['failed', 'manual'].includes(h.state) && <button type="button" className="btn sm text" disabled={!!busy} onClick={() => retry(s)}>{t('bots.svcGl.retry')}</button>}
            <button type="button" className="btn sm text" disabled={!!busy || scopes.length < 2} title={scopes.length < 2 ? t('bots.svcGl.oneOnly') : undefined}
              onClick={() => save(scopes.filter((x) => x !== s), t('bots.svcGl.removedProject', { project: s }))}>{t('bots.svcGh.remove')}</button>
          </div>
        );
      })}
      {!adding && (
        <div className="svc-conn-row">
          <button type="button" className="btn sm" onClick={() => setAdding(true)}><Icon.Plus size={12} />{t('bots.svcGl.addProject')}</button>
          <small className="svc-mut">{t('bots.svcGl.addProjectHint')}</small>
        </div>
      )}
      {adding && (
        <div className="gh-add">
          <ProjectPicker connId={k.connectionId} chosen={chosen} onChange={setChosen} exclude={scopes} />
          <div className="gh-line">
            <span className="grow" />
            <button type="button" className="btn sm text" onClick={() => setAdding(false)}>{t('bots.svcGh.cancel')}</button>
            <BusyButton className="btn sm primary" disabled={!chosen.length || !!busy} onClick={() => save([...scopes, ...chosen], t('bots.svcGl.addedProjects', { n: chosen.length }))}>{t('bots.svcGh.add')}</BusyButton>
          </div>
        </div>
      )}
      <ManualHook provider="gitlab" manual={showManual} onToast={onToast} />
      {d && !d.linked && (d.connections || []).find((c) => c.id === k.connectionId)?.tokenKind !== 'personal' && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>{t('bots.svcGl.linkHint')}</span></div>}
    </div>
  );
}

/** GitLab 카드 요약 줄(목업 07): "gitlab.example.com · 프로젝트 2 · 봇 사용자 ohabout · CI 지킴이" */
export function gitlabSub(k, d) {
  const c = (d?.connections || []).find((x) => x.id === k.connectionId);
  return [c?.host || k.connection?.label, tNow('bots.svcGl.projectsN', { n: (k.scopes || []).length }), c ? (c.tokenKind === 'personal' ? tNow('bots.svcGl.myName', { name: c.user?.username }) : tNow('bots.svcGl.botUser', { name: c.user?.name })) : '', c?.expiresAt ? tNow('bots.svcGl.tokenUntil', { when: shortWhen(c.expiresAt) }) : ''].filter(Boolean).join(' · ');
}
