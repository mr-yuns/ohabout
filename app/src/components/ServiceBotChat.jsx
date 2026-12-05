import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, BusyButton, Icon, Select } from '../ui.jsx';
import { Markdown } from '../lib/markdown.jsx';
import AgentIcon from './AgentIcon.jsx';
import { SvcAvatar, SvcRoomChip, TriggerIcon, useBusy } from './ServiceBotParts.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf, clock, dayLabel, sameDay } from '../lib/format.js';
import { copyText } from '../lib/copy.js';
import { permissionLabel, setupCard, setupCardsOf } from '../lib/serviceBots.js';
import { ruleEvents, setupDone } from '../../core/serviceBotSetup.mjs';
import { failText } from '../../core/serviceBotText.mjs';
import { GithubConnect, useGithubBot } from './ServiceBotGithub.jsx';
import { GitlabConnect, ManualHook, useGitlab } from './ServiceBotGitlab.jsx';
import { JiraConnect, useJira } from './ServiceBotJira.jsx';
import { SlackConnect, useSlack } from './ServiceBotSlack.jsx';
import { useProviderBot } from './ServiceBotGitlab.jsx';
import { GoogleSteps, useGoogle } from './ServiceBotGoogle.jsx';

// 봇 자세히의 대화 탭(서비스 봇 설계안 7.3, 7.3.5): 주인이 봇에게 직접 일을 시키고, 설정은 봇이 답 끝에 낸 제안을 카드로 보여 주인이 눌러야 바뀌어요.
// 대화 한 번 = 서버 대기열의 실행 하나(kind 'chat'). 내 글은 메인 프로세스가 내 공개 열쇠로 봉해 보내고(서버는 못 읽음),
// 봇의 답·제안은 실행 요약(주인 열쇠로 잠금)에 들어 있어 실행 목록을 읽으면 같이 와요. 카드는 이 대화(주인이 연 것)에서만 떠요.

const DONE_KEY = (botId, runId, i) => `svcSetup:${botId}:${runId}:${i}`;
const readDone = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const writeDone = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

/** 사람 이름을 모으는 일(누가 부를 수 있나 카드의 닿는 범위): 봇을 둔 곳의 구성원 */
function usePlacedPeople(bot, need) {
  const rooms = (bot.places || []).slice(0, 10).map((p) => p.roomId).join(',');
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!need) return undefined;
    let live = true;
    Promise.all((rooms ? rooms.split(',').map(Number) : []).map((roomId) => window.room.api('GET', `/api/rooms/${roomId}?limit=1`)
      .then((r) => ({ roomId, members: (r?.members || []).filter((m) => m.userId !== bot.ownerId && !m.bot) }), () => ({ roomId, members: [] }))))
      .then((people) => { if (live) setLoaded({ botId: bot.id, rooms, people }); });
    return () => { live = false; };
  }, [bot.id, bot.ownerId, need, rooms]);
  return need && loaded?.botId === bot.id && loaded.rooms === rooms ? loaded.people : null;
}

