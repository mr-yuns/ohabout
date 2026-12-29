import React, { useState } from 'react';
import { Confirm, ErrorLine, FailRow, Icon, IconButton, LoadFail, Menu, MenuItem } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { dateText } from '../lib/format.js';
import { connName, connsOf } from '../lib/svcConn.js';
import { useRowGuard } from '../lib/rowGuard.js';
import { useSvcRead } from '../lib/svcRead.js';
import { useBusy } from './ServiceBotParts.jsx';
import { startInstall, startLink, useGithubConnect } from './ServiceBotGithub.jsx';
import { useGitlab } from './ServiceBotGitlab.jsx';
import { useJira } from './ServiceBotJira.jsx';
import { useSlack } from './ServiceBotSlack.jsx';
import { useGoogle } from './ServiceBotGoogle.jsx';
import { LeftApps, SERVICE_DOES, ServiceLogo, serviceName } from './SvcServices.jsx';
import SvcConnect from './SvcConnect.jsx';
import GoogleSetup from './SvcGoogleSetup.jsx';
import '../svcConnect.css';

// 설정 › 연결한 서비스: 내 계정 연결을 한곳에. 여기서 끊으면 이 연결을 쓰는 봇이 모두 멈춰요.
//   봇 설정 › 연결과 같은 두 목록이에요. 연결한 것은 계정마다 한 줄, 연결할 수 있는 것은 하는 일 한 줄과 [연결].
//   그 아래 "내 이름": 봇이 나를 알아보는 이름. 토큰이나 로그인으로 확인한 것만 이어져요(손으로 적지 않아요).

const SERVICES = ['github', 'gitlab', 'jira', 'slack', 'google'];
const TONE = { bad: 0, warn: 1 };
const nothing = { data: null, error: '', load: async () => null };

/** 내 이름 지우기. 옛 서버에는 새 길이 없어서, 주소에 넣어도 되는 이름만 옛 길로 지워요 */
export async function unlinkName(api, { provider, extId }) {
  try { return await api('POST', '/api/svc-connect/identities/unlink', { provider, extId }); } catch (e) {
    if (e?.code === 'no_identity' || (e?.status !== undefined && e.status !== 404) || !/^[A-Za-z0-9._-]+$/.test(extId)) throw e;
    return api('DELETE', `/api/svc-connect/identities/${provider}/${extId}`);
  }
}

