import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon } from '../ui.jsx';
import { connLine, providerIcon } from '../lib/serviceBots.js';
import { connStatusOf } from '../../core/serviceBotText.mjs';
import { GithubMineRows, GithubServerRow, useGithubConnect } from '../components/ServiceBotGithub.jsx';
import { GitlabMineRows, useGitlab } from '../components/ServiceBotGitlab.jsx';
import { JiraMineRows, useJira } from '../components/ServiceBotJira.jsx';
import { SlackMineRows, useSlack } from '../components/ServiceBotSlack.jsx';
import { GoogleMineRows, useGoogle } from '../components/ServiceBotGoogle.jsx';

// 설정 › 연결(서비스 봇 설계안 7.9, 목업 40, PR 8 틀). 세 묶음:
//   이 서버(관리자)  서버 공개 주소(바깥에서 닿는지 [다시 확인])와 서버 연결(GitHub 앱 같은 scope server). 관리자가 아니면 공개 주소 줄만 읽기 전용
//   내 연결          사람 단위 연결(GitLab 인스턴스·Jira 사이트·Slack 워크스페이스 토큰 등). 한 번 이으면 봇에서는 [켜기]만, [끊기]는 그 연결을 쓰는 트리거를 멈춤
//   내 외부 계정     다른 사람의 봇이 나를 알아보는 이름(ext_identities). 로그인·이메일로 이은 것과, 손으로 잇는 공급자의 [잇기]
// GitLab·Jira(PR 10): 내 연결에 주소·토큰 넣기 창·[토큰 바꾸기]·[끊기]·GitLab 계정 잇기(ServiceBotGitlab.jsx·ServiceBotJira.jsx).
// Google(PR 12): 이 Mac 의 Google 줄(키체인 토큰·테스트 모드·[다시 연결]·[끊기]·OAuth 클라이언트 [바꾸기]·처음 연결 마법사), 다른 Mac 의 Google 연결은 보기만(ServiceBotGoogle.jsx).
// 연결 만들기(OAuth·토큰 붙여 넣기)는 공급자 PR 이 이 자리에 단추를 더해요. GitHub(PR 9): 이 서버의 앱 줄·만들기 창, 내 연결의 설치·계정 잇기(ServiceBotGithub.jsx). 서버가 꽂은 공급자 목록(providers)으로 무엇을 쓸 수 있는지 보여요.

/** 설정 › 연결 자료(GET /api/svc-connect). 설정 왼쪽 메뉴의 배지(손볼 연결 수)도 여기서. enabled: features.svcBotConnectors */
export function useSvcConnect(enabled) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!enabled) return;
    try { setData(await window.room.api('GET', '/api/svc-connect')); setError(''); } catch (e) { setError(e?.message || '연결을 불러오지 못했어요.'); }
  }, [enabled]);
  useEffect(() => {
    void load();
    if (!enabled) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections' || msg?.type === 'svc.changed') void load(); });
  }, [enabled, load]);
  const needs = (data?.mine || []).concat(data?.serverConnections || []).filter((c) => ['relogin', 'admin', 'expiring'].includes(c.status)).length
    + (data?.admin && data?.server && !data.server.usable ? 1 : 0);
  return { data, error, load, needs };
}

function Chip({ status }) {
  const c = connStatusOf(status);
  return <span className={`svc-st ${c.tone}`}>{c.tone === 'ok' ? <Icon.Check size={11} /> : c.tone === 'bad' ? <Icon.Info size={11} /> : <Icon.Clock size={11} />}{c.label}</span>;
}

function ConnRow({ c, canDrop, onDrop }) {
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
        ? <><button type="button" className="btn sm text" onClick={() => setSure(false)}>그대로 두기</button><BusyButton className="btn sm danger" onClick={onDrop}>끊기</BusyButton></>
        : <button type="button" className="btn sm" onClick={() => setSure(true)} title="끊으면 이 연결을 쓰는 봇의 트리거가 멈춰요">끊기</button>)}
    </div>
  );
}

/** 공개 주소의 첫 마디(앱 이름 기본값 "ohabout · <서버 이름>") */
// 서버 이름: 주소의 첫 토막(www 는 건너뜀). https://www.ohabout.com → ohabout
const serverNameOf = (url) => { try { const parts = new URL(url).hostname.split('.'); return (parts[0] === 'www' && parts.length > 2 ? parts[1] : parts[0]) || ''; } catch { return ''; } };