/** 대화 안 설정 카드 하나 */
function SetupCard({ s, index, run, bot, svc, roomTitle, onTab, onToast, state, placed, gh, gl, jr, sl, gg, onConnectors }) {
  const key = DONE_KEY(bot.id, run.id, index);
  const [done, setDone] = useState(() => readDone(key));
  const [hook, setHook] = useState(null); // 막 만든 웹훅의 주소·비밀값(한 번만 보임)
  const [error, setError] = useState('');
  const [busy, run$] = useBusy();
  const [flow, setFlow] = useState(false); // [연결] 카드: 설치·저장소/프로젝트 고르기를 카드 안에서
  const [manual, setManual] = useState(null); // GitLab·Jira 웹훅을 손으로 만들어야 할 때 안내
  const LABEL = { github: 'GitHub', gitlab: 'GitLab', jira: 'Jira', slack: 'Slack', gmail: 'Gmail', calendar: 'Google Calendar' };
  const google = s.type === 'connect' && ['gmail', 'calendar'].includes(s.provider);
  const googleReady = !!gg?.st?.connected && !gg.st.relogin; // 이 Mac 의 Google 로그인
  const slBot = useProviderBot('slack', bot, !!sl && s.provider === 'slack');
  const same = !done && setupDone(s, state);
  const card = setupCard(s, { roomTitle, botName: bot.name, settings: bot.settings, handle: bot.handle, ghSlug: gh?.data?.app?.slug || '', jiraPrefix: jr?.data?.connections?.[0]?.prefix || '/ohabout', channelName: (c) => (slBot.data?.channels || []).find((x) => x.id === c)?.name || c });
  const mark = (v) => { const d = { at: Date.now(), ...v }; writeDone(key, d); setDone(d); };
  const apply = () => run$('apply', async () => {
    setError('');
    try {
      if (s.type === 'schedule' || s.type === 'webhook') {
        const body = s.type === 'schedule'
          ? { kind: 'schedule', schedule: s.schedule, targetRoom: s.room ?? null }
          : { kind: 'webhook', preset: s.preset, action: s.action, targetRoom: s.room ?? null };
        const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers`, body);
        if (s.instructions) await window.room.svcBotSaveTriggerText(bot.id, r.trigger.id, s.instructions, r.trigger.rev);
        if (r.hook) setHook(r.hook);
        mark({ trigger: r.trigger.id });
      } else if (s.type === 'mention') {
        const t = (state.triggers || []).find((x) => x.kind === 'mention');
        if (t) await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${t.id}`, { state: 'on' });
        else await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers`, { kind: 'mention' });
        mark({});
      } else if (s.type === 'place') {
        await window.room.api('PUT', `/api/rooms/${s.room}/svc-bots/mine`, { botId: bot.id });
        mark({});
      } else if (s.type === 'who') {
        await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, { whoCanAsk: s.whoCanAsk, ...(s.whoCanAsk === 'list' ? { askList: s.people } : {}) });
        mark({});
      } else if (s.type === 'permission') {
        await window.room.svcBotSaveSettings(bot.id, { ...(bot.settings || {}), permission: s.permission }, bot.rev);
        mark({});
      } else if (google) {
        // Google: 이 Mac 의 로그인이 있으면 이 봇에서 바로 켜고(실행 Mac 의 연결만), 없으면 카드 안 다섯 걸음으로(목업 06)
        if (!googleReady) { setFlow(true); return; }
        const connectionId = gg.here?.id ?? gg.st.connId;
        await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${s.provider}`, { connectionId, scopes: [] });
        await onConnectors();
        mark({});
      } else if (s.type === 'connect' && s.provider === 'slack') {
        // Slack: 워크스페이스 고르기·봇 앱 만들기·설치를 카드 안에서 이어 가요(설치가 끝나면 카드가 '연결했어요'로)
        setFlow(true); return;
      } else if (s.type === 'connect' && s.provider !== 'github') {
        // GitLab·Jira: 이미 이 봇에서 켰거나 내 연결이 하나 있으면 바로 켜고(서버가 웹훅을 만듦), 아니면 카드 안에서 연결·프로젝트 고르기를 이어 가요
        const cur = (state.connectors || []).find((c) => c.provider === s.provider);
        const mine = ((s.provider === 'gitlab' ? gl : jr)?.data?.connections || []).filter((c) => ['ok', 'expiring'].includes(c.status));
        const connectionId = cur?.connectionId ?? (mine.length === 1 ? mine[0].id : null);
        if (!connectionId || !s.repos.length) { setFlow(true); return; }
        const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${s.provider}`, { connectionId, scopes: [...new Set([...(cur?.scopes || []), ...s.repos])] });
        if (r.setup?.manual) setManual(r.setup.manual);
        await onConnectors();
        mark({});
      } else if (s.type === 'connect') {
        // 이미 고를 수 있는 저장소면 바로 켜고, 아니면 카드 안에서 설치·저장소 고르기를 이어 가요
        const repos = gh?.data?.repos || [];
        const cur = (state.connectors || []).find((c) => c.provider === 'github');
        if (gh?.data?.app && s.repos.length && s.repos.every((r) => repos.some((x) => x.name === r))) {
          await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/github`, { connectionId: gh.data.app.id, scopes: [...new Set([...(cur?.scopes || []), ...s.repos])] });
          await onConnectors();
          mark({});
        } else { setFlow(true); return; }
      } else if (s.type === 'rule') {
        if (!(state.connectors || []).some((c) => c.provider === s.provider && c.state === 'on')) { setError(`${LABEL[s.provider]} 연결을 먼저 켜 주세요. 위의 [연결] 카드나 연결 탭에서 켤 수 있어요.`); return; }
        const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers`, {
          kind: s.provider, action: s.action, targetRoom: s.room ?? null, replySource: s.replySource, events: ruleEvents(s),
        });
        if (s.instructions) await window.room.svcBotSaveTriggerText(bot.id, r.trigger.id, s.instructions, r.trigger.rev);
        mark({ trigger: r.trigger.id });
      }
      await svc.reloadBot(bot.id);
    } catch (e) {
      setError(e?.code === 'svc_bot_not_placed' ? '결과를 올릴 곳에 봇을 먼저 두어야 해요. 위의 [채널에 두기] 카드를 먼저 눌러 주세요.' : e.message);
    }
  });
  const later = () => mark({ later: true });
  const ended = done || same;
  const names = (ids) => {
    const all = new Map((placed || []).flatMap((p) => p.members.map((m) => [m.userId, m.name])));
    return ids.map((id) => all.get(id) || `사용자 ${id}`);
  };
  return (
    <div className={`svc-setup${ended ? ' ended' : ''}`}>
      <div className="svc-setup-h">
        <span className="svc-setup-kind">{s.type === 'connect' || s.type === 'rule' ? (s.provider === 'jira' ? <Icon.Ticket size={12} /> : s.provider === 'slack' ? <Icon.Hash size={12} /> : s.provider === 'gmail' ? <Icon.Mail size={12} /> : s.provider === 'calendar' ? <Icon.Calendar size={12} /> : <Icon.Branch size={12} />) : s.type === 'schedule' || s.type === 'webhook' ? <TriggerIcon kind={s.type} size={12} /> : s.type === 'place' ? <Icon.Channels size={12} /> : s.type === 'who' ? <Icon.People size={12} /> : s.type === 'permission' ? <Icon.Shield size={12} /> : <Icon.At size={12} />}{card.kind}</span>
        <b>{card.title}</b>
      </div>
      {card.rows.length > 0 && (
        <dl className="svc-setup-rows">
          {card.rows.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{k === '결과' || k === '채널' ? (v ? <SvcRoomChip id={v.id} title={v.title} /> : '봇 화면에만 남아요') : v}</dd></React.Fragment>)}
        </dl>
      )}
      {s.instructions && <details className="svc-setup-text"><summary>지시문</summary><p>{s.instructions}</p></details>}
      {s.type === 'who' && s.whoCanAsk !== 'me' && (
        <div className="svc-reach">
          <b><Icon.Info size={13} />{s.whoCanAsk === 'room' ? '봇을 둔 곳의 구성원이 부를 수 있게 돼요' : `늘어나는 사람 ${s.people.length}명`}</b>
          <p>이 사람들이 내 Mac에서 내 권한으로 일을 시킬 수 있어요. 내 PC를 쓰는 일은 내가 승인해요.</p>
          {s.whoCanAsk === 'list' && placed && <p className="svc-reach-names">{names(s.people).join(', ')}</p>}
          {s.whoCanAsk === 'room' && placed && placed.map((p) => <p key={p.roomId} className="svc-reach-names"><SvcRoomChip id={p.roomId} title={roomTitle(p.roomId)} /> {p.members.length}명</p>)}
          <small>예약·웹훅은 이 목록과 상관없이 내 권한으로 돌아요. 언제든 설정 탭에서 [나만]으로 되돌려요.</small>
        </div>
      )}
      {hook && (
        <div className="svc-hook-once">
          <div><span>받기 주소</span><code>{hook.url}</code><button type="button" className="btn sm" onClick={() => copyText(hook.url).then(() => onToast('주소를 복사했어요.'))}><Icon.Copy size={12} />복사</button></div>
          {hook.secret && <div><span>서명 비밀값</span><code>{hook.secret}</code><button type="button" className="btn sm" onClick={() => copyText(hook.secret).then(() => onToast('비밀값을 복사했어요.'))}><Icon.Copy size={12} />복사</button></div>}
          <small><Icon.Lock size={11} />비밀값은 지금 한 번만 보여요. 보내는 쪽에 시각(X-Ohabout-Timestamp: 유닉스 초)과 서명(X-Ohabout-Signature: sha256=…, "시각.본문"의 HMAC-SHA256)을 넣어 주세요.</small>
        </div>
      )}
      {flow && !ended && s.provider === 'github' && <GithubConnect bot={bot} gh={gh} preset={s.repos} compact onToast={onToast} onDone={async () => { await onConnectors(); setFlow(false); mark({}); }} />}
      {flow && !ended && s.provider === 'gitlab' && <GitlabConnect bot={bot} gl={gl} preset={s.repos} compact onToast={onToast} onDone={async () => { await onConnectors(); setFlow(false); mark({}); }} />}
      {flow && !ended && s.provider === 'jira' && <JiraConnect bot={bot} jr={jr} preset={s.repos} compact onToast={onToast} onDone={async () => { await onConnectors(); setFlow(false); mark({}); }} />}
      {google && !ended && (flow || (gg?.st && !googleReady)) && (
        <GoogleSteps g={gg} compact onToast={onToast} onConnected={async () => {
          try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${s.provider}`, { connectionId: (await window.room.svcGoogleStatus()).connId, scopes: [] }); await onConnectors(); setFlow(false); mark({}); } catch (e) { setError(e.message); }
        }} />
      )}
      {flow && !ended && s.provider === 'slack' && <SlackConnect bot={bot} sl={sl} slBot={slBot} compact onToast={onToast} onDone={async () => { await onConnectors(); setFlow(false); mark({}); }} />}
      {manual && <ManualHook provider={s.provider} manual={manual} onToast={onToast} />}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      <div className="svc-setup-f">
        {done && !done.later && <span className="svc-setup-done"><Icon.Check size={13} />{card.doneText}</span>}
        {done?.later && <span className="svc-mut">나중에 하기로 했어요</span>}
        {same && <span className="svc-mut"><Icon.Check size={13} />이미 바뀌었어요</span>}
        {!ended && <span className="svc-mut"><Icon.Lock size={11} />누르기 전에는 아무것도 바뀌지 않아요</span>}
        <span className="grow" />
        {done && !done.later && card.tab && <button type="button" className="link-btn" onClick={() => onTab(card.tab, done.trigger ? { trigger: done.trigger } : {})}>{card.tabLabel} <Icon.Right size={11} /></button>}
        {!ended && ['schedule', 'webhook', 'rule'].includes(s.type) && <button type="button" className="btn sm" disabled={!!busy} onClick={() => onTab('triggers', { draft: s })}>수정</button>}
        {!ended && !['schedule', 'webhook', 'rule'].includes(s.type) && <button type="button" className="btn sm text" disabled={!!busy} onClick={later}>{s.type === 'who' ? '그대로 두기' : '나중에'}</button>}
        {!ended && !(google && !googleReady) && <BusyButton className="btn sm primary" busy={busy === 'apply'} busyText="바꾸는 중" disabled={!!busy} onClick={apply}>{card.action}</BusyButton>}
      </div>
    </div>
  );
}

