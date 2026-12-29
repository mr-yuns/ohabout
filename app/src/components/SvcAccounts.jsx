import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Confirm, FailRow, Icon, IconButton, Menu, MenuItem } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { providerIcon } from '../lib/serviceBots.js';
import { connStatusOf } from '../lib/svcText.js';
import { GithubServerRow, serverNameOf, useGithubConnect } from './ServiceBotGithub.jsx';
import { CopyRow } from './ServiceBotHook.jsx';
import { useGoogle } from './ServiceBotGoogle.jsx';
import GoogleSetup from './SvcGoogleSetup.jsx';
import { LeftApps, ServiceLogo } from './SvcServices.jsx';
import { useSvcRead } from '../lib/svcRead.js';

// 서비스 봇 외부 연결의 서버 쪽(서비스 봇 설계안 7.9): 설정 › 서버의 공개 주소(바깥에서 닿는지)와 서버 연결(GitHub 앱 같은 scope server).
//   관리자(data.admin)에게만 보여요. 사람마다의 연결은 설정 › 연결한 서비스(ConnectedServices.jsx), 봇마다의 연결은 봇 설정 › 연결(SvcConnList.jsx)이에요.

const NEEDS_FIX = ['relogin', 'admin', 'expiring'];

/** 외부 연결 자료(GET /api/svc-connect)와 손볼 연결 수. enabled: features.svcBotConnectors */
export function useSvcConnect(enabled) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  // fetchData: 실패를 던져요(당겨서 새로 고침). load: 실패를 화면 글로 남겨요.
  const fetchData = useCallback(async () => {
    if (!enabled) return;
    setData(await window.room.api('GET', '/api/svc-connect'));
    setError(null);
  }, [enabled]);
  const load = useCallback(async () => {
    try { await fetchData(); } catch (e) { setError(e || new Error('svc_connect')); }
  }, [fetchData]);
  useEffect(() => {
    void load();
    if (!enabled) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections' || msg?.type === 'svc.changed') void load(); });
  }, [enabled, load]);
  const fix = (list) => (list || []).filter((c) => NEEDS_FIX.includes(c.status)).length;
  // 손볼 연결 수: 서버 쪽은 설정 › 서버 연결 메뉴 표시, 내 연결은 봇 연결 묶음의 [내 계정 연결] 표시
  const needsServer = data?.admin ? fix(data.serverConnections) + (data.server && !data.server.usable ? 1 : 0) : 0;
  return { data, error, load, fetchData, needsServer, needsMine: fix(data?.mine) };
}

function Chip({ status }) {
  const c = connStatusOf(status);
  return <span className={`svc-st ${c.tone}`}>{c.tone === 'ok' ? <Icon.Check size={11} /> : c.tone === 'bad' ? <Icon.Info size={11} /> : <Icon.Clock size={11} />}{c.label}</span>;
}

