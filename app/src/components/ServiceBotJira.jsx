import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, Modal, Seg, Select, Toggle } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { agoText } from '../lib/serviceBots.js';
import { JIRA_GROUPS, connStatusOf } from '../lib/svcText.js';
import { tTable } from '../lib/tTable.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { ManualHook } from './ServiceBotGitlab.jsx';
import { tSlots } from '../lib/tSlots.jsx';
import { useT } from '../lib/i18n.jsx';

// Jira 연결 화면(서비스 봇 설계안 4.3 Jira·7.3.2·7.3.3·7.9, 목업 07·40, 9절 PR 10). 서버는 server/src/connectors/jira.js 예요.
//   JiraMineRows    설정 › 연결 › 내 연결: Jira 사이트(Cloud·Data Center)·답 계정·부르는 접두어·웹훅 상태·[토큰 바꾸기]·[끊기]·[Jira 연결 더하기]
//   JiraConnect     아직 켜지 않은 봇의 [Jira 연결] 흐름(사이트 → 프로젝트 → 웹훅, 관리자가 아니면 손으로 만들기 안내)
//   JiraBotBody     봇 연결 탭 Jira 카드 안: 프로젝트·[빼기]·[프로젝트 더하기]·웹훅 상태·받은 호출 목록·비밀값 바꾸기
//   JiraRuleFields  트리거 탭 규칙 시트의 Jira 칸(묶음 6개·프로젝트·바뀐 상태·내 행동 빼기)

/** 설정 › 연결의 Jira 자료(GET /api/svc-connect/jira) */
export function useJira(enabled) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    if (!enabled) return;
    try { setData(await window.room.api('GET', '/api/svc-connect/jira')); } catch { setData(null); }
  }, [enabled]);
  useEffect(() => {
    void load();
    if (!enabled) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections') void load(); });
  }, [enabled, load]);
  return { data, load };
}

const cloudOf = (site) => { try { return /\.atlassian\.net$/i.test(new URL(site).hostname); } catch { return true; } };