export default function SettingsConnections({ conn, onToast }) {
  const { data, error, load } = conn;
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
  const own = (c) => (c.provider === 'gitlab' && !!gl.data) || (c.provider === 'jira' && !!jr.data) || (c.provider === 'slack' && !!sl.data) || (c.provider === 'google' && !!gg.st); // 공급자 자료를 받으면 공급자 줄이 따로 그려요
  if (!data) return <><h2>연결</h2>{error ? <p className="error-text" role="alert">{error}</p> : <p className="set-sub">불러오는 중</p>}</>;
  const srv = data.server || {};
  const providers = data.providers || [];
  const userProviders = providers.filter((p) => p.scope === 'user');
  const serverProviders = providers.filter((p) => p.scope === 'server');
  const manual = providers.filter((p) => p.identity === 'manual');
  const label0 = (id) => providers.find((p) => p.id === id)?.label || id;
  const drop = async (c, refresh = null) => {
    try { await window.room.api('DELETE', `/api/svc-connect/connections/${c.id}`); onToast(`${c.providerLabel} 연결을 끊었어요. 이 연결을 쓰던 트리거는 멈췄어요.`); await Promise.all([load(), refresh?.()]); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const check = async () => {
    try { await window.room.api('POST', '/api/svc-connect/server/check', {}); await load(); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const unlink = async (i) => {
    try { await window.room.api('DELETE', `/api/svc-connect/identities/${i.provider}/${encodeURIComponent(i.extId)}`); onToast('외부 계정을 끊었어요.'); await load(); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const link = async () => {
    try {
      await window.room.api('POST', '/api/svc-connect/identities', { provider: adding, extId: extId.trim(), label: label.trim() });
      setAdding(null); setExtId(''); setLabel('');
      onToast('외부 계정을 이었어요.');
      await load();
    } catch (e) { onToast(e.message, null, 'error'); }
  };
  const reach = srv.reachable === true && srv.https ? { tone: 'ok', text: '바깥에서 닿아요' }
    : srv.problem ? { tone: 'bad', text: srv.problem } : { tone: '', text: '아직 확인하지 않았어요' };
  return (
    <>
      <h2>연결</h2>
      <p className="set-sub">GitHub·GitLab·Jira·Slack·Google 같은 외부 서비스를 서비스 봇에 잇는 곳이에요.</p>

      <h3 className="conn-h">이 서버{data.admin && <span className="conn-admin"><Icon.Shield size={11} />관리자</span>}</h3>
      {data.admin && <p className="set-desc">관리자에게만 보여요. 다른 사람에게는 서버 공개 주소 줄만 읽기 전용으로 보여요.</p>}
      <div className="conn-card">
        <div className={`conn-row${reach.tone === 'bad' ? ' bad' : ''}`}>
          <span className="conn-icon gray" aria-hidden="true"><Icon.Link size={16} /></span>
          <div className="conn-text">
            <b>서버 공개 주소</b>
            <small><code>{srv.publicUrl || '(비어 있음)'}</code> · GitHub·Slack·GitLab·Jira가 이 주소로 보내요</small>
            {reach.tone === 'bad' && <small className="conn-bad">외부 연결(GitHub·Slack·GitLab·Jira)을 사용할 수 없어요. room.env 의 PUBLIC_URL 을 https 주소로 입력해 주세요.</small>}
          </div>
          <span className={`conn-reach ${reach.tone}`}>{reach.tone === 'ok' ? <Icon.Check size={13} /> : reach.tone === 'bad' ? <Icon.Info size={13} /> : null}{reach.text}</span>
          {data.admin && <BusyButton className="btn sm" onClick={check}>다시 확인</BusyButton>}
        </div>
        {data.admin && hasGithub && <GithubServerRow gh={gh} serverName={serverNameOf(srv.publicUrl)} usable={!!srv.usable} onToast={onToast}
          onDrop={() => { const c = (data.serverConnections || []).find((x) => x.provider === 'github'); return c ? drop(c).then(gh.load) : null; }} />}
        {data.admin && (data.serverConnections || []).filter((c) => !(hasGithub && c.provider === 'github')).map((c) => <ConnRow key={c.id} c={c} canDrop onDrop={() => drop(c)} />)}
        {data.admin && !hasGithub && !(data.serverConnections || []).length && (
          <div className="conn-row empty">
            <span className="conn-icon gray" aria-hidden="true"><Icon.Server size={16} /></span>
            <div className="conn-text"><b>서버 연결이 없어요</b><small>{serverProviders.length ? `이 서버에서 만들 수 있는 연결: ${serverProviders.map((p) => p.label).join(' · ')}` : '이 서버에 꽂힌 서버 단위 연결(GitHub 앱 등)이 아직 없어요.'}</small></div>
          </div>
        )}
      </div>

      <h3 className="conn-h">내 연결</h3>
      <p className="set-desc">한 번 이으면 다음 봇부터 다시 묻지 않고, 봇에서는 [켜기]만 해요. 끊으면 이 연결을 쓰는 봇의 트리거가 멈춰요.</p>
      <div className="conn-card">
        {(data.mine || []).filter((c) => !own(c)).map((c) => <ConnRow key={c.id} c={c} canDrop onDrop={() => drop(c)} />)}
        {hasGithub && <GithubMineRows gh={gh} onToast={onToast} />}
        {hasGitlab && <GitlabMineRows gl={gl} onToast={onToast} onDrop={(c) => drop(c, gl.load)} />}
        {hasJira && <JiraMineRows jr={jr} onToast={onToast} onDrop={(c) => drop(c, jr.load)} />}
        {hasSlack && <SlackMineRows sl={sl} onToast={onToast} onDrop={(c) => drop(c, sl.load)} />}
        {hasGoogle && <GoogleMineRows g={gg} onToast={onToast} />}
        {!(data.mine || []).length && !(hasGithub && gh.data?.app) && !(hasGitlab && gl.data) && !(hasJira && jr.data) && !(hasSlack && sl.data) && !(hasGoogle && gg.st) && (
          <div className="conn-row empty">
            <span className="conn-icon gray" aria-hidden="true"><Icon.Plug size={16} /></span>
            <div className="conn-text"><b>아직 이은 연결이 없어요</b><small>{userProviders.length ? `이 서버에서 이을 수 있는 연결: ${userProviders.map((p) => p.label).join(' · ')}` : '이 서버에서 사용할 수 있는 외부 연결이 아직 없어요. 관리자가 켜면 여기에서 이어요.'}</small></div>
          </div>
        )}
      </div>

      <h3 className="conn-h">내 외부 계정</h3>
      <p className="set-desc">다른 사람의 봇이 나를 알아보고, 내 봇이 내 행동을 거를 때 써요. Jira는 확인된 같은 이메일이면 저절로, Slack은 구성 토큰을 붙여 넣거나 봇 앱을 설치하거나 [Slack 계정 잇기]로 이어요.</p>
      <div className="conn-card conn-ids">
        {(data.identities || []).map((i) => {
          const G = Icon[providerIcon(i.provider)] || Icon.Plug;
          return (
            <span key={`${i.provider}:${i.extId}`} className="conn-id" title={`${label0(i.provider)} · ${i.how === 'oauth' ? '로그인으로 이음' : i.how === 'email' ? '같은 이메일로 이음' : '직접 이음'}`}>
              <G size={13} /><span>{i.label || i.extId}</span>
              <button type="button" className="icon-btn xs" aria-label={`${label0(i.provider)} 외부 계정 끊기`} onClick={() => unlink(i)}><Icon.Close size={11} /></button>
            </span>
          );
        })}
        {manual.filter((p) => !(data.identities || []).some((i) => i.provider === p.id)).map((p) => (
          <button key={p.id} type="button" className="conn-id dashed" onClick={() => setAdding(p.id)}><Icon.Plus size={12} />{p.label} 잇기</button>
        ))}
        {!(data.identities || []).length && !manual.length && <small className="set-desc">이은 외부 계정이 없어요. 공급자 로그인으로 이으면 여기에 보여요.</small>}
        {adding && (
          <div className="conn-add">
            <input className="input sm" placeholder={adding === 'jira' ? 'Jira 사이트/accountId (예: acme.atlassian.net/5b10a…)' : `${label0(adding)} 계정 번호`} value={extId} onChange={(e) => setExtId(e.target.value)} aria-label="외부 계정 번호" />
            <input className="input sm" placeholder="보일 이름(선택)" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="보일 이름" />
            <button type="button" className="btn sm text" onClick={() => setAdding(null)}>취소</button>
            <BusyButton className="btn sm primary" disabled={!extId.trim()} onClick={link}>잇기</BusyButton>
          </div>
        )}
      </div>
      <p className="conn-foot"><Icon.Lock size={12} />서버는 GitHub·Slack·GitLab·Jira 이벤트를 메모리에서 잠깐 보고 나만 볼 수 있게 보호해 둬요. 이메일·일정 내용은 서버를 지나지 않아요(Google 은 이 Mac 이 직접 확인해요).</p>
    </>
  );
}