function ConnRow({ c, onDrop }) {
  const { t } = useT();
  const [sure, setSure] = useState(false);
  const G = Icon[providerIcon(c.provider)] || Icon.Plug;
  return (
    <div className={`conn-row${NEEDS_FIX.includes(c.status) ? ` ${connStatusOf(c.status).tone}` : ''}`} data-conn={c.id}>
      <span className="conn-icon" aria-hidden="true"><G size={17} /></span>
      <div className="conn-text"><b>{c.providerLabel}{c.label ? ` · ${c.label}` : ''}</b><small>{c.lastError || c.baseUrl.replace(/^https?:\/\//, '')}</small></div>
      <Chip status={c.status} />
      <BusyButton className="btn sm" onClick={() => setSure(true)}>{t('settings.connections.drop')}</BusyButton>
      {sure && <Confirm title={t('bots.svcAcc.dropAsk', { name: c.providerLabel })} danger confirmLabel={t('settings.connections.drop')} onClose={() => setSure(false)} onConfirm={async () => { await onDrop(); setSure(false); }}>{t('settings.connections.dropTip')}</Confirm>}
    </div>
  );
}

// 서버 공개 주소 문제를 설정 이름(PUBLIC_URL·room.env) 없이 쉬운 말로(2026-12 글라스 개편 소유자 승인 제안, 점검 M-20). 다른 까닭은 서버 글 그대로.
const PLAIN_URL_PROBLEM = { empty: 'settings.connections.plainEmpty', notHttps: 'settings.connections.plainNotHttps' };
export const plainUrlProblem = (srv, t) => (PLAIN_URL_PROBLEM[srv?.problemCode] ? t(PLAIN_URL_PROBLEM[srv.problemCode]) : srv?.problem || '');

/**
 * 회사가 함께 쓰는 Google 앱 한 줄: 회사 관리자가 한 번 만들어 두면 직원은 로그인만 해요. 고칠 수 없는 사람과 옛 서버에는 그리지 않아요.
 * title: 있으면 묶음 하나로(설정 › 회사), 없으면 서버 연결 묶음의 한 줄로
 */
export function GoogleCompany({ title = '', onToast }) {
  const { t } = useT();
  const all = useSvcRead('connect', () => window.room.api('GET', '/api/svc-connect'));
  const co = all.data?.google;
  const on = !!co?.org && co.canSet === true;
  const gg = useGoogle(on);
  const [setup, setSetup] = useState('');
  const [menu, setMenu] = useState(null);
  const [ask, setAsk] = useState(false);
  if (!on) return null;
  const drop = async () => { try { await window.room.api('DELETE', '/api/svc-connect/google/company'); setAsk(false); await all.load(); } catch (e) { onToast(e.message, null, 'error'); } };
  const row = (
    <div className="conn-row">
      <span className="conn-icon gray" aria-hidden="true"><ServiceLogo id="google" size={18} /></span>
      <div className="conn-text"><b>Google</b><small>{t(co.set ? 'settings.connections.googleOn' : 'settings.connections.googleOff')}</small></div>
      {co.set ? <IconButton label={t('bots.ct.manageLabel', { label: 'Google' })} active={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
        : <button type="button" className="btn sm" onClick={() => setSetup('new')}>{t('settings.connections.googleStart')}</button>}
      {menu ? (
        <Menu anchor={menu} align="right" width={220} label={t('bots.ct.manageLabel', { label: 'Google' })} onClose={() => setMenu(null)}>
          <MenuItem icon={<Icon.File size={14} />} onClick={() => { setMenu(null); setSetup('client'); }}>{t('bots.svcAcc.swapFile')}</MenuItem>
          <MenuItem icon={<Icon.Trash size={14} />} danger onClick={() => { setMenu(null); setAsk(true); }}>{t('settings.connections.googleDrop')}</MenuItem>
        </Menu>
      ) : null}
      {setup ? <GoogleSetup g={gg} company={co} start={setup === 'new' ? '' : setup} onClose={() => setSetup('')} onDone={async () => { await all.load(); setSetup(''); }} /> : null}
      {ask ? <Confirm title={t('settings.connections.googleDropAsk')} danger confirmLabel={t('settings.connections.googleDrop')} onConfirm={drop} onClose={() => setAsk(false)}>{t('settings.connections.googleDropBody')}</Confirm> : null}
    </div>
  );
  return title ? <div className="set-group"><h3>{title}</h3><div className="conn-card">{row}</div></div> : row;
}

/** 설정 › 회사와 관리 › 서버(앱 관리자) 안의 서버 연결 묶음: 서버 공개 주소와 서버 단위 연결. 서버가 관리자로 보지 않으면 그리지 않아요 */
export function ServerConnSection({ conn, onToast, refreshRef = null }) {
  const { t } = useT();
  const { data, error, load, fetchData } = conn;
  const hasGithub = (data?.providers || []).some((p) => p.id === 'github');
  const gh = useGithubConnect(!!data && hasGithub);
  // 서버 탭을 위로 당기면(또는 F5·⌘R) 서버 상태와 함께: 서버 공개 주소를 다시 확인하고 연결 목록·GitHub 앱 줄을 다시 읽어요([다시 확인] 단추 대신).
  const refresh = async () => {
    await window.room.api('POST', '/api/svc-connect/server/check', {});
    await fetchData();
    if (hasGithub) await gh.load?.();
  };
  if (refreshRef) refreshRef.current = refresh;
  const [how, setHow] = useState(false); // 공개 주소를 넣는 법
  const [left, setLeft] = useState(null); // 끊은 뒤 GitHub 에 남은 앱
  const title = <h3>{t('settings.server.conn')}</h3>;
  if (!data) return <div className="set-group">{title}{error ? <FailRow error={error} onRetry={load} /> : <p className="set-sub">{t('common.loading')}</p>}</div>;
  if (!data.admin) return null;
  const srv = data.server || {};
  const serverProviders = (data.providers || []).filter((p) => p.scope === 'server');
  const serverConns = data.serverConnections || [];
  const drop = async (c) => {
    try { await window.room.api('DELETE', `/api/svc-connect/connections/${c.id}`); await load(); return true; } catch (e) { onToast(e.message, null, 'error'); return false; }
  };
  const dropGithub = async (app) => {
    const c = serverConns.find((x) => x.provider === 'github');
    if (!c || !await drop(c)) return;
    setLeft({ id: 'github', items: [app] });
    await gh.load();
  };
  // 쓸 수 없는 까닭은 줄 오른쪽 한 줄로(빨간 상자 없이, r3 D6)
  const reach = srv.reachable === true && srv.https ? { tone: 'ok', text: t('settings.connections.reachable') }
    : srv.problem ? { tone: 'bad', text: plainUrlProblem(srv, t) } : { tone: '', text: t('settings.connections.notChecked') };
  return (
    <div className="set-group">
      {title}
      <div className="conn-card">
        <div className="conn-row">
          <span className="conn-icon gray" aria-hidden="true"><Icon.Link size={16} /></span>
          <div className="conn-text">
            <b>{t('settings.connections.publicUrl')}</b>
            {/* 주소가 비었으면 오른쪽 상태 한 줄('공개 주소가 비어 있어요')이 같은 말을 하므로 설명 줄에는 되풀이하지 않아요 */}
            <small>{srv.publicUrl && <><code>{srv.publicUrl}</code> · </>}{t('settings.connections.publicUrlSub')}</small>
          </div>
          <span className={`conn-reach ${reach.tone}`} role={reach.tone === 'bad' ? 'status' : undefined}>{reach.tone === 'ok' ? <Icon.Check size={13} /> : reach.tone === 'bad' ? <Icon.Info size={13} /> : null}{reach.text}</span>
          {['empty', 'notHttps'].includes(srv.problemCode) && <button type="button" className="btn sm text" aria-expanded={how} onClick={() => setHow(!how)}>{t('settings.connections.urlHow')}</button>}
        </div>
        {how && !srv.usable && (
          <div className="conn-row">
            <div className="conn-text"><small className="selectable">{t('settings.connections.urlHowBody')}</small><CopyRow label="room.env" value="PUBLIC_URL=https://" /></div>
          </div>
        )}
        {hasGithub && <GithubServerRow gh={gh} serverName={serverNameOf(srv.publicUrl)} publicUrl={srv.publicUrl || ''} usable={!!srv.usable} onToast={onToast} onAddress={() => setHow(true)} onDrop={dropGithub} />}
        <GoogleCompany onToast={onToast} />
        {serverConns.filter((c) => !(hasGithub && c.provider === 'github')).map((c) => <ConnRow key={c.id} c={c} onDrop={() => drop(c)} />)}
        {!hasGithub && !serverConns.length && (
          <div className="conn-row empty">
            <span className="conn-icon gray" aria-hidden="true"><Icon.Server size={16} /></span>
            <div className="conn-text"><b>{t('settings.connections.noServerConn')}</b><small>{serverProviders.length ? t('settings.connections.serverCan', { list: serverProviders.map((p) => p.label).join(' · ') }) : t('settings.connections.serverNone')}</small></div>
          </div>
        )}
      </div>
      {left ? <LeftApps {...left} onClose={() => setLeft(null)} /> : null}
    </div>
  );
}