/** Jira 연결 더하기·토큰 바꾸기 창 */
export function JiraTokenDialog({ conn = null, onClose, onToast, onSaved }) {
  const { t } = useT();
  const [site, setSite] = useState(conn?.site || '');
  const [flavor, setFlavor] = useState(conn?.flavor || 'cloud');
  const [touched, setTouched] = useState(!!conn);
  const [email, setEmail] = useState(conn?.email || '');
  const [token, setToken] = useState('');
  const [prefix, setPrefix] = useState(conn?.prefix || '/ohabout');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const f = touched ? flavor : cloudOf(site) ? 'cloud' : 'dc';
  const save = () => run('save', async () => {
    setError('');
    try {
      const r = await window.room.api('POST', '/api/svc-connect/jira', { ...(conn ? { id: conn.id } : {}), site: site.trim(), flavor: f, email: f === 'cloud' ? email.trim() : '', token: token.trim(), prefix: prefix.trim() });
      onToast(conn ? t('bots.svcJr.tokenChanged') : t('bots.svcJr.connected', { host: r.connection.host, acct: r.connection.account }));
      onSaved?.(r.connection);
      onClose();
    } catch (e) { setError(e.message); }
  });
  const ok = site.trim() && token.trim().length >= 16 && (f !== 'cloud' || email.includes('@')) && prefix.trim();
  return (
    <Modal title={conn ? t('bots.svcJr.title1') : t('bots.svcJr.title2')} desc={t('bots.svcGl.connDesc')} icon={<Icon.Ticket size={18} />} onClose={onClose} lockOutside={!!busy}
      foot={<><button type="button" className="btn text" onClick={onClose}>{t('bots.svcGh.cancel')}</button><BusyButton className="btn primary" busy={busy === 'save'} busyText={t('bots.svcGl.checking')} disabled={!ok || !!busy} onClick={save}>{t('bots.svcGl.checkLink')}</BusyButton></>}>
      <div className="gh-create">
        <label className="svc-lab" htmlFor="jr-site">{t('bots.svcJr.site')}</label>
        <input id="jr-site" className="input" value={site} disabled={!!conn} placeholder="https://acme.atlassian.net" onChange={(e) => setSite(e.target.value)} />
        <div className="svc-lab">{t('bots.svcJr.kind')}</div>
        <Seg value={f} onChange={(v) => { setFlavor(v); setTouched(true); }} options={[{ value: 'cloud', label: 'Jira Cloud' }, { value: 'dc', label: 'Data Center' }]} aria-label={t('bots.svcJr.kindAria')} />
        {f === 'cloud' && <><label className="svc-lab" htmlFor="jr-mail">{t('bots.svcJr.email')}</label><input id="jr-mail" className="input" value={email} placeholder="kim@example.com" onChange={(e) => setEmail(e.target.value)} /></>}
        <label className="svc-lab" htmlFor="jr-token">{t(f === 'cloud' ? 'bots.svcJr.tokenLabelCloud' : 'bots.svcJr.tokenLabelDc')}</label>
        <input id="jr-token" className="input mono" type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        <small className="svc-mut">{t(f === 'cloud' ? 'bots.svcJr.tokenHelpCloud' : 'bots.svcJr.tokenHelpDc')} {t('bots.svcJr.tokenHelpTail')}</small>
        <label className="svc-lab" htmlFor="jr-prefix">{t('bots.svcJr.prefix')} <small>{t('bots.svcJr.prefixHint')}</small></label>
        <input id="jr-prefix" className="input mono" value={prefix} maxLength={20} onChange={(e) => setPrefix(e.target.value)} />
        <small className="svc-mut">{tSlots(t, 'bots.svcJr.example', { a: <code>{prefix || '/ohabout'} ci-guard {t('bots.svcJr.exampleMsg')}</code>, b: <code>@ci-guard</code> })}</small>
        <small className="svc-mut"><Icon.Lock size={11} />{t('bots.svcJr.tokenNote')}</small>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

const HOOK = tTable('bots.svcJr.hook', ['ok', 'manual', 'failed']);
/** 설정 › 연결 › 내 연결의 Jira 줄들 */
export function JiraMineRows({ jr, onToast, onDrop }) {
  const { t } = useT();
  const d = jr.data;
  const [dialog, setDialog] = useState(null);
  const [sure, setSure] = useState(null);
  if (!d) return null;
  return (
    <>
      {d.connections.map((c) => {
        const chip = connStatusOf(c.status);
        return (
          <div key={c.id} className={`conn-row${c.status === 'relogin' ? ` ${chip.tone}` : ''}`} data-conn={c.id}>
            <span className="conn-icon" aria-hidden="true"><Icon.Ticket size={17} /></span>
            <div className="conn-text">
              <b>Jira · {c.host}</b>
              <small>{t('bots.svcJr.replyAcct', { acct: c.account })} · {c.flavor === 'cloud' ? 'Cloud' : 'Data Center'} · {t('bots.svcJr.callWord')} <code>{c.prefix}</code>{c.projects.length ? ` · ${c.projects.join(', ')}` : ''}{c.hook ? ` · ${HOOK[c.hook.state] || c.hook.state}` : ''}{c.lastDeliveryAt ? ` · ${t('bots.svcJr.lastCall', { ago: agoText(c.lastDeliveryAt) })}` : ''}</small>
              {c.lastError && c.status === 'relogin' && <small className="conn-bad">{c.lastError}</small>}
            </div>
            <span className={`svc-st ${chip.tone}`}>{chip.tone === 'ok' ? <Icon.Check size={11} /> : <Icon.Clock size={11} />}{chip.label}</span>
            <button type="button" className="btn sm" onClick={() => setDialog({ edit: c })}>{t('bots.svcGl.changeToken')}</button>
            {sure === c.id
              ? <><button type="button" className="btn sm text" onClick={() => setSure(null)}>{t('bots.svcGh.keep')}</button><BusyButton className="btn sm danger" onClick={async () => { await onDrop(c); onToast(t('bots.svcJr.dropDone')); setSure(null); }}>{t('bots.svcGh.drop')}</BusyButton></>
              : <button type="button" className="btn sm" onClick={() => setSure(c.id)} title={t('bots.svcGl.dropTitle')}>{t('bots.svcGh.drop')}</button>}
          </div>
        );
      })}
      <div className="conn-row">
        <span className="conn-icon gray" aria-hidden="true"><Icon.Ticket size={16} /></span>
        <div className="conn-text"><b>Jira</b><small>{d.connections.length ? t('bots.svcJr.chOnly') : t('bots.svcJr.chFirst')}</small></div>
        <button type="button" className="btn sm primary" disabled={!d.usable} title={d.usable ? undefined : t('bots.svcGl.fixUrl')} onClick={() => setDialog({ add: true })}><Icon.Plus size={12} />{t('bots.svcJr.title2')}</button>
      </div>
      {dialog?.add && <JiraTokenDialog onClose={() => setDialog(null)} onToast={onToast} onSaved={jr.load} />}
      {dialog?.edit && <JiraTokenDialog conn={dialog.edit} onClose={() => setDialog(null)} onToast={onToast} onSaved={jr.load} />}
    </>
  );
}

function KeyPicker({ connId, chosen, onChange, exclude = [] }) {
  const { t } = useT();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!connId) return undefined;
    let live = true;
    window.room.api('GET', `/api/svc-connect/jira/${connId}/projects`).then((r) => { if (live) setList(r.projects || []); }, (e) => { if (live) { setList([]); setError(e.message); } });
    return () => { live = false; };
  }, [connId]);
  const shown = (list || []).filter((p) => !exclude.includes(p.key));
  if (list === null) return <p className="svc-mut">{t('bots.svcJr.loadingP')}</p>;
  return (
    <>
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {!shown.length && !error && <p className="svc-mut gh-empty">{t('bots.svcJr.noP')}</p>}
      {shown.length > 0 && (
        <div className="gh-repos" role="group" aria-label={t('bots.svcJr.projAria')}>
          {shown.map((p) => (
            <label key={p.key} className={`gh-repo${chosen.includes(p.key) ? ' on' : ''}`}>
              <input type="checkbox" checked={chosen.includes(p.key)} onChange={(e) => onChange(e.target.checked ? [...chosen, p.key] : chosen.filter((x) => x !== p.key))} />
              <Icon.Ticket size={13} /><code>{p.key}</code><span className="svc-mut">{p.name}</span>
            </label>
          ))}
        </div>
      )}
    </>
  );
}