export default function ConnectedServices({ user, onToast, onServer = null, onMessageAdmin = null }) {
  const { t } = useT();
  const conn = useSvcRead('connect', () => window.room.api('GET', '/api/svc-connect'));
  const has = (id) => (conn.data?.providers || []).some((p) => p.id === id);
  const gh = useGithubConnect(has('github'));
  const gl = useGitlab(has('gitlab'));
  const jr = useJira(has('jira'));
  const sl = useSlack(has('slack'));
  const gg = useGoogle(has('google'));
  const co = conn.data?.google || null; // 회사가 함께 쓰는 Google 앱(옛 서버에는 없어요)
  const mineApp = !gg.st?.company; // 이 Mac 의 로그인이 내가 만든 앱으로 한 것인지. 회사 것이면 회사 관리자만 고쳐요
  const src = { gh, gl, glBot: nothing, jr, jrBot: nothing, sl, slBot: nothing, gg };
  const reads = { github: gh, gitlab: gl, jira: jr, slack: sl, google: { data: gg.st, error: gg.error, load: gg.load } };
  const [wiz, setWiz] = useState(null); // { id, mode, conn }
  const [setup, setSetup] = useState('');
  const [menu, setMenu] = useState(null);
  const [ask, setAsk] = useState(null); // { kind: 'drop' | 'forget' | 'name', id, … }
  const [left, setLeft] = useState(null); // 끊은 뒤 그 서비스에 남은 앱(LeftApps)
  const [busy, run] = useBusy();
  const reload = () => Promise.all([conn.load(), ...SERVICES.filter(has).map((id) => reads[id].load())]);
  const fail = (e) => { if (e?.code !== 'cancelled') onToast(e.message, null, 'error'); };
  const mine = (id) => (conn.data?.mine || []).filter((c) => c.provider === id);
  const used = (c) => (c?.bots ? t('bots.svcAcc.bots', { n: c.bots }) : '');

  // ---------- 연결한 것: 계정마다 한 줄. 문제 있는 줄만 색과 단추가 있고 맨 위로 와요
  const line = (c, name, more = []) => {
    if (c.status === 'relogin') return { tone: 'bad', text: t('bots.svcList.relogin', { name }), why: c.lastError, act: 'again' };
    if (c.status === 'expiring') return { tone: 'warn', text: c.expiresAt ? t('bots.svcList.ends', { day: dateText(c.expiresAt) }) : t('bots.svcList.endsSoon'), act: 'renew' };
    return { tone: '', text: [...more, used(mine(c.provider || '').find((m) => m.id === c.id) || c)].filter(Boolean).join(' · ') };
  };
  const rowsOf = (id) => {
    const name = serviceName(id);
    if (id === 'github') {
      return [
        ...(gh.data?.pending ? [{ key: 'gh:wait', name: '', tone: 'warn', text: t('bots.svcList.admin'), act: 'ask', plain: true }] : []),
        ...(gh.data?.installs || []).map((i) => ({ key: `gh:${i.installationId}`, name: i.account, install: i, tone: i.suspended ? 'warn' : '', text: i.suspended ? t('bots.svcAcc.paused') : [t('bots.svcList.count.repo', { n: i.repos.length }), used({ bots: i.botNames?.length })].filter(Boolean).join(' · ') })),
      ];
    }
    if (id === 'google') {
      return mine('google').map((c) => {
        const far = !!gg.st && c.google?.device !== gg.st.device;
        const bad = !far && !!gg.st?.relogin;
        return { key: `c:${c.id}`, name: c.extAccount, c, far, ...line({ ...c, provider: 'google', ...(bad ? { status: 'relogin', lastError: gg.st.error } : {}) }, 'Google', [far ? t('bots.svcAcc.otherMac', { name: c.google?.deviceName || 'Mac' }) : '']), ...(far ? { act: '' } : {}), week: !far && !bad && !!gg.st?.testing };
      });
    }
    const all = connsOf(id, src);
    return mine(id).map((m) => {
      const c = { ...m, ...(all.find((x) => x.id === m.id) || {}), provider: id };
      if (id === 'slack' && c.hasToken === false) return { key: `c:${m.id}`, name: connName(c), c, m, tone: 'warn', text: t('bots.svcAcc.needToken'), act: 'again' };
      const kind = id === 'gitlab' && ['project', 'group'].includes(c.tokenKind) ? t(`bots.svcAcc.token.${c.tokenKind}`) : '';
      return { key: `c:${m.id}`, name: connName(c) || m.label || m.extAccount || '', c, m, ...line(c, name, [kind]) };
    });
  };
  const groups = SERVICES.filter(has).map((id) => ({ id, items: rowsOf(id) }));
  const rows = groups.flatMap((g) => g.items.map((it) => ({ id: g.id, it }))).sort((a, b) => (TONE[a.it.tone] ?? 2) - (TONE[b.it.tone] ?? 2));
  const broken = SERVICES.filter((id) => has(id) && reads[id].error);
  const rest = groups.filter((g) => !g.items.length && !broken.includes(g.id));
  const loading = !conn.data ? !conn.error : SERVICES.some((id) => has(id) && !reads[id].data && !reads[id].error);

  // ---------- 내 이름: 알아보는 이름과 아직 모르는 서비스
  const names = conn.data?.identities || [];
  const known = (id, head = '') => names.some((i) => i.provider === id && (!head || i.extId.startsWith(head)));
  const unknown = [
    ...(gh.data?.app && gh.data.installs?.length && !known('github') ? [{ key: 'github', id: 'github', who: '', go: () => startLink(onToast) }] : []),
    ...connsOf('gitlab', src).filter((c) => c.status !== 'relogin' && c.tokenKind !== 'personal' && !known('gitlab', `${c.host}/`)).map((c) => ({ key: `gl:${c.id}`, id: 'gitlab', who: c.host, go: () => setWiz({ id: 'gitlab', mode: 'link', conn: c }) })),
    ...(known('jira') ? [] : connsOf('jira', src).slice(0, 1).map((c) => ({ key: `jr:${c.id}`, id: 'jira', who: c.host, go: () => setWiz({ id: 'jira', mode: 'link', conn: c }) }))),
    ...(sl.data?.linkTeams || []).map((x) => ({ key: `sl:${x.teamId}`, id: 'slack', who: x.teamName, go: () => run('link', async () => { try { window.room.openExternal((await window.room.api('POST', '/api/svc-connect/slack/link', { teamId: x.teamId })).url); } catch (e) { fail(e); } }) })),
  ];

  // ---------- 끊기와 지우기
  const drop = async () => {
    const { id, it } = ask;
    try {
      if (it.install) {
        const { installationId: no, account, accountType } = it.install;
        await window.room.api('DELETE', `/api/svc-connect/github/installs/${no}`);
        const org = accountType === 'Organization';
        setLeft({ id: 'github', items: [{ name: account, url: `${gh.data.app.baseUrl}${org ? `/organizations/${account}` : ''}/settings/installations/${no}` }], note: org ? t('bots.svcAcc.leftOrg') : '' });
      }
      else if (id === 'google') { const r = await window.room.svcGoogleDisconnect({}); if (!r.revoked) onToast(t('bots.svcGg.droppedNoRevoke'), null, 'warning', { label: t('bots.svcList.openSettings'), run: () => window.room.openExternal('https://myaccount.google.com/connections') }); }
      else {
        const r = await window.room.api('DELETE', `/api/svc-connect/connections/${it.c.id}`);
        if (r?.apps?.left?.length) setLeft({ id, items: r.apps.left });
      }
      setAsk(null);
      await reload();
    } catch (e) { fail(e); }
  };
  const forget = async () => {
    try { await window.room.api('POST', `/api/svc-connect/slack/${ask.it.c.id}/forget`, {}); setAsk(null); await reload(); } catch (e) { fail(e); }
  };
  const dropName = async () => {
    try { await unlinkName(window.room.api, ask.who); setAsk(null); await conn.load(); } catch (e) { fail(e); }
  };
  const again = (id, it) => (it.act === 'ask' ? void startInstall(null, onToast) : setWiz({ id, mode: 'again', conn: it.c }));
  const guard = useRowGuard(loading ? null : [...rows.map((r) => r.it.key), ...rest.map((g) => g.id), ...names.map((i) => `${i.provider}:${i.extId}`), ...unknown.map((u) => u.key)].join(' ')); // 줄이 바뀐 자리의 다른 단추를 이어 누르지 않게
  const pick = (fn) => () => { const m = menu; setMenu(null); fn(m); };
  // 끊으면 멈추는 내 봇들. 옛 서버는 GitHub 계정마다의 봇을 알려 주지 않아요(undefined)
  const inst = ask?.it?.install;
  const botNames = inst ? (gh.data?.installs || []).find((i) => i.installationId === inst.installationId)?.botNames : (ask?.it?.c && mine(ask.id).find((m) => m.id === ask.it.c.id)?.botNames) || [];
  return (
    <>
      <h2>{t('settings.nav.services')}</h2>
      <div className="svc-conns" {...guard}>
        {conn.error && !rows.length ? <LoadFail error={conn.error} onRetry={reload} /> : !conn.error && broken.length ? <ErrorLine text={t('bots.svcList.readFailed', { name: broken.map((id) => serviceName(id)).join(', ') })} onRetry={reload} /> : null}
        {loading && !rows.length ? <div className="svc-skel" role="status" aria-label={t('common.loading')}><i /><i /><i /></div> : null}
        {rows.length ? (
          <section>
            <h3 className="svc-conns-h">{t('bots.svcList.have')}</h3>
            <ul className="svc-conns-list">
              {rows.map(({ id, it }) => (
                <li key={it.key} className={`svc-crow${it.tone ? ` ${it.tone}` : ''}`}>
                  <span className="svc-crow-main"><ServiceLogo id={id} /><span><b>{serviceName(id)}</b>{it.name ? <small className="svc-acc-who" title={it.name}>{it.name}</small> : null}{it.text ? <small title={it.why || undefined}>{it.text}</small> : null}
                    {it.week ? <small className="svc-acc-week">{t('bots.svcList.week')} {mineApp || co?.canSet ? <button type="button" className="link-btn" onClick={() => setSetup('consent')}>{t('bots.svcList.weekFix')}</button> : null}</small> : null}</span></span>
                  {it.act ? <button type="button" className="btn sm" onClick={() => again(id, it)}>{t(it.act === 'ask' ? 'bots.svcWiz.askAgain' : it.act === 'renew' ? 'bots.svcList.renew' : 'bots.svcList.again')}</button> : null}
                  {it.plain || it.far ? null : <IconButton label={t('bots.ct.manageLabel', { label: `${serviceName(id)} ${it.name}` })} active={menu?.it.key === it.key} onClick={(e) => setMenu(menu?.it.key === it.key ? null : { id, it, at: e.currentTarget })}><Icon.More size={16} /></IconButton>}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {!loading && rest.length ? (
          <section>
            <h3 className="svc-conns-h">{t('bots.svcList.can')}</h3>
            <ul className="svc-conns-list">
              {rest.map((g) => (
                <li key={g.id} className="svc-crow">
                  <span className="svc-crow-main"><ServiceLogo id={g.id} /><span><b>{serviceName(g.id)}</b><small>{g.id === 'google' ? t('bots.svcAcc.google') : SERVICE_DOES[g.id] || ''}</small></span></span>
                  <button type="button" className="btn sm" aria-label={`${serviceName(g.id)} ${t('bots.svcWiz.connect')}`} onClick={() => setWiz({ id: g.id, mode: 'account' })}>{t('bots.svcWiz.connect')}</button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {names.length || unknown.length ? (
          <section>
            <h3 className="svc-conns-h">{t('bots.svcAcc.names')}</h3>
            <p className="svc-conns-d">{t('bots.svcAcc.namesDesc')}</p>
            <ul className="svc-conns-list">
              {names.map((i) => (
                <li key={`${i.provider}:${i.extId}`} className="svc-crow">
                  <span className="svc-crow-main"><ServiceLogo id={i.provider} /><span><b>{i.label || i.extId}</b><small>{serviceName(i.provider)}</small></span></span>
                  <button type="button" className="btn sm text" aria-label={`${i.label || i.extId} ${t('bots.action.delete')}`} onClick={() => setAsk({ kind: 'name', id: i.provider, who: i })}>{t('bots.action.delete')}</button>
                </li>
              ))}
              {unknown.map((u) => (
                <li key={u.key} className="svc-crow">
                  <span className="svc-crow-main"><ServiceLogo id={u.id} /><span><b>{serviceName(u.id)}</b><small>{[u.who, t('bots.svcAcc.nameNone')].filter(Boolean).join(' · ')}</small></span></span>
                  <button type="button" className="btn sm" disabled={!!busy} aria-label={`${serviceName(u.id)} ${t('bots.svcList.meTell')}`} onClick={u.go}>{t('bots.svcList.meTell')}</button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {conn.error && rows.length ? <FailRow later error={conn.error} onRetry={reload} /> : null}
        {conn.data && !conn.data.providers?.length ? <p className="svc-mut">{t('bots.ct.noProviders')}</p> : null}
      </div>
      {menu ? (
        <Menu anchor={menu.at} align="right" width={230} label={t('bots.ct.manageLabel', { label: `${serviceName(menu.id)} ${menu.it.name}` })} onClose={() => setMenu(null)}>
          {menu.id === 'github' ? <MenuItem icon={<Icon.Out size={14} />} onClick={pick(() => void startInstall(null, onToast))}>{t('bots.svcAcc.repos')}</MenuItem>
            : <MenuItem icon={<Icon.Plug size={14} />} onClick={pick((m) => setWiz({ id: m.id, mode: 'again', conn: m.it.c }))}>{t('bots.svcList.again')}</MenuItem>}
          {menu.id === 'google' ? (mineApp || co?.canSet) && <MenuItem icon={<Icon.File size={14} />} onClick={pick(() => setSetup('client'))}>{t('bots.svcAcc.swapFile')}</MenuItem>
            : <MenuItem icon={<Icon.Plus size={14} />} onClick={pick((m) => (m.id === 'github' && !(gh.data?.left > 0) ? void startInstall(null, onToast) : setWiz({ id: m.id, mode: 'account' })))}>{t('bots.svcAcc.more')}</MenuItem>}
          {menu.id === 'slack' && menu.it.c.hasToken ? <MenuItem icon={<Icon.Lock size={14} />} onClick={pick((m) => setAsk({ kind: 'forget', id: m.id, it: m.it }))}>{t('bots.svcSl.forgetToken')}</MenuItem> : null}
          <MenuItem icon={<Icon.Trash size={14} />} danger onClick={pick((m) => setAsk({ kind: 'drop', id: m.id, it: m.it }))}>{t('bots.svcAcc.drop')}</MenuItem>
        </Menu>
      ) : null}
      {ask?.kind === 'drop' ? (
        <Confirm title={t('bots.svcAcc.dropAsk', { name: inst ? `GitHub ${ask.it.name}` : serviceName(ask.id) })} danger confirmLabel={t('bots.svcAcc.drop')} onConfirm={drop} onClose={() => setAsk(null)}>
          {!botNames ? t('bots.svcAcc.dropGhBody') : botNames.length ? `${t('bots.svcAcc.dropBots', { n: botNames.length, list: botNames.join(', '), name: serviceName(ask.id) })}${ask.id === 'slack' && ask.it.c.hasToken ? ` ${t('bots.svcAcc.dropSlack')}` : ''}` : null}
        </Confirm>
      ) : null}
      {ask?.kind === 'forget' ? <Confirm title={t('bots.svcAcc.forgetAsk')} danger confirmLabel={t('bots.action.delete')} onConfirm={forget} onClose={() => setAsk(null)}>{t('bots.svcAcc.forgetBody')}</Confirm> : null}
      {ask?.kind === 'name' ? <Confirm title={t('bots.svcAcc.nameAsk', { who: ask.who.label || ask.who.extId })} danger confirmLabel={t('bots.action.delete')} onConfirm={dropName} onClose={() => setAsk(null)}>{t('bots.svcAcc.nameBody', { name: serviceName(ask.id) })}</Confirm> : null}
      {left ? <LeftApps {...left} onClose={() => setLeft(null)} /> : null}
      {wiz ? <SvcConnect key={`${wiz.id}:${wiz.mode}`} provider={wiz.id} mode={wiz.mode} conn={wiz.conn || null} src={src} server={conn.data?.server || null} admin={!!conn.data?.admin} email={user?.email || ''} onToast={onToast} onDone={conn.load} onClose={() => setWiz(null)} onServer={onServer} onAskAdmin={onMessageAdmin} /> : null}
      {setup ? <GoogleSetup g={gg} company={mineApp ? null : co} start={setup} onClose={() => setSetup('')} /> : null}
    </>
  );
}
