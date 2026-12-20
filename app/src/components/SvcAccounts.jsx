import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon } from '../ui.jsx';
import { useScreenFail } from '../lib/appNotice.js';
import { useT } from '../lib/i18n.jsx';
import { connLine, providerIcon } from '../lib/serviceBots.js';
import { connStatusOf } from '../lib/svcText.js';
import { GithubMineRows, GithubServerRow, useGithubConnect } from './ServiceBotGithub.jsx';
import { GitlabMineRows, useGitlab } from './ServiceBotGitlab.jsx';
import { JiraMineRows, useJira } from './ServiceBotJira.jsx';
import { SlackMineRows, useSlack } from './ServiceBotSlack.jsx';
import { GoogleMineRows, useGoogle } from './ServiceBotGoogle.jsx';

// 서비스 봇 외부 연결(서비스 봇 설계안 7.9, PR 8 틀). 자리가 둘이에요(r3 D6, 2026-12-15):
//   서버 연결(관리자)   설정 › 회사와 관리 › 서버 연결: 서버 공개 주소(바깥에서 닿는지)와 서버 연결(GitHub 앱 같은 scope server). 관리자(data.admin)에게만 보여요
//   내 계정 연결        서비스 봇 › 설정 › 연결 묶음의 [내 계정 연결]: 사람 단위 연결(GitLab 인스턴스·Jira 사이트·Slack 워크스페이스·Google 등)과
//                       내 외부 계정(다른 사람의 봇이 나를 알아보는 이름, ext_identities). 한 번 이으면 봇에서는 [켜기]만, [끊기]는 그 연결을 쓰는 트리거를 멈춤
// 공급자 줄은 공급자 파일(ServiceBotGithub·Gitlab·Jira·Slack·Google.jsx)이 그려요. 서버가 꽂은 공급자 목록(providers)으로 무엇을 쓸 수 있는지 보여요.

const NEEDS_FIX = ['relogin', 'admin', 'expiring'];

/** 외부 연결 자료(GET /api/svc-connect)와 손볼 연결 수. enabled: features.svcBotConnectors */
export function useSvcConnect(enabled) {
  const { t } = useT();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  // fetchData: 실패를 던져요(당겨서 새로 고침). load: 실패를 화면 글로 남겨요.
  const fetchData = useCallback(async () => {
    if (!enabled) return;
    setData(await window.room.api('GET', '/api/svc-connect'));
    setError('');
  }, [enabled]);
  const load = useCallback(async () => {
    try { await fetchData(); } catch (e) { setError(e?.message || t('settings.connections.loadFailed')); }
  }, [fetchData, t]);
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

function ConnRow({ c, canDrop, onDrop }) {
  const { t } = useT();
  const [sure, setSure] = useState(false);
  const G = Icon[providerIcon(c.provider)] || Icon.Plug;
  return (
    <div className={`conn-row${NEEDS_FIX.includes(c.status) ? ` ${connStatusOf(c.status).tone}` : ''}`} data-conn={c.id}>
      <span className="conn-icon" aria-hidden="true"><G size={17} /></span>
      <div className="conn-text">
        <b>{c.providerLabel}{c.label ? ` · ${c.label}` : ''}</b>
        <small>{connLine(c)}</small>
      </div>
      <Chip status={c.status} />
      {canDrop && (sure
        ? <><button type="button" className="btn sm text" onClick={() => setSure(false)}>{t('settings.connections.keep')}</button><BusyButton className="btn sm danger" onClick={onDrop}>{t('settings.connections.drop')}</BusyButton></>
        : <button type="button" className="btn sm" onClick={() => setSure(true)} title={t('settings.connections.dropTip')}>{t('settings.connections.drop')}</button>)}
    </div>
  );
}

/** 공개 주소의 첫 마디(앱 이름 기본값 "ohabout · <서버 이름>") */
// 서버 이름: 주소의 첫 토막(www 는 건너뜀). https://www.ohabout.com → ohabout
const serverNameOf = (url) => { try { const parts = new URL(url).hostname.split('.'); return (parts[0] === 'www' && parts.length > 2 ? parts[1] : parts[0]) || ''; } catch { return ''; } };

// 서버 공개 주소 문제를 설정 이름(PUBLIC_URL·room.env) 없이 쉬운 말로(2026-12 글라스 개편 소유자 승인 제안, 점검 M-20). 다른 까닭은 서버 글 그대로.
const PLAIN_URL_PROBLEM = { empty: 'settings.connections.plainEmpty', notHttps: 'settings.connections.plainNotHttps' };
export const plainUrlProblem = (srv, t) => (PLAIN_URL_PROBLEM[srv?.problemCode] ? t(PLAIN_URL_PROBLEM[srv.problemCode]) : srv?.problem || '');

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
  useScreenFail(!data && error ? error : '', load); // 처음 못 불러옴: 앱 맨 위 안내 띠(↻)
  const title = <h3>{t('settings.server.conn')}</h3>;
  if (!data) return <div className="set-group">{title}<p className="set-sub">{error ? t('misc.notice.notLoaded') : t('common.loading')}</p></div>;
  if (!data.admin) return null;
  const srv = data.server || {};
  const serverProviders = (data.providers || []).filter((p) => p.scope === 'server');
  const serverConns = data.serverConnections || [];
  const drop = async (c) => {
    try { await window.room.api('DELETE', `/api/svc-connect/connections/${c.id}`); onToast(t('settings.connections.dropped', { provider: c.providerLabel })); await load(); } catch (e) { onToast(e.message, null, 'error'); }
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
        </div>
        {hasGithub && <GithubServerRow gh={gh} serverName={serverNameOf(srv.publicUrl)} usable={!!srv.usable} onToast={onToast}
          onDrop={() => { const c = serverConns.find((x) => x.provider === 'github'); return c ? drop(c).then(gh.load) : null; }} />}
        {serverConns.filter((c) => !(hasGithub && c.provider === 'github')).map((c) => <ConnRow key={c.id} c={c} canDrop onDrop={() => drop(c)} />)}
        {!hasGithub && !serverConns.length && (
          <div className="conn-row empty">
            <span className="conn-icon gray" aria-hidden="true"><Icon.Server size={16} /></span>
            <div className="conn-text"><b>{t('settings.connections.noServerConn')}</b><small>{serverProviders.length ? t('settings.connections.serverCan', { list: serverProviders.map((p) => p.label).join(' · ') }) : t('settings.connections.serverNone')}</small></div>
          </div>
        )}
      </div>
    </div>
  );
}

