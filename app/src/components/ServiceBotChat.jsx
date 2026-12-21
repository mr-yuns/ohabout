import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, BusyButton, Icon } from '../ui.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { SvcAskRow, SvcAvatar, SvcRoomChip, TriggerIcon, useBusy } from './ServiceBotParts.jsx';
import { PermissionChip, PlatformModelChip, TargetChip, useSaveBotSettings } from './ServiceBotChips.jsx';
import { clock, dayLabel, sameDay } from '../lib/format.js';
import { copyLabel, copyText, useCopy } from '../lib/copy.js';
import { askKindName, setupCard, setupCardsOf, settingsPatch, starterAsks } from '../lib/serviceBots.js';
import { ruleEvents, setupDone } from '../../core/serviceBotSetup.mjs';
import { failText, svcWaitText } from '../lib/svcText.js';
import { GithubConnect, useGithubBot } from './ServiceBotGithub.jsx';
import { GitlabConnect, ManualHook, useGitlab } from './ServiceBotGitlab.jsx';
import { JiraConnect, useJira } from './ServiceBotJira.jsx';
import { SlackConnect, useSlack } from './ServiceBotSlack.jsx';
import { useProviderBot } from './ServiceBotGitlab.jsx';
import { GoogleSteps, useGoogle } from './ServiceBotGoogle.jsx';
import { useT } from '../lib/i18n.jsx';
import PullRefresh from './PullRefresh.jsx';

