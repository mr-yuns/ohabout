// 작업 공간을 처음 열 때(DM-225): 칸 가운데 빈 화면 하나에 설명 → 에이전트 이름 → [작업 공간 열기]가 처음부터 보여요.
//   연결한 것이 없으면 이 Mac 에서 찾은 것을 그 자리에서 연결하고(설정에 다녀오지 않음) 바로 여는 모습으로 이어요.
//   하나면 골라 둔 채, 여럿이면 최근에 연 것을 골라 두고 이름을 누르면 바꿔요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BusyButton, Icon, LoadingText, Menu, MenuItem, RetryButton } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { agentIconOf, chatAgents } from '../lib/agentCatalog.js';
import AgentIcon from './AgentIcon.jsx';
import { WorkspaceOpenBar } from './WorkspaceParts.jsx';
import { canContinueAgentTask } from '../../electron/agentPlatforms.mjs';

const RECENT = 'ohabout.workspace.platform'; // 이 Mac 에서 마지막으로 작업 공간을 연 에이전트
const recent = () => { try { return localStorage.getItem(RECENT) || ''; } catch { return ''; } };
const remember = (id) => { try { localStorage.setItem(RECENT, id); } catch { /* 기억하지 못해도 여는 데는 문제없음 */ } };
const FOUND_MAX = 3;

/** 이 Mac 에서 찾은 대화용 에이전트(checkAi 모양 → 줄). login: 연결하기 전에 로그인부터 해야 함 */
export const foundAgents = (check) => chatAgents().filter((a) => check?.[a.id]?.available || check?.[a.id]?.connected)
  .map((a) => ({ ...a, login: ['needed', 'unknown'].includes(check[a.id].login) }));

/** 처음부터 골라 둘 에이전트: 누른 것 → 지금 이 채널이 쓰는 것 → 최근에 연 것 → 첫 번째 */
export function entryChoice({ platforms = [], picked = '', current = '', recent: last = '' }) {
  const byId = (id) => platforms.find((p) => p.id === id);
  return byId(picked) || byId(current) || byId(last) || platforms[0] || null;
}

function Shell({ title, text, children }) {
  return <div className="empty ws-entry"><span className="empty-icon"><Icon.Sparkle size={32} /></span><h2>{title}</h2>{text && <p>{text}</p>}{children}</div>;
}

