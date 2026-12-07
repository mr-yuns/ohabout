import React, { useEffect, useState } from 'react';
import { AutoTextarea, BusyButton, Confirm, Icon, LoadingText, Menu, MenuItem, Select, Toggle } from '../ui.jsx';
import { SvcGlyph, SvcRoomChip, useBusy } from './ServiceBotParts.jsx';
import { copyText } from '../lib/copy.js';
import { PRESET_LABEL, agoText, connBand, connSub, nextText, providerIcon, triggerTitle, whoLabel } from '../lib/serviceBots.js';
import { connStatusOf } from '../../core/serviceBotText.mjs';
import { GithubBotBody, GithubConnect, useGithubBot } from './ServiceBotGithub.jsx';
import { GitlabBotBody, GitlabConnect, gitlabSub, useGitlab, useProviderBot } from './ServiceBotGitlab.jsx';
import { JiraBotBody, JiraConnect, jiraSub, useJira } from './ServiceBotJira.jsx';
import { SlackBotBody, SlackConnect, slackSub, useSlack } from './ServiceBotSlack.jsx';
import { GoogleBotBody, GoogleConnect, googleSub, useGoogle } from './ServiceBotGoogle.jsx';
import { UpkeepCard } from './ServiceBotAuto.jsx';

// 봇 자세히의 연결 탭(서비스 봇 설계안 7.3.2, PR 8 틀)과 기억 탭(5절, 7.3, 기억 정리 기록은 PR 13).
// 연결 탭 = 카드 하나에 연결 하나: 아이콘 · 이름 · 상태 칩(연결됨·다시 로그인 필요·관리자 승인 대기·곧 끝남·꺼짐) · 요약 줄 · 부르는 법([복사]) · [관리 ▾].
//   늘 있는 카드: ohabout(채널·다이렉트 메시지에 두기·멘션) · 예약 · 웹훅(받기 주소·서명 비밀값·받은 호출)
//   외부 연결 카드: 서버에 꽂힌 공급자(GitHub·GitLab·Jira·Slack·Gmail·Google Calendar, 공급자 PR)를 이 봇에서 켠 것(GET /api/svc-bots/:id/connectors). 상태는 서버가 정해요.
//   Gmail·Calendar 는 기본 꺼짐이고 이 Mac 의 Google 로그인(키체인)으로 켜요(google 공급자 자체는 사람 단위 연결이라 카드가 없어요).
//   아직 켜지 않은 공급자는 아래 흐린 줄로("○○ 연결하기 →"): 내 연결이 있으면 바로 켜고, 없으면 설정 › 연결로 가요.

export function ConnCard({ icon, title, status = 'ok', sub, how, children, manage = null, band = null, faded = false }) {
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
      {how && <div className="svc-how"><span>부르는 법</span>{how}</div>}
      {band && <div className={`svc-conn-band ${band.tone || ''}`} role={band.tone === 'bad' ? 'alert' : undefined}>{band.tone === 'bad' ? <Icon.Info size={13} /> : <Icon.Clock size={13} />}<span>{band.text}</span>{band.action}</div>}
      {children}
    </div>
  );
}

function Copyable({ text, onToast, label = '복사했어요.' }) {
  return (
    <span className="svc-copy">
      <code>{text}</code>
      <button type="button" className="icon-btn sm" aria-label="복사" title="복사" onClick={() => copyText(text).then(() => onToast(label))}><Icon.Copy size={12} /></button>
    </span>
  );
}

const hookRejection = {
  signature: '서명을 확인하지 못했어요. 보내는 쪽의 서명 설정과 비밀값을 확인한 뒤 다시 보내 주세요.',
  too_large: '본문 크기를 1MB 이하로 줄인 뒤 다시 보내 주세요.',
  rate: '요청이 많아요. 잠시 뒤 다시 보내 주세요.',
};

