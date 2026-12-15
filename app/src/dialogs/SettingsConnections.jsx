import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon } from '../ui.jsx';
import PullRefresh from '../components/PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { useScreenFail } from '../lib/appNotice.js';
import { useT } from '../lib/i18n.jsx';
import { connLine, providerIcon } from '../lib/serviceBots.js';
import { connStatusOf } from '../lib/svcText.js';
import { GithubMineRows, GithubServerRow, useGithubConnect } from '../components/ServiceBotGithub.jsx';
import { GitlabMineRows, useGitlab } from '../components/ServiceBotGitlab.jsx';
import { JiraMineRows, useJira } from '../components/ServiceBotJira.jsx';
import { SlackMineRows, useSlack } from '../components/ServiceBotSlack.jsx';
import { GoogleMineRows, useGoogle } from '../components/ServiceBotGoogle.jsx';

// 설정 › 연결(서비스 봇 설계안 7.9, 목업 40, PR 8 틀). 세 묶음:
//   이 서버(관리자)  서버 공개 주소(바깥에서 닿는지 [다시 확인])와 서버 연결(GitHub 앱 같은 scope server). 관리자가 아니면 이 묶음을 보이지 않아요(손볼 수 없는 서버 정보라서)
//   내 연결          사람 단위 연결(GitLab 인스턴스·Jira 사이트·Slack 워크스페이스 토큰 등). 한 번 이으면 봇에서는 [켜기]만, [끊기]는 그 연결을 쓰는 트리거를 멈춤
//   내 외부 계정     다른 사람의 봇이 나를 알아보는 이름(ext_identities). 로그인·이메일로 이은 것과, 손으로 잇는 공급자의 [잇기]
// GitLab·Jira(PR 10): 내 연결에 주소·토큰 넣기 창·[토큰 바꾸기]·[끊기]·GitLab 계정 잇기(ServiceBotGitlab.jsx·ServiceBotJira.jsx).
// Google(PR 12): 이 Mac 의 Google 줄(키체인 토큰·테스트 모드·[다시 연결]·[끊기]·OAuth 클라이언트 [바꾸기]·처음 연결 마법사), 다른 Mac 의 Google 연결은 보기만(ServiceBotGoogle.jsx).
// 연결 만들기(OAuth·토큰 붙여 넣기)는 공급자 PR 이 이 자리에 단추를 더해요. GitHub(PR 9): 이 서버의 앱 줄·만들기 창, 내 연결의 설치·계정 잇기(ServiceBotGithub.jsx). 서버가 꽂은 공급자 목록(providers)으로 무엇을 쓸 수 있는지 보여요.

/** 설정 › 연결 자료(GET /api/svc-connect). 설정 왼쪽 메뉴의 배지(손볼 연결 수)도 여기서. enabled: features.svcBotConnectors */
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
  const needs = (data?.mine || []).concat(data?.serverConnections || []).filter((c) => ['relogin', 'admin', 'expiring'].includes(c.status)).length
    + (data?.admin && data?.server && !data.server.usable ? 1 : 0);
  return { data, error, load, fetchData, needs };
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
    <div className={`conn-row${['relogin', 'admin', 'expiring'].includes(c.status) ? ` ${connStatusOf(c.status).tone}` : ''}`} data-conn={c.id}>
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