// 봇 자세히의 대화 탭(서비스 봇 설계안 7.3, 7.3.5): 주인이 봇에게 직접 일을 시키고, 설정은 봇이 답 끝에 낸 제안을 카드로 보여 주인이 눌러야 바뀌어요.
// 2026-12-13 개편: 글은 고르고·끌고·복사할 수 있고(.selectable, 마우스를 올리면 [복사]), 입력칸의 칩(플랫폼·모델·추론 강도는 칩 하나의 두 칸 창, 권한, 결과 올릴 곳)은
// 그 자리에서 메뉴로 열려 바로 저장해요(설정 화면으로 넘어가지 않음). 빈 대화에는 한 번에 보내는 시작 제안을 둬요.
// 주인 확인(2026-12-21): 이 Mac 실행기가 그 실행의 확인을 기다리면(svc.asks 의 runId) 대화 자리에 확인 카드([거절]·[승인], 까닭)를 바로 보여요.
// 홈 탭의 확인 필요에도 그대로 남고, 어느 쪽에서 답해도 같은 확인에 답하므로 두 곳이 함께 닫혀요. 다른 Mac 에서 도는 실행은 안내 줄만 보여요.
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
  const { t } = useT();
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
        const mention = (state.triggers || []).find((x) => x.kind === 'mention');
        if (mention) await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${mention.id}`, { state: 'on' });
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
      } else if (s.type === 'settings') {
        await window.room.svcBotSaveSettings(bot.id, { ...(bot.settings || {}), ...settingsPatch(s, bot.settings) }, bot.rev);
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
        if (!(state.connectors || []).some((c) => c.provider === s.provider && c.state === 'on')) { setError(t('bots.svcChat.connectFirst', { label: LABEL[s.provider] })); return; }
        const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers`, {
          kind: s.provider, action: s.action, targetRoom: s.room ?? null, replySource: s.replySource, events: ruleEvents(s),
        });
        if (s.instructions) await window.room.svcBotSaveTriggerText(bot.id, r.trigger.id, s.instructions, r.trigger.rev);
        mark({ trigger: r.trigger.id });
      }
      await svc.reloadBot(bot.id);
    } catch (e) {
      setError(e?.code === 'svc_bot_not_placed' ? t('bots.svcChat.notPlaced') : e.message);
    }
  });
  const later = () => mark({ later: true });
  const ended = done || same;
  const names = (ids) => {
    const all = new Map((placed || []).flatMap((p) => p.members.map((m) => [m.userId, m.name])));
    return ids.map((id) => all.get(id) || t('bots.svcChat.userN', { id }));
  };
  return (
    <div className={`svc-setup${ended ? ' ended' : ''}`}>
      <div className="svc-setup-h">
        <span className="svc-setup-kind">{s.type === 'connect' || s.type === 'rule' ? (s.provider === 'jira' ? <Icon.Ticket size={12} /> : s.provider === 'slack' ? <Icon.Hash size={12} /> : s.provider === 'gmail' ? <Icon.Mail size={12} /> : s.provider === 'calendar' ? <Icon.Calendar size={12} /> : <Icon.Branch size={12} />) : s.type === 'schedule' || s.type === 'webhook' ? <TriggerIcon kind={s.type} size={12} /> : s.type === 'place' ? <Icon.Channels size={12} /> : s.type === 'who' ? <Icon.People size={12} /> : s.type === 'permission' ? <Icon.Shield size={12} /> : s.type === 'settings' ? <Icon.Sparkle size={12} /> : <Icon.At size={12} />}{card.kind}</span>
        <b>{card.title}</b>
      </div>
      {card.rows.length > 0 && (
        <dl className="svc-setup-rows">
          {card.rows.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v == null || typeof v === 'object' ? (v ? <SvcRoomChip id={v.id} title={v.title} /> : t('bots.svcChat.screenOnly')) : v}</dd></React.Fragment>)}
        </dl>
      )}
      {s.instructions && <details className="svc-setup-text"><summary>{t('bots.svcChat.instructions')}</summary><p>{s.instructions}</p></details>}
      {s.type === 'who' && s.whoCanAsk !== 'me' && (
        <div className="svc-reach">
          <b><Icon.Info size={13} />{s.whoCanAsk === 'room' ? t('bots.svcChat.reachRoom') : t('bots.svcChat.reachPeople', { n: s.people.length })}</b>
          <p>{t('bots.svcChat.reachBody')}</p>
          {s.whoCanAsk === 'list' && placed && <p className="svc-reach-names">{names(s.people).join(', ')}</p>}
          {s.whoCanAsk === 'room' && placed && placed.map((p) => <p key={p.roomId} className="svc-reach-names"><SvcRoomChip id={p.roomId} title={roomTitle(p.roomId)} /> {t('bots.svcChat.members', { n: p.members.length })}</p>)}
          <small>{t('bots.svcChat.reachNote')}</small>
        </div>
      )}
      {hook && (
        <div className="svc-hook-once">
          <div><span>{t('bots.svcChat.hookUrl')}</span><code>{hook.url}</code><button type="button" className="btn sm" onClick={() => copyText(hook.url).then(() => onToast(t('bots.svcChat.urlCopied')))}><Icon.Copy size={12} />{t('bots.svcChat.copy')}</button></div>
          {hook.secret && <div><span>{t('bots.svcChat.hookSecret')}</span><code>{hook.secret}</code><button type="button" className="btn sm" onClick={() => copyText(hook.secret).then(() => onToast(t('bots.svcChat.secretCopied')))}><Icon.Copy size={12} />{t('bots.svcChat.copy')}</button></div>}
          <small><Icon.Lock size={11} />{t('bots.svcChat.secretNote')}</small>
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
        {done?.later && <span className="svc-mut">{t('bots.svcChat.later')}</span>}
        {same && <span className="svc-mut"><Icon.Check size={13} />{t('bots.svcChat.already')}</span>}
        {!ended && <span className="svc-mut"><Icon.Lock size={11} />{t('bots.svcChat.noChange')}</span>}
        <span className="grow" />
        {done && !done.later && card.tab && <button type="button" className="link-btn" onClick={() => onTab(card.tab, done.trigger ? { trigger: done.trigger } : {})}>{card.tabLabel} <Icon.Right size={11} /></button>}
        {!ended && ['schedule', 'webhook', 'rule'].includes(s.type) && <button type="button" className="btn sm" disabled={!!busy} onClick={() => onTab('triggers', { draft: s })}>{t('common.edit')}</button>}
        {!ended && !['schedule', 'webhook', 'rule'].includes(s.type) && <button type="button" className="btn sm text" disabled={!!busy} onClick={later}>{s.type === 'who' ? t('bots.svcChat.keep') : t('bots.svcChat.laterBtn')}</button>}
        {!ended && !(google && !googleReady) && <BusyButton className="btn sm primary" busy={busy === 'apply'} busyText={t('bots.svcChat.applying')} disabled={!!busy} onClick={apply}>{card.action}</BusyButton>}
      </div>
    </div>
  );
}

/** 글 위에 마우스를 올리면 보이는 [복사](채널 글의 동작 줄처럼). 글은 .selectable 이라 일부만 골라 복사·끌어 놓기도 돼요. */
function CopyAct({ text }) {
  const { t } = useT();
  const [state, run] = useCopy();
  if (!text) return null;
  return (
    <button type="button" className={`svc-copy${state ? ` ${state}` : ''}`} aria-label={copyLabel(state, t('bots.svcChat.copyMsg'))} title={copyLabel(state, t('bots.svcChat.copyMsg'))} onClick={() => run(text)}>
      {state === 'ok' ? <Icon.Check size={13} /> : <Icon.Copy size={13} />}
    </button>
  );
}

function BotSays({ bot, at, copy = '', children }) {
  return (
    <div className="svc-bm">
      <SvcAvatar bot={bot} size={30} />
      <div className="svc-bm-body">
        <div className="svc-who"><b>{bot.name}</b>{at && <span>{clock(at)}</span>}{copy && <span className="svc-msg-acts"><CopyAct text={copy} /></span>}</div>
        {children}
      </div>
    </div>
  );
}