/** 아직 켜지 않은 봇의 Jira 연결 흐름 */
export function JiraConnect({ bot, jr, preset = [], onToast, onDone, compact = false }) {
  const { t } = useT();
  const conns = jr.data?.connections || [];
  const [connId, setConnId] = useState(null);
  const [chosen, setChosen] = useState(preset);
  const [manual, setManual] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  if (!jr.data) return <p className="svc-mut">{t('bots.svcJr.checkingConn')}</p>;
  const cid = connId ?? conns.find((c) => c.status === 'ok')?.id ?? null;
  const conn = conns.find((c) => c.id === cid);
  const connect = () => run('on', async () => {
    setError('');
    try {
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/jira`, { connectionId: cid, scopes: chosen });
      onToast(t('bots.svcJr.on', { list: chosen.join(', ') }));
      if (r.setup?.manual) setManual(r.setup.manual);
      else onDone?.();
    } catch (e) { setError(e.message); }
  });
  const step = !conns.length ? 0 : manual ? 2 : 1;
  return (
    <div className={`gh-flow${compact ? ' compact' : ''}`}>
      <ol className="gh-steps" aria-label={t('bots.svcGh.stepsAria')}>
        {[t('bots.svcJr.step1'), t('bots.svcGl.step2'), t('bots.svcGl.step3')].map((lb, i) => <li key={i} className={i < step ? 'done' : i === step ? 'now' : ''}><i aria-hidden="true">{i < step ? <Icon.Check size={10} /> : i + 1}</i>{lb}</li>)}
      </ol>
      <div className="gh-how"><span className="svc-mut">{t('bots.svcGh.howCall')}</span><code>{conn?.prefix || '/ohabout'} {bot.handle} {t('bots.svcGh.sayWhat')}</code><span className="svc-mut">{t('bots.svcGh.or')}</span><code>@{bot.handle}</code><span className="svc-mut">{t('bots.svcGh.or')}</span><code>{t('bots.svcGh.labelCode', { handle: bot.handle })}</code></div>
      {step === 0 && (
        <div className="gh-line"><span>{t('bots.svcJr.firstSite')}</span>
          <button type="button" className="btn sm primary" disabled={!jr.data.usable} onClick={() => setAdding(true)}>{t('bots.svcJr.title2')}</button></div>
      )}
      {step === 1 && (
        <>
          {conns.length > 1 && <Select size="sm" value={String(cid ?? '')} onChange={(v) => setConnId(Number(v))} aria-label={t('bots.svcJr.connAria')} options={conns.map((c) => ({ value: String(c.id), label: `${c.host} · ${c.account}` }))} />}
          <KeyPicker connId={cid} chosen={chosen} onChange={setChosen} />
          <div className="gh-line">
            <button type="button" className="link-btn" onClick={() => setAdding(true)}>{t('bots.svcJr.otherSite')}</button>
            <span className="grow" />
            <BusyButton className="btn sm primary" busy={busy === 'on'} busyText={t('bots.svcGl.makingHook')} disabled={!chosen.length || !cid || !!busy} onClick={connect}>{t('bots.svcGh.connect')}</BusyButton>
          </div>
        </>
      )}
      {step === 2 && (
        <>
          <ManualHook provider="jira" manual={manual} onToast={onToast} />
          <div className="gh-line"><span className="grow" /><button type="button" className="btn sm primary" onClick={() => onDone?.()}>{t('bots.svcGl.allDone')}</button></div>
        </>
      )}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {adding && <JiraTokenDialog onClose={() => setAdding(false)} onToast={onToast} onSaved={jr.load} />}
    </div>
  );
}

/** 봇 연결 탭 Jira 카드 안 */
export function JiraBotBody({ bot, k, jrBot, onToast, onReload }) {
  const { t } = useT();
  const d = jrBot.data;
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [calls, setCalls] = useState(false);
  const [busy, run] = useBusy();
  const scopes = k.scopes || [];
  const save = (next, msg) => run('save', async () => {
    try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/jira`, { scopes: next }); await onReload(); await jrBot.load(); onToast(msg); setAdding(false); setChosen([]); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const retry = async () => {
    try { const r = await window.room.api('POST', `/api/svc-connect/jira/${k.connectionId}/hook`, {}); await jrBot.load(); onToast(t(r.hook?.state === 'ok' ? 'bots.svcJr.hookMade' : 'bots.svcJr.hookNot')); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const rotate = () => run('rotate', async () => {
    try { const r = await window.room.api('POST', `/api/svc-connect/jira/${k.connectionId}/secret`, {}); await jrBot.load(); onToast(t(r.updated ? 'bots.svcJr.secretDone' : 'bots.svcJr.secretManual')); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const hook = d?.hook;
  return (
    <div className="svc-conn-list">
      {scopes.map((s) => (
        <div key={s} className="svc-conn-row">
          <Icon.Ticket size={13} /><code className="svc-scope">{s}</code>
          <span className="grow" />
          <button type="button" className="btn sm text" disabled={!!busy || scopes.length < 2} title={scopes.length < 2 ? t('bots.svcGl.oneOnly') : undefined}
            onClick={() => save(scopes.filter((x) => x !== s), t('bots.svcGh.removedRepo', { repo: s }))}>{t('bots.svcGh.remove')}</button>
        </div>
      ))}
      {!adding && (
        <div className="svc-conn-row">
          <button type="button" className="btn sm" onClick={() => setAdding(true)}><Icon.Plus size={12} />{t('bots.svcGl.addProject')}</button>
          <span className={`svc-mut${hook?.state === 'failed' ? ' bad' : hook?.state === 'manual' ? ' warn' : ''}`}>{hook ? `${HOOK[hook.state] || hook.state}${hook.lastEventAt ? ` · ${t('bots.svcJr.lastCall', { ago: agoText(hook.lastEventAt) })}` : ''}` : ''}</span>
          <span className="grow" />
          <button type="button" className="btn sm text" onClick={() => setCalls(!calls)}>{t('bots.svcJr.calls', { n: (d?.deliveries || []).length })}</button>
          <BusyButton className="btn sm text" onClick={rotate}>{t('bots.svcJr.rotate')}</BusyButton>
        </div>
      )}
      {adding && (
        <div className="gh-add">
          <KeyPicker connId={k.connectionId} chosen={chosen} onChange={setChosen} exclude={scopes} />
          <div className="gh-line">
            <span className="grow" />
            <button type="button" className="btn sm text" onClick={() => setAdding(false)}>{t('bots.svcGh.cancel')}</button>
            <BusyButton className="btn sm primary" disabled={!chosen.length || !!busy} onClick={() => save([...scopes, ...chosen], t('bots.svcJr.added', { list: chosen.join(', ') }))}>{t('bots.svcGh.add')}</BusyButton>
          </div>
        </div>
      )}
      {calls && (
        <div className="gh-deliveries">
          {(d?.deliveries || []).map((x) => <small key={x.id} className="gh-delivery"><span>{agoText(x.at)}</span><code>{x.event || '-'}</code><span className={`svc-code${x.status >= 400 ? ' bad' : ' ok'}`}>{x.status}</span><span className="svc-mut">{x.result}</span></small>)}
          {!(d?.deliveries || []).length && <small className="svc-mut">{t('bots.svcJr.callsNone')}</small>}
        </div>
      )}
      {d?.manual && <ManualHook provider="jira" manual={d.manual} onToast={onToast} onRetry={retry} />}
      {d && !d.linked && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>{t('bots.svcJr.relink')}</span></div>}
    </div>
  );
}

/** Jira 카드 요약 줄(목업 07): "acme.atlassian.net · SHOP, PPP · 답 계정 나주인" */
export function jiraSub(k, d) {
  const c = (d?.connections || []).find((x) => x.id === k.connectionId);
  return [c?.host || k.connection?.label, (k.scopes || []).join(', '), c ? tNow('bots.svcJr.replyAcct', { acct: c.account }) : ''].filter(Boolean).join(' · ');
}

// ---------- 트리거 탭 규칙 칸

export const JIRA_RULE_DEFAULT = { groups: [], projects: [], statuses: [], issueTypes: [], labels: [], skipOwn: true };
export const jiraRuleOf = (events) => ({ ...JIRA_RULE_DEFAULT, ...(events || {}) });
export const jiraRuleOut = (r) => ({ groups: r.groups, projects: r.projects, statuses: r.statuses, issueTypes: r.issueTypes, labels: r.labels, skipOwn: r.skipOwn });
const list = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);

export function JiraRuleFields({ rule, setRule, scopes = [], prefix = '/ohabout', handle = '' }) {
  const { t } = useT();
  const set = (patch) => setRule({ ...rule, ...patch });
  return (
    <>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.source')}</span>
        <div className="svc-form-v">
          <div className="gh-src"><Icon.Ticket size={14} /><b>Jira</b>
            <div className="gh-repo-chips">
              {scopes.map((s) => (
                <label key={s} className={`gh-repo sm${rule.projects.includes(s) ? ' on' : ''}`}>
                  <input type="checkbox" checked={rule.projects.includes(s)} onChange={(e) => set({ projects: e.target.checked ? [...rule.projects, s] : rule.projects.filter((x) => x !== s) })} /><code>{s}</code>
                </label>
              ))}
            </div>
          </div>
          <small className="svc-mut">{t(rule.projects.length ? 'bots.svcJr.scopeSome' : 'bots.svcJr.scopeAll')}</small>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.what')}<small>{t('bots.svcGh.eventGroups', { n: JIRA_GROUPS.length })}</small></span>
        <div className="svc-form-v">
          <div className="svc-events gh-groups">
            {JIRA_GROUPS.map((g) => (
              <label key={g.id} className={`svc-event${rule.groups.includes(g.id) ? ' on' : ''}`}>
                <Toggle checked={rule.groups.includes(g.id)} label={g.label} onChange={(on) => set({ groups: on ? [...rule.groups, g.id] : rule.groups.filter((x) => x !== g.id) })} />
                <span>{g.label}</span>
              </label>
            ))}
          </div>
          {rule.groups.includes('status') && <div className="svc-form-line"><span className="svc-mut">{t('bots.svcJr.statusAfter')}</span><input className="input sm" value={rule.statuses.join(', ')} placeholder={t('bots.svcJr.statusPh')} onChange={(e) => set({ statuses: list(e.target.value) })} aria-label={t('bots.svcJr.statusAfter')} /></div>}
          {rule.groups.includes('label') && <div className="svc-form-line"><span className="svc-mut">{t('bots.svcGh.labelName')}</span><input className="input sm" value={rule.labels.join(', ')} placeholder={t('bots.svcJr.labelPh')} onChange={(e) => set({ labels: list(e.target.value) })} aria-label={t('bots.svcGh.labelName')} /></div>}
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.filter')}</span>
        <div className="svc-form-v gh-filters">
          <div className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcJr.issueType')}</span><input className="input sm" value={rule.issueTypes.join(', ')} placeholder={t('bots.svcJr.issueTypePh')} onChange={(e) => set({ issueTypes: list(e.target.value) })} aria-label={t('bots.svcJr.issueType')} /></div>
          <label className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcGh.skipOwn')}</span><Toggle checked={rule.skipOwn} label={t('bots.svcGh.skipOwn')} onChange={(v) => set({ skipOwn: v })} /><span className="svc-mut">{t('bots.svcGh.defOn')}</span></label>
          {rule.skipOwn
            ? <div className="svc-note gh-own"><Icon.Info size={14} /><span><b>{t('bots.svcGh.ownHead')}</b> {tSlots(t, 'bots.svcJr.ownBody', { code: <code>{prefix} {handle}</code> })}</span></div>
            : <div className="svc-note warn gh-own"><Icon.Info size={14} /><span>{t('bots.svcJr.ownWake')}</span></div>}
        </div>
      </div>
    </>
  );
}