export default function SettingsConnections({ conn, onToast }) {
  const { t } = useT();
  const { data, error, load, fetchData } = conn;
  const [adding, setAdding] = useState(null); // 손으로 잇는 공급자 id
  const [extId, setExtId] = useState('');
  const [label, setLabel] = useState('');
  const hasGithub = (data?.providers || []).some((p) => p.id === 'github');
  const gh = useGithubConnect(!!data && hasGithub);
  const hasGitlab = (data?.providers || []).some((p) => p.id === 'gitlab');
  const hasJira = (data?.providers || []).some((p) => p.id === 'jira');
  const gl = useGitlab(!!data && hasGitlab);
  const hasSlack = (data?.providers || []).some((p) => p.id === 'slack');
  const jr = useJira(!!data && hasJira);
  const sl = useSlack(!!data && hasSlack);
  const hasGoogle = (data?.providers || []).some((p) => p.id === 'google');
  const gg = useGoogle(!!data && hasGoogle);
  // 위로 당겨(또는 F5·⌘R) 새로 고침: 관리자면 서버 공개 주소도 다시 확인하고, 연결 목록·공급자 줄을 다시 읽어요([다시 확인] 단추 대신).
  const pull = usePullRefresh(async () => {
    if (data?.admin) await window.room.api('POST', '/api/svc-connect/server/check', {});
    await fetchData();
    await Promise.all([hasGithub && gh.load?.(), hasGitlab && gl.load?.(), hasJira && jr.load?.(), hasSlack && sl.load?.()].filter(Boolean));
  });
  const own = (c) => (c.provider === 'gitlab' && !!gl.data) || (c.provider === 'jira' && !!jr.data) || (c.provider === 'slack' && !!sl.data) || (c.provider === 'google' && !!gg.st); // 공급자 자료를 받으면 공급자 줄이 따로 그려요
  useScreenFail(!data && error ? error : '', load); // 처음 못 불러옴: 붉은 줄 + [다시 시도] 대신 앱 맨 위 안내 띠(↻)
  if (!data) return <><PullRefresh pull={pull} /><h2>{t('settings.nav.connections')}</h2><p className="set-sub">{error ? t('misc.notice.notLoaded') : t('common.loading')}</p></>;
  const srv = data.server || {};
  const providers = data.providers || [];
  const userProviders = providers.filter((p) => p.scope === 'user');
  const serverProviders = providers.filter((p) => p.scope === 'server');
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
  const reach = srv.reachable === true && srv.https ? { tone: 'ok', text: t('settings.connections.reachable') }
    : srv.problem ? { tone: 'bad', text: plainUrlProblem(srv, t) } : { tone: '', text: t('settings.connections.notChecked') };
  // 아무 연결도 없으면 빈 상자 셋(서버 연결·내 연결·외부 계정) 대신 한 덩어리(소유자 결정 MX-P10, 폰 연결 화면도 같게)
  const noServer = !data.admin || (!hasGithub && !(data.serverConnections || []).length);
  const noMine = !(data.mine || []).length && !(hasGithub && gh.data?.app) && !(hasGitlab && gl.data) && !(hasJira && jr.data) && !(hasSlack && sl.data) && !(hasGoogle && gg.st);
  const noIds = !(data.identities || []).length;
  const allEmpty = noServer && noMine && noIds;
  return (
    <>
      <PullRefresh pull={pull} />
      <h2>{t('settings.nav.connections')}</h2>
      <p className="set-sub">{t('settings.connections.sub')}</p>

      {data.admin && <>
      <h3 className="conn-h">{t('settings.connections.thisServer')}<span className="conn-admin"><Icon.Shield size={11} />{t('settings.connections.admin')}</span></h3>
      <p className="set-desc">{t('settings.adminOnlyNote')}</p>
      <div className="conn-card">
        {/* 쓸 수 없는 까닭은 카드 위 띠 한 곳에만(MX-022: 같은 말이 줄 아래와 오른쪽에 두 번, 좁은 칸에서 '(비어 있음)'이 꺾였음) */}
        {reach.tone === 'bad' && <div className="conn-band bad" role="status"><Icon.Info size={14} /><span><b>{reach.text}</b> {t('settings.connections.unreachable')}</span></div>}
        <div className="conn-row">
          <span className="conn-icon gray" aria-hidden="true"><Icon.Link size={16} /></span>
          <div className="conn-text">
            <b>{t('settings.connections.publicUrl')}</b>
            <small>{srv.publicUrl ? <code>{srv.publicUrl}</code> : <span className="conn-none">{t('settings.connections.empty')}</span>} · {t('settings.connections.publicUrlSub')}</small>
          </div>
          {reach.tone !== 'bad' && <span className={`conn-reach ${reach.tone}`}>{reach.tone === 'ok' ? <Icon.Check size={13} /> : null}{reach.text}</span>}
        </div>
        {data.admin && hasGithub && <GithubServerRow gh={gh} serverName={serverNameOf(srv.publicUrl)} usable={!!srv.usable} onToast={onToast}
          onDrop={() => { const c = (data.serverConnections || []).find((x) => x.provider === 'github'); return c ? drop(c).then(gh.load) : null; }} />}
        {data.admin && (data.serverConnections || []).filter((c) => !(hasGithub && c.provider === 'github')).map((c) => <ConnRow key={c.id} c={c} canDrop onDrop={() => drop(c)} />)}
        {data.admin && !allEmpty && !hasGithub && !(data.serverConnections || []).length && (
          <div className="conn-row empty">
            <span className="conn-icon gray" aria-hidden="true"><Icon.Server size={16} /></span>
            <div className="conn-text"><b>{t('settings.connections.noServerConn')}</b><small>{serverProviders.length ? t('settings.connections.serverCan', { list: serverProviders.map((p) => p.label).join(' · ') }) : t('settings.connections.serverNone')}</small></div>
          </div>
        )}
      </div>
      </>}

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
            <div className="conn-text"><b>{allEmpty ? t('settings.connections.noneYet') : t('settings.connections.noMine')}</b><small>{userProviders.length ? t('settings.connections.userCan', { list: userProviders.map((p) => p.label).join(' · ') }) : t('settings.connections.userNone')}</small>
              {allEmpty && data.admin && <small>{serverProviders.length ? t('settings.connections.serverCan', { list: serverProviders.map((p) => p.label).join(' · ') }) : t('settings.connections.serverNone')}</small>}
              {allEmpty && !manual.length && <small>{t('settings.connections.noIds')}</small>}</div>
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
    </>
  );
}