/** 이 봇의 외부 연결(설정 카드의 t('bots.svcChat.already')·[규칙 켜기] 확인) */
function useConnectors(bot, on) {
  const [list, setList] = useState([]);
  const load = async () => { if (!on) return; try { setList((await window.room.api('GET', `/api/svc-bots/${bot.id}/connectors`)).connectors || []); } catch { setList([]); } };
  useEffect(() => { void load(); }, [bot.id, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return { list, load };
}

export default function ServiceBotChat({ bot, svc, rooms, roomTitle, onTab, onToast, view, user, pull = null }) {
  const { t } = useT();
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
  const [answered, setAnswered] = useState({}); // 실행 번호 → 이 대화에서 답한 확인들({ what, answer }, 실행이 도는 동안 보여요)
  const [busy, run] = useBusy();
  const [askBusy, runAsk] = useBusy();
  const save = useSaveBotSettings(bot, svc, onToast);
  const log = useRef(null);
  const input = useRef(null);
  const runs = svc.runs[bot.id] || [];
  const state = { bot, settings: bot.settings, triggers: svc.triggers[bot.id] || [], connectors: conns.list };
  const chat = useMemo(() => runs.filter((r) => r.kind === 'chat' || r.kind === 'manual').slice().reverse(), [runs]);
  const active = svc.active.filter((a) => a.botId === bot.id);
  const asks = svc.asks.filter((a) => a.botId === bot.id);
  const reply = (a, answer) => runAsk(`ask:${a.id}`, async () => {
    try {
      const ok = await window.room.svcBotApprove(a.id, answer);
      if (!ok) { onToast(t('bots.homeTab.alreadyHandled')); return; }
      setAnswered((m) => ({ ...m, [a.runId]: [...(m[a.runId] || []), { id: a.id, what: askKindName(a), answer }] }));
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const needPeople = chat.some((r) => Array.isArray(r.summary?.setups) && r.summary.setups.some((s) => s?.type === 'who' && s.whoCanAsk !== 'me'));
  const placed = usePlacedPeople(bot, needPeople);
  const known = { rooms: rooms.map((r) => r.id), people: placed?.flatMap((p) => p.members.map((m) => m.userId)), extOn };
  useLayoutEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [chat.length, chat[chat.length - 1]?.state, active[0]?.step, asks.length]);
  useEffect(() => { if (view?.fresh) input.current?.focus(); }, [view?.fresh]);
  const places = (bot.places || []).map((p) => ({ value: p.roomId, label: roomTitle(p.roomId) }));
  const plat = bot.settings?.platform || '';
  const ask = (body) => run('send', async () => {
    if (!body) return;
    try {
      if (!await svc.approveService(bot.id, target)) return;
      const r = await window.room.svcBotAsk(bot.id, { text: body, roomId: target });
      setSent((m) => ({ ...m, [r.run.id]: body }));
      setText((cur) => (cur.trim() === body ? '' : cur));
      await svc.loadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const send = () => ask(text.trim());
  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };
  const starters = starterAsks({ extOn, places: places.length, hasPlatform: !!plat });
  let lastDay = null;
  return (
    <div className="svc-chat">
      <div className="svc-log" ref={log} aria-live="polite">
        <BotSays bot={bot}>
          <div className="svc-txt selectable">{t('bots.svcChat.intro')}</div>
          {!chat.length && (
            <div className="svc-starters" role="group" aria-label={t('bots.starter.label')}>
              {starters.map((s) => (
                <button key={s.id} type="button" className="svc-starter" disabled={!!busy} onClick={() => ask(s.text)}>
                  <span className="svc-starter-icon" aria-hidden="true">{s.icon === 'clock' ? <Icon.Clock size={14} /> : s.icon === 'plug' ? <Icon.Plug size={14} /> : s.icon === 'at' ? <Icon.At size={14} /> : <Icon.Sparkle size={14} />}</span>
                  <span>{s.text}</span>
                </button>
              ))}
            </div>
          )}
        </BotSays>
        {chat.map((r) => {
          const s = r.summary || null;
          const at = r.createdAt;
          const day = at && (!lastDay || !sameDay(lastDay, at)) ? dayLabel(at) : null;
          if (at) lastDay = at;
          const asked = s?.ask || sent[r.id] || '';
          const live = ['running', 'needs_owner'].includes(r.state);
          const a = active.find((x) => x.runId === r.id);
          const runAsks = live ? asks.filter((x) => x.runId === r.id) : [];
          const done = live ? answered[r.id] || [] : [];
          const setups = setupCardsOf(s?.setups, known);
          return (
            <React.Fragment key={r.id}>
              {day && <div className="svc-day">{day}</div>}
              {r.kind === 'manual'
                ? <div className="svc-sys"><Icon.Play size={11} />{t('bots.svcChat.runNow', { time: clock(at) })}</div>
                : <div className="svc-me"><div className="svc-me-row"><span className="svc-msg-acts"><CopyAct text={asked} /></span><div className="svc-bub selectable">{asked || t('bots.svcChat.sentElsewhere')}</div></div><time>{clock(at)}</time></div>}
              {r.state === 'waiting_mac' && <BotSays bot={bot}><div className="svc-waitline"><Icon.Clock size={13} />{bot.thisMac === false ? svcWaitText() : t('bots.svcChat.soon')}</div></BotSays>}
              {live && (
                <BotSays bot={bot}>
                  {done.map((d) => <div key={d.id} className={`svc-mut${d.answer === 'once' ? '' : ' warn'}`}>{d.answer === 'once' ? <Icon.Check size={12} /> : <Icon.Close size={12} />}{t(d.answer === 'once' ? 'bots.svcChat.allowed' : 'bots.svcChat.denied', { what: d.what })}</div>)}
                  {runAsks.length > 0
                    ? (
                      <div className="svc-card warn svc-chat-ask" role="group" aria-label={t('bots.svcChat.askLabel')}>
                        <div className="svc-chat-ask-h"><Icon.Shield size={13} />{t('bots.svcChat.needOwnerHere')}</div>
                        {runAsks.map((x) => <SvcAskRow key={x.id} a={x} full busy={askBusy} primary={runAsks.length === 1} onReply={reply} sub={x.reason} />)}
                      </div>
                    )
                    : <div className={`svc-waitline${r.state === 'needs_owner' ? ' warn' : ' acc'}`}>{r.state === 'needs_owner' ? <><Icon.Shield size={13} />{t('bots.svcChat.needOwner')}</> : <><i className="spin" aria-hidden="true" />{a?.step || t('bots.head.working')}</>}</div>}
                </BotSays>
              )}
              {['done', 'failed', 'cancelled'].includes(r.state) && (
                <BotSays bot={bot} at={r.endedAt} copy={s?.text || ''}>
                  {r.state === 'failed' && <div className="svc-waitline bad selectable"><Icon.Close size={13} />{failText(s?.error || r.error)}</div>}
                  {r.state === 'cancelled' && <div className="svc-waitline"><Icon.Pause size={13} />{t('bots.svcChat.cancelled')}</div>}
                  {s?.text && <Markdown className="svc-txt msg-body selectable" text={s.text} />}
                  {r.roomId && r.state === 'done' && <div className="svc-mut"><Icon.Out size={11} />{t('bots.svcChat.alsoPosted', { room: roomTitle(r.roomId) })}</div>}
                  {setups.map(({ index, setup }) => <SetupCard key={index} s={setup} index={index} run={r} bot={bot} svc={svc} roomTitle={roomTitle} onTab={onTab} onToast={onToast} state={state} placed={placed} gh={gh} gl={gl} jr={jr} sl={sl} gg={gg} onConnectors={async () => { await conns.load(); await gh.load(); await gl.load(); await jr.load(); await sl.load(); await gg.load(); }} />)}
                </BotSays>
              )}
            </React.Fragment>
          );
        })}
        {/* 대화 칸은 최신 끝(아래)에서 더 내려 새로고침해요(U-041) */}
        {pull && <PullRefresh pull={pull} />}
      </div>
      {!plat && <p className="svc-chat-warn" role="note"><Icon.Info size={12} />{t('bots.svcChat.noPlat')}</p>}
      <div className="svc-comp">
        <AutoTextarea ref={input} className="svc-in" min={22} max={180} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey}
          placeholder={t('bots.svcChat.placeholder', { name: bot.name })} aria-label={t('bots.svcChat.aria', { name: bot.name })} />
        <div className="svc-ctools">
          <PlatformModelChip bot={bot} save={save} onToast={onToast} openKey={view?.field === 'platform' ? view.jump || 1 : 0} />
          <PermissionChip bot={bot} save={save} />
          <TargetChip places={places} value={target} onChange={setTarget} />
          <span className="grow" />
          {/* 키 안내(Enter 보내기 · Shift+Enter 줄바꿈)는 글로 두지 않고 보내기 단추 말풍선으로(채널 입력칸과 같은 composer.sendTip) */}
          <button type="button" className="svc-send" aria-label={t('bots.svcChat.send')} title={t('composer.sendTip')} disabled={!text.trim() || !!busy} onClick={send}><Icon.Up size={14} /></button>
        </div>
      </div>
    </div>
  );
}