/** 웹훅 받기 주소 하나: 주소 복사·비밀값 바꾸기·지우기 + 받은 호출(감사 기록 hook_call·hook_reject, 최근 50) */
function HookRow({ bot, t, calls, svc, onToast, onTab }) {
  const [secret, setSecret] = useState('');
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, run] = useBusy();
  const rotate = () => run('rotate', async () => {
    try { const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers/${t.id}/rotate`, {}); setSecret(r.hook.secret); onToast('비밀값을 새로 만들었어요. 보내는 쪽도 바꿔 주세요.'); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const drop = () => run('drop', async () => {
    try { await window.room.api('DELETE', `/api/svc-bots/${bot.id}/triggers/${t.id}`); await svc.loadBot(bot.id); onToast('받기 주소를 지웠어요.'); } catch (e) { onToast(e.message, null, 'error'); } finally { setDeleting(false); }
  });
  const mine = calls.filter((c) => String(c.extId) === String(t.id));
  return (
    <div className="svc-hook">
      <div className="svc-hook-h">
        <Icon.Hook size={13} />
        <b>{PRESET_LABEL[t.hook?.preset] || '범용'}{t.action === 'raw' ? ' · 그대로 올리기' : ''}</b>
        <span className="svc-mut">{t.hook?.lastAt ? `마지막 호출 ${agoText(t.hook.lastAt)}` : '아직 받은 호출이 없어요'}</span>
        <span className="grow" />
        <button type="button" className="btn sm" onClick={() => copyText(t.hook?.url || '').then(() => onToast('주소를 복사했어요. 비밀번호처럼 다뤄 주세요.'))}><Icon.Copy size={12} />주소 복사</button>
        <button type="button" className="btn sm" disabled={!!busy} onClick={rotate}>비밀값 바꾸기</button>
        <button type="button" className="btn sm danger-text" disabled={!!busy} onClick={() => setDeleting(true)}>지우기</button>
      </div>
      {deleting && <Confirm title="웹훅을 지울까요? 보내는 쪽 설정도 바꿔야 해요." danger confirmLabel="지우기" onConfirm={drop} onClose={() => setDeleting(false)} />}
      {secret && <div className="svc-hook-once"><div><span>새 비밀값</span><code>{secret}</code><button type="button" className="btn sm" onClick={() => copyText(secret).then(() => onToast('비밀값을 복사했어요.'))}><Icon.Copy size={12} />복사</button></div><small><Icon.Lock size={11} />지금 한 번만 보여요.{t.hook?.preset === 'generic' && ' X-Ohabout-Timestamp에 현재 유닉스 초를 넣고, 시각과 본문을 점(.)으로 이은 값의 HMAC-SHA256을 X-Ohabout-Signature에 sha256=서명값 형식으로 보내 주세요.'}</small></div>}
      <button type="button" className="link-btn svc-hook-more" onClick={() => setOpen(!open)}>받은 호출 {mine.length}건 {open ? '접기' : '보기'}</button>
      {open && (
        <div className="svc-calls">
          {!mine.length && <small className="svc-mut">받은 호출이 없어요.</small>}
          {mine.map((c) => {
            const [code, ...rest] = String(c.detail || '').split(':');
            const ok = code === '202' && !['event', 'project', 'branch', 'nothing_to_post', 'paused'].includes(rest[0]);
            return (
              <div key={c.id} className="svc-call">
                <span>{agoText(c.at)}</span>
                <span className={`svc-code${c.action === 'hook_reject' ? ' bad' : ok ? ' ok' : ''}`}>{c.action === 'hook_reject' ? '거절' : ok ? '받음' : '거름'}</span>
                {c.action === 'hook_reject' ? <span>{hookRejection[code] || code}</span> : <code>{rest.join(':') || code}</code>}
              </div>
            );
          })}
          <button type="button" className="link-btn" onClick={() => onTab('triggers', { trigger: t.id })}>트리거 탭에서 수정 <Icon.Right size={11} /></button>
        </div>
      )}
    </div>
  );
}

/** GitHub 카드 요약 줄(목업 07): "ohabout-acme 앱 · 저장소 2 · 내 계정 @kim" */
const githubSub = (k, d) => [k.connection?.extAccount ? `${k.connection.extAccount} 앱` : '', `저장소 ${(k.scopes || []).length}`, d?.account ? `내 계정 ${d.account}` : ''].filter(Boolean).join(' · ');

/** 이 봇에서 켠 외부 연결 하나(공급자 카드) */
export function ProviderCard({ bot, k, onToast, onReload, onOpenSettings, gh = null, glBot = null, jrBot = null, slBot = null, gg = null }) {
  const [menu, setMenu] = useState(null);
  const [busy, run] = useBusy();
  const G = Icon[providerIcon(k.provider)] || Icon.Plug;
  // Slack 은 카드 안(SlackBotBody)이 설치·관리자 승인·토큰 취소 띠를 따로 그려요(설치 전도 '끊김'으로 보이지 않게)
  // Gmail·Calendar 도 카드 안(GoogleBotBody)이 다시 로그인·테스트 모드 띠를 그려요
  const band = (k.provider === 'slack' && slBot) || (['gmail', 'calendar'].includes(k.provider) && gg) ? (k.status === 'off' ? connBand(k) : null) : connBand(k);
  const toggle = (state) => run('state', async () => {
    try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${k.provider}`, { state }); await onReload(); onToast(state === 'on' ? `${k.providerLabel} 연결을 켰어요.` : `${k.providerLabel} 연결을 껐어요. 이 연결을 쓰는 트리거가 멈춰요.`); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const drop = () => run('drop', async () => {
    try { await window.room.api('DELETE', `/api/svc-bots/${bot.id}/connectors/${k.provider}`); await onReload(); onToast(`이 봇에서 ${k.providerLabel} 연결을 뺐어요.`); } catch (e) { onToast(e.message, null, 'error'); }
  });
  // Gmail·Calendar 는 부를 수 없어 복사할 부르는 말이 없어요(서버 how 는 설명 글)
  const how = ['gmail', 'calendar'].includes(k.provider) ? <span className="svc-mut">{(k.how || []).join(' · ')}</span>
    : (k.how || []).length
    ? <>{k.how.map((h, i) => <React.Fragment key={h}>{i > 0 && <span className="svc-mut">또는</span>}<Copyable text={h} onToast={onToast} /></React.Fragment>)}</>
    : <span className="svc-mut">부를 수 없어요 · 이벤트에 깨어나요</span>;
  const action = k.status === 'relogin' ? <button type="button" className="btn sm" onClick={onOpenSettings}>설정 › 연결 열기</button>
    : k.status === 'off' ? <button type="button" className="btn sm" disabled={!!busy} onClick={() => toggle('on')}>켜기</button>
      : k.status === 'expiring' && ['gitlab', 'jira'].includes(k.provider) ? <button type="button" className="btn sm" onClick={onOpenSettings}>토큰 바꾸기</button> : null;
  return (
    <ConnCard icon={<G size={17} />} title={k.providerLabel} status={k.status} sub={k.provider === 'github' ? githubSub(k, gh?.data) : k.provider === 'gitlab' && glBot ? gitlabSub(k, glBot.data) : k.provider === 'jira' && jrBot ? jiraSub(k, jrBot.data) : k.provider === 'slack' && slBot ? slackSub(k, slBot.data) : ['gmail', 'calendar'].includes(k.provider) ? googleSub(k, gg) : connSub(k)} how={how} band={band ? { ...band, action } : null}
      manage={(
        <>
          <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>관리<Icon.Down size={12} /></button>
          {menu && (
            <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={220} label={`${k.providerLabel} 관리`}>
              {k.state === 'on'
                ? <MenuItem icon={<Icon.Pause size={14} />} onClick={() => { setMenu(null); toggle('off'); }}>이 봇에서 끄기</MenuItem>
                : <MenuItem icon={<Icon.Play size={14} />} onClick={() => { setMenu(null); toggle('on'); }}>이 봇에서 켜기</MenuItem>}
              <MenuItem icon={<Icon.Gear size={14} />} onClick={() => { setMenu(null); onOpenSettings(); }}>설정 › 연결에서 보기</MenuItem>
              <MenuItem icon={<Icon.Trash size={14} />} danger onClick={() => { setMenu(null); drop(); }}>이 봇에서 빼기</MenuItem>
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
    try { await window.room.api('PUT', `/api/rooms/${Number(pick)}/svc-bots/mine`, { botId: bot.id }); setPick(''); await svc.reloadBot(bot.id); onToast(`${roomTitle(Number(pick))}에 두었어요.`); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const unplace = (roomId) => run(`un:${roomId}`, async () => {
    try { await window.room.api('DELETE', `/api/rooms/${roomId}/svc-bots/${bot.id}`); await svc.reloadBot(bot.id); onToast(`${roomTitle(roomId)}에서 뺐어요.`); } catch (e) { onToast(e.message, null, 'error'); } finally { setRemovingRoom(null); }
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
    try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${p.id}`, { connectionId: conn.id }); await ext.load(); onToast(`${p.label} 연결을 이 봇에서 켰어요.`); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const mentionOn = !mention || mention.state === 'on'; // 멘션 트리거가 없으면 서버는 기본으로 받아요(봇이 켜져 있으면)
  const rest = ext.providers.filter((p) => p.id !== 'google' && !ext.connectors.some((k) => k.provider === p.id)); // google 은 사람 단위 연결(봇에서는 Gmail·Calendar 를 켜요)
  const count = 1 + (schedules.length ? 1 : 0) + (hooks.length ? 1 : 0) + ext.connectors.length;
  const schedOn = schedules.filter((t) => t.state === 'on');
  const next = schedOn.map((t) => t.nextAt).filter(Boolean).sort()[0];
  return (
    <div className="svc-scroll">
      <div className="svc-conn-top">
        <span className="svc-mut">연결 {count}개 · 끊으면 그 연결을 쓰는 트리거가 함께 멈춰요</span>
        <span className="grow" />
        <button type="button" className="link-btn" onClick={onOpenSettings}>설정 › 연결 열기</button>
        <button type="button" className="btn sm primary" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.Plus size={13} />연결 더하기</button>
        {menu && (
          <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={240} label="연결 더하기">
            {rest.map((p) => { const G = Icon[providerIcon(p.id)] || Icon.Plug; return <MenuItem key={p.id} icon={<G size={14} />} onClick={() => { setMenu(null); enable(p); }}>{p.label} 연결하기</MenuItem>; })}
            <MenuItem icon={<Icon.Hook size={14} />} onClick={() => { setMenu(null); onTab('triggers', { draft: { type: 'webhook', preset: 'generic', action: 'ai', room: null, instructions: '' } }); }}>웹훅 받기 주소 만들기</MenuItem>
            <MenuItem icon={<Icon.Clock size={14} />} onClick={() => { setMenu(null); onTab('triggers', { draft: { type: 'schedule', action: 'ai', room: null, instructions: '' } }); }}>예약 만들기</MenuItem>
            <MenuItem icon={<Icon.Chat size={14} />} onClick={() => { setMenu(null); onTab('chat'); }}>대화로 물어보기</MenuItem>
          </Menu>
        )}
      </div>
      <ConnCard icon={<SvcGlyph size={17} />} title="ohabout 채널·다이렉트 메시지" status={mentionOn || places.length ? 'ok' : 'off'} sub={`둔 곳 ${places.length} · 누가 부를 수 있나: ${whoLabel(bot.whoCanAsk)}`}
        how={mentionOn ? <Copyable text={`@${bot.name} 할 말`} onToast={onToast} /> : <span className="svc-mut">멘션으로 부르기를 꺼 두었어요</span>}
        manage={(
          <>
            <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={!!ohMenu} onClick={(e) => setOhMenu(ohMenu ? null : e.currentTarget)}>관리<Icon.Down size={12} /></button>
            {ohMenu && (
              <Menu anchor={ohMenu} align="right" onClose={() => setOhMenu(null)} width={220} label="ohabout 채널·다이렉트 메시지 관리">
                <MenuItem icon={mentionOn ? <Icon.Pause size={14} /> : <Icon.Play size={14} />} disabled={!!busy} onClick={() => { setOhMenu(null); setMention(!mentionOn); }}>{mentionOn ? '멘션으로 부르기 끄기' : '멘션으로 부르기 켜기'}</MenuItem>
                <MenuItem icon={<Icon.Gear size={14} />} onClick={() => { setOhMenu(null); onTab('settings'); }}>봇 설정 열기</MenuItem>
              </Menu>
            )}
          </>
        )}>
        <div className="svc-conn-list">
          {places.map((p) => (
            <div key={p.roomId} className="svc-conn-row">
              <SvcRoomChip id={p.roomId} title={roomTitle(p.roomId)} />
              <span className="svc-mut">{agoText(p.placedAt)} 둠</span>
              <span className="grow" />
              <button type="button" className="btn sm text" disabled={!!busy} onClick={() => setRemovingRoom(p.roomId)}>빼기</button>
            </div>
          ))}
          {removingRoom !== null && <Confirm title={`‘${roomTitle(removingRoom)}’에서 서비스 봇을 뺄까요?`} confirmLabel="빼기" onConfirm={() => unplace(removingRoom)} onClose={() => setRemovingRoom(null)} />}
          <div className="svc-conn-row">
            <Select size="sm" value={pick} onChange={setPick} placeholder="둘 채널·다이렉트 메시지" aria-label="둘 곳" scratch
              options={placeable.map((r) => ({ value: String(r.id), label: r.title || '(이름 없음)', group: r.dm ? '다이렉트 메시지' : '채널' }))} />
            <button type="button" className="btn sm" disabled={!pick || !!busy} onClick={place}><Icon.Plus size={12} />채널에 두기</button>
            <small className="svc-mut">채널·다이렉트 메시지마다 내 서비스 봇은 하나까지예요. 이미 있으면 바꿔요.</small>
            <span className="grow" />
            <label className="svc-inline"><span>멘션으로 부르기</span><Toggle checked={mentionOn} label="멘션으로 부르기" disabled={!!busy} onChange={setMention} /></label>
          </div>
        </div>
      </ConnCard>
      {ext.connectors.map((k) => <ProviderCard key={k.provider} bot={bot} k={k} onToast={onToast} onReload={ext.load} onOpenSettings={onOpenSettings} gh={k.provider === 'github' ? gh : null} glBot={k.provider === 'gitlab' ? glBot : null} jrBot={k.provider === 'jira' ? jrBot : null} slBot={k.provider === 'slack' ? slBot : null} gg={['gmail', 'calendar'].includes(k.provider) ? gg : null} />)}
      {flow === 'github' && !ext.connectors.some((k) => k.provider === 'github') && (
        <ConnCard icon={<Icon.Branch size={17} />} title="GitHub 연결" status="off" sub={gh.data?.app ? `${gh.data.app.slug} 앱 · 이 서버의 GitHub 앱` : '이 서버의 GitHub 앱'}
          manage={<button type="button" className="btn sm text" onClick={() => setFlow(null)}>닫기</button>}>
          <GithubConnect bot={bot} gh={gh} onToast={onToast} onDone={async () => { setFlow(null); await ext.load(); }} />
        </ConnCard>
      )}
      {flow === 'gitlab' && !ext.connectors.some((k) => k.provider === 'gitlab') && (
        <ConnCard icon={<Icon.Branch size={17} />} title="GitLab 연결" status="off" sub={(gl.data?.connections || []).length ? `내 GitLab 연결 ${gl.data.connections.map((c) => c.host).join(', ')}` : '내 GitLab 연결이 아직 없어요'}
          manage={<button type="button" className="btn sm text" onClick={() => setFlow(null)}>닫기</button>}>
          <GitlabConnect bot={bot} gl={gl} onToast={onToast} onDone={async () => { setFlow(null); await ext.load(); await glBot.load(); }} />
        </ConnCard>
      )}
      {flow === 'jira' && !ext.connectors.some((k) => k.provider === 'jira') && (
        <ConnCard icon={<Icon.Ticket size={17} />} title="Jira 연결" status="off" sub={(jr.data?.connections || []).length ? `내 Jira 사이트 ${jr.data.connections.map((c) => c.host).join(', ')}` : '내 Jira 연결이 아직 없어요'}
          manage={<button type="button" className="btn sm text" onClick={() => setFlow(null)}>닫기</button>}>
          <JiraConnect bot={bot} jr={jr} onToast={onToast} onDone={async () => { setFlow(null); await ext.load(); await jrBot.load(); }} />
        </ConnCard>
      )}
      {flow === 'slack' && !ext.connectors.some((k) => k.provider === 'slack') && (
        <ConnCard icon={<Icon.Hash size={17} />} title="Slack 연결" status="off" sub={(sl.data?.connections || []).length ? `내 Slack 워크스페이스 ${sl.data.connections.map((c) => c.teamName).join(', ')}` : '내 Slack 워크스페이스 연결이 아직 없어요'}
          manage={<button type="button" className="btn sm text" onClick={() => setFlow(null)}>닫기</button>}>
          <SlackConnect bot={bot} sl={sl} slBot={slBot} onToast={onToast} onDone={async () => { setFlow(null); await ext.load(); await slBot.load(); }} />
        </ConnCard>
      )}
      {['gmail', 'calendar'].includes(flow) && !ext.connectors.some((k) => k.provider === flow) && (
        <ConnCard icon={flow === 'gmail' ? <Icon.Mail size={17} /> : <Icon.Calendar size={17} />} title={flow === 'gmail' ? 'Gmail 연결' : 'Google Calendar 연결'} status="off"
          sub={gg.st?.connected ? `${gg.st.email} · 이 Mac에만${gg.st.testing ? ' · 테스트 모드(7일)' : ''}` : '이 Mac 의 Google 로그인이 아직 없어요'}
          manage={<button type="button" className="btn sm text" onClick={() => setFlow(null)}>닫기</button>}>
          <GoogleConnect bot={bot} provider={flow} g={gg} onToast={onToast} onDone={async () => { setFlow(null); await ext.load(); }} />
        </ConnCard>
      )}
      <ConnCard icon={<Icon.Clock size={17} />} title="예약" status={schedOn.length ? 'ok' : 'off'}
        sub={schedules.length ? `예약 ${schedules.length}개${next ? ` · 다음 ${nextText(next)}` : ''}` : '예약이 없어요'} how={<span className="svc-mut">부를 수 없어요 · 정한 시각에 깨어나요</span>}>
        <div className="svc-conn-list">
          {schedules.map((t) => (
            <div key={t.id} className="svc-conn-row">
              <Icon.Clock size={13} />
              <span>{triggerTitle(t, bot.name)}</span>
              <span className="svc-mut">{t.state === 'on' ? (t.nextAt ? `다음 ${nextText(t.nextAt)}` : '') : '멈춤'}</span>
              <span className="grow" />
              <button type="button" className="btn sm text" onClick={() => onTab('triggers', { trigger: t.id })}>트리거 탭에서 수정</button>
            </div>
          ))}
          {!schedules.length && <button type="button" className="btn sm" onClick={() => onTab('triggers', { draft: { type: 'schedule', action: 'ai', room: null, instructions: '' } })}><Icon.Plus size={12} />예약 만들기</button>}
        </div>
      </ConnCard>
      <ConnCard icon={<Icon.Hook size={17} />} title="웹훅" status={hooks.length ? 'ok' : 'off'}
        sub={hooks.length ? `받기 주소 ${hooks.length}개` : '받기 주소가 없어요'} how={<span>아무 도구에서 주소로 POST(서명 필요)</span>}>
        <div className="svc-conn-list">
          {hooks.map((t) => <HookRow key={t.id} bot={bot} t={t} calls={audit} svc={svc} onToast={onToast} onTab={onTab} />)}
          {!hooks.length && <button type="button" className="btn sm" onClick={() => onTab('triggers', { draft: { type: 'webhook', preset: 'generic', action: 'ai', room: null, instructions: '' } })}><Icon.Plus size={12} />받기 주소 만들기</button>}
        </div>
      </ConnCard>
      {ext.on && ext.loaded && (
        <div className="svc-conn-more">
          {rest.filter((p) => p.id !== flow).map((p) => {
            const G = Icon[providerIcon(p.id)] || Icon.Plug;
            const mine = ext.mine.some((c) => c.provider === p.id && ['ok', 'expiring'].includes(c.status)); // 켤 수 있는 내 연결(관리자 승인 대기·다시 로그인 필요는 설정 › 연결에서 먼저)
            return (
              <button key={p.id} type="button" className="svc-conn-ghost" disabled={!!busy} onClick={() => enable(p)}>
                <G size={15} /><span>{p.label} 연결하기</span><small>{p.id === 'github' ? (gh.data?.app ? '앱 설치 → 저장소 선택' : '이 서버에 GitHub 앱이 없어요') : p.id === 'gitlab' ? ((gl.data?.connections || []).length ? '프로젝트 선택 → 서버가 웹훅을 만들어요' : '토큰으로 잇기 → 프로젝트 선택') : p.id === 'jira' ? ((jr.data?.connections || []).length ? '프로젝트 선택 → 웹훅' : '토큰으로 잇기 → 프로젝트 선택') : p.id === 'slack' ? ((sl.data?.connections || []).length ? '봇 앱 만들기 → Slack에서 설치' : '구성 토큰 붙여 넣기 → 봇 앱 만들기') : ['gmail', 'calendar'].includes(p.id) ? (gg.st?.connected ? `${gg.st.email} · 이 봇에서 켜요` : '내 Google Cloud 앱으로 이 Mac에서 로그인') : mine ? '내 연결을 이 봇에서 켜요' : '설정 › 연결에서 먼저 이어요'}</small><Icon.Right size={13} />
              </button>
            );
          })}
          {!ext.providers.length && <p className="svc-mut svc-conn-empty"><Icon.Plug size={14} />이 서버에서 사용할 수 있는 외부 연결(GitHub·GitLab·Jira·Slack·Google)이 아직 없어요. 관리자가 연결을 켜면 여기에서 봇마다 켤 수 있어요.</p>}
        </div>
      )}
    </div>
  );
}

// ---------- 기억 탭

function FileCard({ title, sub, text, editing, draft, setDraft, onEdit, onSave, onCancel, actions = null, band = null, busy }) {
  return (
    <div className="svc-file">
      <div className="svc-file-h">
        <Icon.Doc size={16} />
        <div><b>{title}</b><small>{sub}</small></div>
        <span className="grow" />
        {actions}
        {!editing && <button type="button" className="btn sm" onClick={onEdit}><Icon.Edit size={12} />수정</button>}
      </div>
      {band}
      {editing
        ? (
          <div className="svc-file-edit">
            <AutoTextarea className="svc-file-input" min={120} max={520} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={`${title} 수정`} />
            <div className="svc-file-f"><button type="button" className="btn sm text" onClick={onCancel}>취소</button><button type="button" className="btn sm primary" disabled={!!busy} onClick={onSave}>저장</button></div>
          </div>
        )
        : <pre className="svc-file-body">{text || '(비어 있어요)'}</pre>}
    </div>
  );
}

export function ServiceBotMemory({ bot, svc, onToast, now }) {
  const [files, setFiles] = useState(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, run] = useBusy();
  const load = () => window.room.svcBotFiles(bot.id).then(setFiles, (e) => setError(e.message));
  useEffect(() => { void load(); }, [bot.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const prepare = () => act('prep', () => window.room.svcBotPrepare(bot.id));
  const revert = () => act('revert', () => window.room.svcBotRevertMemory(bot.id), '이전 판으로 되돌렸어요.');
  const memoryOk = () => act('ok', () => window.room.svcBotMemoryOk(bot.id));
  const act = (key, fn, done) => run(key, async () => {
    try { await fn(); await load(); setEdit(''); void svc?.reloadBot(bot.id); if (done) onToast(done); } catch (e) { onToast(e.message, null, 'error'); }
  });
  if (bot.thisMac === false) {
    return <div className="svc-scroll"><div className="svc-note"><Icon.Info size={14} /><span>봇 폴더(SOUL.md·MEMORY.md)는 실행 Mac에만 있어요. 실행 Mac에서 열어 주세요. 이 Mac에서 실행하게 바꾸면 기억은 새로 시작해요.</span></div></div>;
  }
  if (error) return <div className="svc-scroll"><p role="alert" className="hint warn">{error}</p></div>;
  if (!files) return <div className="svc-loading" role="status"><LoadingText /></div>;
  if (!files.exists) {
    return (
      <div className="svc-scroll">
        <div className="svc-note"><Icon.Info size={14} /><span>아직 봇 폴더가 없어요. 첫 실행 때 만들어지고, 지금 만들어 목적을 먼저 적을 수도 있어요.</span>
          <BusyButton className="btn sm" busy={busy === 'prep'} busyText="만드는 중" disabled={!!busy} onClick={prepare}>봇 폴더 만들기</BusyButton></div>
      </div>
    );
  }
  const open = (which, text) => { setEdit(which); setDraft(text); };
  return (
    <div className="svc-scroll">
      <FileCard title="SOUL.md" sub="목적 · 말투 · 하지 말 것 · 나만 고칠 수 있어요" text={files.soul} editing={edit === 'soul'} draft={draft} setDraft={setDraft} busy={busy}
        onEdit={() => open('soul', files.soul)} onCancel={() => setEdit('')} onSave={() => act('soul', () => window.room.svcBotWriteSoul(bot.id, draft), 'SOUL.md 를 고쳤어요.')} />
      <FileCard title="MEMORY.md" sub="봇이 실행 끝에 고쳐요 · 이전 판 하나를 보관해요 · 이 Mac에만 있어요" text={files.memory} editing={edit === 'memory'} draft={draft} setDraft={setDraft} busy={busy}
        onEdit={() => open('memory', files.memory)} onCancel={() => setEdit('')} onSave={() => act('memory', () => window.room.svcBotWriteMemory(bot.id, draft), '기억을 고쳤어요.')}
        actions={files.canRevert && <BusyButton className="btn sm" busy={busy === 'revert'} busyText="되돌리는 중" disabled={!!busy} onClick={revert}><Icon.Undo size={12} />되돌리기</BusyButton>}
        band={files.memoryReview && (
          <div className="svc-band warn">
            <Icon.Shield size={14} /><span>다른 사람·웹훅이 부른 실행 뒤에 기억이 바뀌었어요. 남의 글에서 온 내용이 없는지 확인해 주세요.</span>
            <span className="grow" />
            {files.canRevert && <BusyButton className="btn sm" busy={busy === 'revert'} busyText="되돌리는 중" disabled={!!busy} onClick={revert}>되돌리기</BusyButton>}
            <BusyButton className="btn sm primary" busy={busy === 'ok'} busyText="확인하는 중" disabled={!!busy} onClick={memoryOk}>괜찮아요</BusyButton>
          </div>
        )} />
      <UpkeepCard bot={bot} svc={svc} onToast={onToast} onReload={load} now={now} />
    </div>
  );
}