/** 연결한 에이전트가 없을 때: 이 Mac 에서 찾은 것 최대 셋 + [모두 보기 ›] */
function ConnectHere({ onConnected, onSettings }) {
  const { t } = useT();
  const [found, setFound] = useState(null); // null 찾는 중, 'failed' 확인하지 못함(없는 것과 달라요)
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState({ id: '', text: '' });
  const alive = useRef(true);
  const run = useRef(0);
  const want = useRef(''); // [로그인]을 누른 에이전트: 로그인하고 돌아오면 이어서 연결해요
  const asked = useRef(new Set()); // [로그인]을 한 번 누른 에이전트
  const missing = useRef(false); // 하나도 찾지 못함
  // login: 방금 [로그인]을 누른 에이전트. 로그인을 확인하려고 세션을 여는 것은 그 에이전트뿐이라, 저절로 찾는 동안 로그인 창이 뜨지 않아요
  const find = useCallback(async (login = '') => {
    const n = ++run.current;
    let next;
    try { next = foundAgents(await window.room.detectLocalAgents({ login })); } catch { next = 'failed'; }
    if (!alive.current || n !== run.current) return null;
    missing.current = !Array.isArray(next) || !next.length;
    setFound((cur) => (next === 'failed' && Array.isArray(cur) && cur.length ? cur : next)); // 다시 찾다 실패하면 보이던 목록은 그대로 둬요
    return Array.isArray(next) ? next : null;
  }, []);
  const back = useRef(null); // 창으로 돌아왔을 때 할 일(지금 화면의 것)
  useEffect(() => {
    alive.current = true;
    find();
    const onFocus = () => back.current?.();
    window.addEventListener('focus', onFocus);
    return () => { alive.current = false; window.removeEventListener('focus', onFocus); };
  }, [find]);
  const connect = async (a) => {
    setBusy(a.id);
    setNote({ id: '', text: '' });
    try {
      want.current = '';
      // 아까 눌러 터미널에서 로그인을 마쳤으면 또 로그인하지 않고 바로 연결해요
      const ready = !a.login || (asked.current.has(a.id) && (await find())?.some((x) => x.id === a.id && !x.login));
      if (!ready) { asked.current.add(a.id); await window.room.aiLogin(a.id); want.current = a.id; return; }
      const { connected } = await window.room.connectLocalAgents(a.id);
      if (connected.length) await onConnected?.();
      else if (alive.current) setNote({ id: a.id, text: t('workspace.entry.noLogin', { label: a.label }) });
    } catch (e) { if (alive.current) setNote({ id: a.id, text: e?.message || t('onboarding.agents.connectFailed') }); }
    finally { if (alive.current) setBusy(''); }
  };
  // 돌아왔을 때 다시 보는 것은 둘뿐: [로그인]을 누른 뒤 한 번, 하나도 찾지 못했을 때(설치하고 돌아옴). 목록이 보이면 다시 찾지 않아요
  back.current = async () => {
    const login = want.current;
    want.current = '';
    if (!login && !missing.current) return;
    const done = (await find(login))?.find((a) => a.id === login && !a.login);
    if (done) await connect(done);
  };
  const list = Array.isArray(found) ? found : [];
  const lead = found === 'failed' ? 'workspace.entry.checkFailed' : found && !list.length ? 'workspace.entry.notFound' : 'workspace.entry.connectFirst';
  return (
    <Shell title={t('workspace.entry.title')} text={t(lead)}>
      {found === null && <div className="ws-entry-find" role="status"><LoadingText /></div>}
      {list.length > 0 && (
        <ul className="ws-entry-list">
          {list.slice(0, FOUND_MAX).map((a) => (
            <li key={a.id}>
              <AgentIcon icon={a.icon} label={a.label} size={18} />
              <span className="grow"><b>{a.label}</b>{note.id === a.id && <small role="alert">{note.text}</small>}</span>
              <BusyButton className="btn sm" busy={busy === a.id} disabled={!!busy && busy !== a.id} aria-label={`${a.label} ${t(a.login ? 'onboarding.agents.login' : 'onboarding.agents.connect')}`} onClick={() => connect(a)}>{t(a.login ? 'onboarding.agents.login' : 'onboarding.agents.connect')}</BusyButton>
            </li>
          ))}
        </ul>
      )}
      {found !== null && !list.length && <RetryButton onClick={() => find()}>{t(found === 'failed' ? 'common.retry' : 'onboarding.agents.recheck')}</RetryButton>}
      <button type="button" className="btn sm text ws-entry-all" onClick={onSettings}>{t('workspace.entry.seeAll')}<Icon.Chevron size={12} /></button>
    </Shell>
  );
}

/** current: 이 채널이 이미 정해 둔 에이전트(봇·기본 플랫폼). 없으면 '' */
export default function WorkspaceEntryPlatform({ ws, roomId, current = '', onSettings, onChooseSession, onRefresh, ...openProps }) {
  const { t } = useT();
  const [picked, setPicked] = useState('');
  const [menu, setMenu] = useState(null);
  const platforms = (ws.platforms || []).filter((p) => p.connected && p.available && p.ok);
  if (!platforms.length && !current) return <ConnectHere onConnected={onRefresh} onSettings={onSettings} />;
  const selected = entryChoice({ platforms, picked, current, recent: recent() }) || (ws.platforms || []).find((p) => p.id === current);
  const id = selected?.id || current;
  const name = selected?.name || current;
  const face = <><AgentIcon icon={agentIconOf(id)} label={name} size={16} /><span>{name}</span></>;
  const pickLabel = t('workspace.collaboration.choosePlatform');
  return (
    <Shell title={t('workspace.entry.title')}>
      {platforms.length > 1
        ? <button type="button" className="ws-entry-who pick" aria-haspopup="menu" aria-expanded={!!menu} aria-label={`${pickLabel}: ${name}`} title={pickLabel} onClick={(e) => setMenu(e.currentTarget)}>{face}<Icon.Down size={14} /></button>
        : <span className="ws-entry-who">{face}</span>}
      {menu && (
        <Menu anchor={menu} width={220} label={pickLabel} focusChecked onClose={() => setMenu(null)}>
          {platforms.map((p) => <MenuItem key={p.id} icon={<AgentIcon icon={agentIconOf(p.id)} label={p.name} size={16} />} checked={p.id === id} onClick={() => { setMenu(null); setPicked(p.id); }}>{p.name}</MenuItem>)}
        </Menu>
      )}
      <WorkspaceOpenBar ws={ws} roomId={roomId} {...openProps} openingPlatform={selected && id !== current ? id : undefined}
        onOpened={() => { remember(id); return onRefresh?.(); }}
        onChooseSession={onChooseSession && canContinueAgentTask(id) ? () => onChooseSession(id) : undefined} />
    </Shell>
  );
}