/** 서비스 봇 › 설정 › 연결 › [내 계정 연결]: 내 연결과 내 외부 계정(사람 단위라 어느 봇에서 열어도 같아요) */
export default function SvcAccounts({ conn, onToast }) {
  const { t } = useT();
  const { data, error, load } = conn;
  const [adding, setAdding] = useState(null); // 손으로 잇는 공급자 id
  const [extId, setExtId] = useState('');
  const [label, setLabel] = useState('');
  const has = (id) => (data?.providers || []).some((p) => p.id === id);
  const hasGithub = has('github');
  const hasGitlab = has('gitlab');
  const hasJira = has('jira');
  const hasSlack = has('slack');
  const hasGoogle = has('google');
  const gh = useGithubConnect(!!data && hasGithub);
  const gl = useGitlab(!!data && hasGitlab);
  const jr = useJira(!!data && hasJira);
  const sl = useSlack(!!data && hasSlack);
  const gg = useGoogle(!!data && hasGoogle);
  const own = (c) => (c.provider === 'gitlab' && !!gl.data) || (c.provider === 'jira' && !!jr.data) || (c.provider === 'slack' && !!sl.data) || (c.provider === 'google' && !!gg.st); // 공급자 자료를 받으면 공급자 줄이 따로 그려요
  if (!data) return <p className="svc-mut" role="status">{error ? t('misc.notice.notLoaded') : t('common.loading')}</p>;
  const providers = data.providers || [];
  const userProviders = providers.filter((p) => p.scope === 'user');
  const manual = providers.filter((p) => p.identity === 'manual');
  const label0 = (id) => providers.find((p) => p.id === id)?.label || id;
  const drop = async (c, refresh = null) => {
    try { await window.room.api('DELETE', `/api/svc-connect/connections/${c.id}`); onToast(t('settings.connections.dropped', { provider: c.providerLabel })); await Promise.all([load(), refresh?.()]); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const unlink = async (i) => {
    try { await window.room.api('DELETE', `/api/svc-connect/identities/${i.provider}/${encodeURIComponent(i.extId)}`); onToast(t('settings.connections.unlinked')); await load(); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const link = async () => {
    try {
      await window.room.api('POST', '/api/svc-connect/identities', { provider: adding, extId: extId.trim(), label: label.trim() });
      setAdding(null); setExtId(''); setLabel('');
      onToast(t('settings.connections.linked'));
      await load();
    } catch (e) { onToast(e.message, null, 'error'); }
  };
  // 아무 연결도 없으면 빈 상자 둘(내 연결·외부 계정) 대신 한 덩어리(소유자 결정 MX-P10)
  const noMine = !(data.mine || []).length && !(hasGithub && gh.data?.app) && !(hasGitlab && gl.data) && !(hasJira && jr.data) && !(hasSlack && sl.data) && !(hasGoogle && gg.st);
  const noIds = !(data.identities || []).length;
  const allEmpty = noMine && noIds;
  return (
    <div className="svc-accounts">
      <h3 className="conn-h">{t('settings.connections.mine')}</h3>
      <p className="set-desc">{t('settings.connections.mineDesc')}</p>
      <div className="conn-card">
        {(data.mine || []).filter((c) => !own(c)).map((c) => <ConnRow key={c.id} c={c} canDrop onDrop={() => drop(c)} />)}
        {hasGithub && <GithubMineRows gh={gh} onToast={onToast} />}
        {hasGitlab && <GitlabMineRows gl={gl} onToast={onToast} onDrop={(c) => drop(c, gl.load)} />}
        {hasJira && <JiraMineRows jr={jr} onToast={onToast} onDrop={(c) => drop(c, jr.load)} />}
        {hasSlack && <SlackMineRows sl={sl} onToast={onToast} onDrop={(c) => drop(c, sl.load)} />}
        {hasGoogle && <GoogleMineRows g={gg} onToast={onToast} />}
        {noMine && (
          <div className="conn-row empty">
            <span className="conn-icon gray" aria-hidden="true"><Icon.Plug size={16} /></span>
            <div className="conn-text"><b>{allEmpty ? t('settings.connections.noneYet') : t('settings.connections.noMine')}</b><small>{userProviders.length ? t('settings.connections.userCan', { list: userProviders.map((p) => p.label).join(' · ') }) : t('settings.connections.userNone')}</small></div>
          </div>
        )}
      </div>

      {!(allEmpty && !manual.length) && <>
      <h3 className="conn-h">{t('settings.connections.ids')}</h3>
      <p className="set-desc">{t('settings.connections.idsDesc')}</p>
      <div className="conn-card conn-ids">
        {(data.identities || []).map((i) => {
          const G = Icon[providerIcon(i.provider)] || Icon.Plug;
          return (
            <span key={`${i.provider}:${i.extId}`} className="conn-id" title={`${label0(i.provider)} · ${i.how === 'oauth' ? t('settings.connections.howOauth') : i.how === 'email' ? t('settings.connections.howEmail') : t('settings.connections.howManual')}`}>
              <G size={13} /><span>{i.label || i.extId}</span>
              <button type="button" className="icon-btn xs" aria-label={t('settings.connections.unlinkLabel', { provider: label0(i.provider) })} onClick={() => unlink(i)}><Icon.Close size={11} /></button>
            </span>
          );
        })}
        {manual.filter((p) => !(data.identities || []).some((i) => i.provider === p.id)).map((p) => (
          <button key={p.id} type="button" className="conn-id dashed" onClick={() => setAdding(p.id)}><Icon.Plus size={12} />{t('settings.connections.link', { provider: p.label })}</button>
        ))}
        {noIds && !manual.length && !allEmpty && <small className="set-desc">{t('settings.connections.noIds')}</small>}
        {adding && (
          <div className="conn-add">
            <input className="input sm" placeholder={adding === 'jira' ? t('settings.connections.jiraPh') : t('settings.connections.idPh', { provider: label0(adding) })} value={extId} onChange={(e) => setExtId(e.target.value)} aria-label={t('settings.connections.idLabel')} />
            <input className="input sm" placeholder={t('settings.connections.namePh')} value={label} onChange={(e) => setLabel(e.target.value)} aria-label={t('settings.connections.nameLabel')} />
            <button type="button" className="btn sm text" onClick={() => setAdding(null)}>{t('common.cancel')}</button>
            <BusyButton className="btn sm primary" disabled={!extId.trim()} onClick={link}>{t('settings.connections.linkBtn')}</BusyButton>
          </div>
        )}
      </div>
      </>}
      <p className="conn-foot"><Icon.Lock size={12} />{t('settings.connections.foot')}</p>
    </div>
  );
}