function BotSays({ bot, at, children }) {
  return (
    <div className="svc-bm">
      <SvcAvatar bot={bot} size={30} />
      <div className="svc-bm-body">
        <div className="svc-who"><b>{bot.name}</b>{at && <span>{clock(at)}</span>}</div>
        {children}
      </div>
    </div>
  );
}

/** 이 봇의 외부 연결(설정 카드의 "이미 바뀌었어요"·[규칙 켜기] 확인) */
function useConnectors(bot, on) {
  const [list, setList] = useState([]);
  const load = async () => { if (!on) return; try { setList((await window.room.api('GET', `/api/svc-bots/${bot.id}/connectors`)).connectors || []); } catch { setList([]); } };
  useEffect(() => { void load(); }, [bot.id, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return { list, load };
}

export default function ServiceBotChat({ bot, svc, rooms, roomTitle, onTab, onToast, view, user }) {
  const extOn = user?.features?.svcBotConnectors === true;
  const conns = useConnectors(bot, extOn);
  const gh = useGithubBot(bot, extOn);
  const gl = useGitlab(extOn);
  const jr = useJira(extOn);
  const sl = useSlack(extOn);
  const gg = useGoogle(extOn && !!window.room.svcGoogleStatus);
  const [text, setText] = useState('');
  const [target, setTarget] = useState(null);
  const [sent, setSent] = useState({}); // 실행 번호 → 이번에 보낸 글(요약이 오기 전까지)
  const [busy, run] = useBusy();
  const log = useRef(null);
  const input = useRef(null);
  const runs = svc.runs[bot.id] || [];
  const state = { bot, settings: bot.settings, triggers: svc.triggers[bot.id] || [], connectors: conns.list };
  const chat = useMemo(() => runs.filter((r) => r.kind === 'chat' || r.kind === 'manual').slice().reverse(), [runs]);
  const active = svc.active.filter((a) => a.botId === bot.id);
  const needPeople = chat.some((r) => Array.isArray(r.summary?.setups) && r.summary.setups.some((s) => s?.type === 'who' && s.whoCanAsk !== 'me'));
  const placed = usePlacedPeople(bot, needPeople);
  const known = { rooms: rooms.map((r) => r.id), people: placed?.flatMap((p) => p.members.map((m) => m.userId)), extOn };
  useLayoutEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [chat.length, chat[chat.length - 1]?.state, active[0]?.step]);
  useEffect(() => { if (view?.fresh) input.current?.focus(); }, [view?.fresh]);
  const places = (bot.places || []).map((p) => ({ value: p.roomId, label: roomTitle(p.roomId) }));
  const plat = bot.settings?.platform || '';
  const send = () => run('send', async () => {
    const t = text.trim();
    if (!t) return;
    try {
      const r = await window.room.svcBotAsk(bot.id, { text: t, roomId: target });
      setSent((m) => ({ ...m, [r.run.id]: t }));
      setText('');
      await svc.loadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };
  let lastDay = null;
  return (
    <div className="svc-chat">
      <div className="svc-chat-strip">
        <Icon.Gear size={13} /><span>대화 대신 직접 정하기</span>
        <button type="button" className="btn sm" onClick={() => onTab('connections')}>연결</button>
        <button type="button" className="btn sm" onClick={() => onTab('triggers')}>트리거</button>
        <button type="button" className="btn sm" onClick={() => onTab('settings')}>설정</button>
        <span className="grow" />
        <small>설정 카드는 내가 연 대화에서만 떠요</small>
      </div>
      <div className="svc-log" ref={log} aria-live="polite">
        <BotSays bot={bot}>
          <div className="svc-txt">무슨 일을 맡길까요? 예: ‘평일 아침 9시에 어제 바뀐 것을 요약해서 배포 준비 채널에 올려 줘’, ‘이 웹훅이 오면 원인을 살펴 줘’. 말씀하시면 필요한 예약·웹훅·둘 곳을 카드로 보여 드릴게요.</div>
        </BotSays>
        {chat.map((r) => {
          const s = r.summary || null;
          const at = r.createdAt;
          const day = at && (!lastDay || !sameDay(lastDay, at)) ? dayLabel(at) : null;
          if (at) lastDay = at;
          const ask = s?.ask || sent[r.id] || '';
          const live = ['running', 'needs_owner'].includes(r.state);
          const a = active.find((x) => x.runId === r.id);
          const setups = setupCardsOf(s?.setups, known);
          return (
            <React.Fragment key={r.id}>
              {day && <div className="svc-day">{day}</div>}
              {r.kind === 'manual'
                ? <div className="svc-sys"><Icon.Play size={11} />지금 실행 · {clock(at)}</div>
                : <div className="svc-me"><div className="svc-bub">{ask || '(보낸 글은 실행 Mac에서 열어요)'}</div><time>{clock(at)}</time></div>}
              {r.state === 'waiting_mac' && <BotSays bot={bot}><div className="svc-waitline"><Icon.Clock size={13} />{bot.thisMac === false ? '실행 Mac이 받길 기다려요' : '곧 시작해요'}</div></BotSays>}
              {live && (
                <BotSays bot={bot}>
                  <div className={`svc-waitline${r.state === 'needs_owner' ? ' warn' : ' acc'}`}>{r.state === 'needs_owner' ? <><Icon.Shield size={13} />주인의 확인을 기다려요 · 홈 탭에서 답해 주세요</> : <><i className="spin" aria-hidden="true" />{a?.step || '일하는 중'}</>}</div>
                </BotSays>
              )}
              {['done', 'failed', 'cancelled'].includes(r.state) && (
                <BotSays bot={bot} at={r.endedAt}>
                  {r.state === 'failed' && <div className="svc-waitline bad"><Icon.Close size={13} />{failText(s?.error || r.error)}</div>}
                  {r.state === 'cancelled' && <div className="svc-waitline"><Icon.Pause size={13} />실행을 멈췄어요.</div>}
                  {s?.text && <Markdown className="svc-txt msg-body" text={s.text} />}
                  {r.roomId && r.state === 'done' && <div className="svc-mut"><Icon.Out size={11} />{roomTitle(r.roomId)}에도 올렸어요</div>}
                  {setups.map(({ index, setup }) => <SetupCard key={index} s={setup} index={index} run={r} bot={bot} svc={svc} roomTitle={roomTitle} onTab={onTab} onToast={onToast} state={state} placed={placed} gh={gh} gl={gl} jr={jr} sl={sl} gg={gg} onConnectors={async () => { await conns.load(); await gh.load(); await gl.load(); await jr.load(); await sl.load(); await gg.load(); }} />)}
                </BotSays>
              )}
            </React.Fragment>
          );
        })}
      </div>
      <div className="svc-comp">
        <AutoTextarea ref={input} className="svc-in" min={22} max={180} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey}
          placeholder={`${bot.name}에게 시킬 일이나 바꿀 설정을 입력해 주세요`} aria-label={`${bot.name}에게 보낼 글`} />
        <div className="svc-ctools">
          <button type="button" className="svc-cchip" onClick={() => onTab('settings')} title="플랫폼은 설정 탭에서 바꿔요">
            {plat ? <><AgentIcon icon={agentIconOf(plat)} label={aiLabelOf(plat)} size={13} />{aiLabelOf(plat) || plat}</> : <span className="warn">플랫폼 정하기</span>}
          </button>
          <button type="button" className="svc-cchip" onClick={() => onTab('settings')} title="권한 방식은 설정 탭에서 바꿔요"><Icon.Shield size={12} />{permissionLabel(bot.settings?.permission)}</button>
          <Select variant="quiet" size="sm" value={target ?? ''} onChange={(v) => setTarget(v === '' ? null : Number(v))} aria-label="결과 올릴 곳" scratch
            options={[{ value: '', label: '결과 올릴 곳: 없음' }, ...places.map((p) => ({ value: p.value, label: `결과 → ${p.label}` }))]} />
          <span className="grow" />
          <span className="svc-hint"><kbd>↵</kbd> 보내기</span>
          <button type="button" className="svc-send" aria-label="보내기" disabled={!text.trim() || !!busy} onClick={send}><Icon.Up size={14} /></button>
        </div>
      </div>
      {!plat && <p className="svc-chat-warn" role="note"><Icon.Info size={12} />이 봇에 메시지를 보내려면 설정 탭에서 에이전트 플랫폼을 선택해 주세요. 웹훅의 ‘그대로 올리기’는 에이전트 없이 동작해요.</p>}
    </div>
  );
}
