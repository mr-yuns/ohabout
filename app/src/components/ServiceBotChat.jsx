import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, BusyButton, FailRow, Icon, LoadFail, RetryButton, WorkSpin } from '../ui.jsx';
import { SvcAskRow, SvcAvatar, useBotLinks, useBusy } from './ServiceBotParts.jsx';
import SetupCards, { usePlacedPeople } from './ServiceBotSetup.jsx';
import { PressGuard } from '../lib/pressGuard.js';
import { PermissionChip, PlatformModelChip, TargetChip, useSaveBotSettings } from './ServiceBotChips.jsx';
import { clock, dayLabel, sameDay } from '../lib/format.js';
import { copyLabel, useCopy } from '../lib/copy.js';
import { useKept } from '../lib/keptDraft.js';
import { PickRoomMenu } from './ServiceBotStart.jsx';
import { useScrollFollow } from '../lib/scrollFollow.js';
import { askKindName, canRetryRun, runWhy, setupCardsOf, starterAsks, svcRunBlock, talkOrder } from '../lib/serviceBots.js';
import { RunOutput, RunSteps, RunText } from './ServiceBotRuns.jsx';
import { failText, hostMac, stopText, svcQueued, svcWaitText } from '../lib/svcText.js';
import { useGithubBot } from './ServiceBotGithub.jsx';
import { useGitlab } from './ServiceBotGitlab.jsx';
import { useJira } from './ServiceBotJira.jsx';
import { useSlack } from './ServiceBotSlack.jsx';
import { useGoogle } from './ServiceBotGoogle.jsx';
import { useT } from '../lib/i18n.jsx';
import PullRefresh from './PullRefresh.jsx';
import { SaidText } from './ComposerToken.jsx';
import { useAgentSlash } from './AgentSlash.jsx';

// 봇 자세히의 대화 탭(서비스 봇 설계안 7.3, 7.3.5): 주인이 봇에게 직접 일을 시키고, 설정은 봇이 답 끝에 낸 제안을 카드로 보여 주인이 눌러야 바뀌어요.
// 2026-12-13 개편: 글은 고르고·끌고·복사할 수 있고(.selectable, 마우스를 올리면 [복사]), 입력칸의 칩(플랫폼·모델·추론 강도는 칩 하나의 두 칸 창, 권한, 결과 올릴 곳)은
// 그 자리에서 메뉴로 열려 바로 저장해요(설정 화면으로 넘어가지 않음). 빈 대화에는 한 번에 보내는 시작 제안을 둬요.
// 주인 확인(2026-12-21): 이 Mac 실행기가 그 실행의 확인을 기다리면(svc.asks 의 runId) 대화 자리에 확인 카드([거절]·[승인], 까닭)를 바로 보여요.
// 홈 탭의 확인 필요에도 그대로 남고, 어느 쪽에서 답해도 같은 확인에 답하므로 두 곳이 함께 닫혀요. 다른 Mac 에서 도는 실행은 안내 줄만 보여요.
// 대화 한 번 = 서버 대기열의 실행 하나(kind 'chat'). 내 글은 메인 프로세스가 내 공개 열쇠로 봉해 보내고(서버는 못 읽음),
// 봇의 답·제안은 실행 요약(주인 열쇠로 잠금)에 들어 있어 실행 목록을 읽으면 같이 와요. 카드는 이 대화(주인이 연 것)에서만 떠요.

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

function BotSays({ bot, at, copy = '', first = false, children }) {
  return (
    <div className="svc-bm" role="group" aria-label={bot.name}>
      {first && <SvcAvatar bot={bot} size={30} bolt={false} />}
      <div className="svc-bm-body">
        {children}
        {(at || copy) && <div className="svc-who">{at && <time>{clock(at)}</time>}{copy && <span className="svc-msg-acts"><CopyAct text={copy} /></span>}</div>}
      </div>
    </div>
  );
}

/** 실패한 까닭마다 바로 고치는 단추(플랫폼·전송 설정은 입력칸의 플랫폼 칩, 저장소는 봇 정보) */
const FIX = { no_platform: 'platform', platform_unavailable: 'platform', acp_foreign: 'platform', repo_missing: 'general', repo_not_git: 'general' };

export default function ServiceBotChat({ bot, svc, rooms, roomTitle, onTab, onToast, view, user, pull = null, onRetryRun = null, onOpenApp = null, onMessageAdmin = null }) {
  const { t } = useT();
  const extOn = user?.features?.svcBotConnectors === true;
  const conns = useBotLinks(bot, extOn);
  const gh = useGithubBot(bot, extOn);
  const gl = useGitlab(extOn);
  const jr = useJira(extOn);
  const sl = useSlack(extOn);
  const gg = useGoogle(extOn && !!window.room.svcGoogleStatus);
  // 적던 글과 올릴 곳은 다른 탭·봇·화면에 갔다 와도 남아요(MA6a-07)
  const [text, setText] = useKept(`chat:${svc.scope}:${bot.id}:text`, '');
  const [picked, setTarget] = useKept(`chat:${svc.scope}:${bot.id}:room`, null);
  const target = (bot.places || []).some((p) => p.roomId === picked) ? picked : null; // 그 사이 뺀 채널이면 봇 화면에만
  const [sent, setSent] = useState({}); // 실행 번호 → 이번에 보낸 글(요약이 오기 전까지)
  const [answered, setAnswered] = useState({}); // 실행 번호 → 이 대화에서 답한 확인들({ what, answer }, 실행이 도는 동안 보여요)
  const [busy, run] = useBusy();
  const [askBusy, runAsk] = useBusy();
  const save = useSaveBotSettings(bot, svc, onToast);
  const log = useRef(null);
  const inner = useRef(null);
  const input = useRef(null);
  const [chipJump, setChipJump] = useState(0);
  const [adding, setAdding] = useState(null); // 결과를 올릴 채널에 봇을 새로 넣는 메뉴
  const placeAt = async (roomId) => {
    try {
      await window.room.api('PUT', `/api/rooms/${roomId}/svc-bots/mine`, { botId: bot.id });
      await svc.reloadBot(bot.id);
      setTarget(roomId);
    } catch (e) { onToast(e.message, null, 'error'); }
  };
  const runs = svc.runs[bot.id] || [];
  const state = { bot, settings: bot.settings, triggers: svc.triggers[bot.id] || [], connectors: conns.list };
  const chat = useMemo(() => talkOrder(runs.filter((r) => r.kind === 'chat' || r.kind === 'manual')), [runs]);
  const active = svc.active.filter((a) => a.botId === bot.id);
  // 답이 오기 전에는 보낸 글이 요약에 없어요: 다른 Mac 에서 보낸 것은 기다리는 요청에서 읽어 보여 줘요
  const blank = chat.filter((r) => r.kind === 'chat' && ['waiting_mac', 'running', 'needs_owner'].includes(r.state) && !r.summary?.ask && !sent[r.id] && !active.find((x) => x.runId === r.id)?.ask).map((r) => r.id).join(',');
  useEffect(() => {
    if (!blank) return undefined;
    let live = true;
    window.room.svcBotInbox(bot.id).then((items) => { const got = Object.fromEntries((items || []).filter((i) => i.runId && i.ask).map((i) => [i.runId, i.ask])); if (live && Object.keys(got).length) setSent((m) => ({ ...got, ...m })); }, () => {});
    return () => { live = false; };
  }, [bot.id, blank]);
  const asks = svc.asks.filter((a) => a.botId === bot.id);
  const reply = (a, answer) => runAsk(`ask:${a.id}`, async () => {
    try {
      if (!await window.room.svcBotApprove(a.id, answer)) { await svc.reloadAsks(); return; } // 이미 끝난 확인: 카드가 사라져요
      setAnswered((m) => ({ ...m, [a.runId]: [...(m[a.runId] || []), { id: a.id, what: askKindName(a), answer }] }));
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const needPeople = chat.some((r) => Array.isArray(r.summary?.setups) && r.summary.setups.some((s) => s?.type === 'who' && s.whoCanAsk !== 'me'));
  const placed = usePlacedPeople(bot, needPeople);
  const known = { rooms: rooms.map((r) => r.id), people: placed.people?.flatMap((p) => (p.members || []).map((m) => m.userId)), extOn };
  // 맨 아래를 보고 있으면 끝까지 따라가요: 설정 카드·그림처럼 늦게 커지는 것도 입력칸 뒤에 가리지 않게(MA6a-19). 위로 올려 읽는 중이면 그대로 둬요.
  const stick = useRef(true);
  const follow = useScrollFollow(log); // 카드가 붙으며 바닥에서 멀어진 것과 사람이 위로 올린 것을 가려요(에이전트 대화와 같은 도우미)
  const toEnd = () => { const el = log.current; if (el) { el.scrollTop = el.scrollHeight; follow.sync(el); } };
  useLayoutEffect(() => {
    toEnd();
    const el = inner.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    const ro = new ResizeObserver(() => { if (stick.current) toEnd(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => { if (stick.current) toEnd(); }, [chat.length, chat[chat.length - 1]?.state, active[0]?.step, asks.length]);
  const onScroll = () => { const el = log.current; if (el) stick.current = follow.judge(el, stick.current); };
  useEffect(() => { if (view?.fresh) input.current?.focus(); }, [view?.fresh]);
  const places = (bot.places || []).map((p) => ({ value: p.roomId, label: roomTitle(p.roomId) }));
  const plat = bot.settings?.platform || '';
  const held = useRef(''); // 일할 AI 를 고르고 창을 닫으면 이어서 보낼 글
  const ask = (body, ready = !!plat) => run('send', async () => {
    if (!body) return;
    // 플랫폼을 정하지 않은 내 봇: 바로 고르는 창을 열고(MA6a-25), 고르고 닫으면 이어서 보내요
    if (!ready) { setText((cur) => cur || body); held.current = body; setChipJump(Date.now()); return; }
    try {
      if (!await svc.approveService(bot.id, target)) return;
      const r = await window.room.svcBotAsk(bot.id, { text: body, roomId: target });
      stick.current = true;
      setSent((m) => ({ ...m, [r.run.id]: body }));
      setText((cur) => (cur.trim() === body ? undefined : cur));
      await svc.loadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const send = () => ask(text.trim());
  const working = active[0] || null; // 이 Mac 에서 도는 실행(다른 Mac 의 실행은 여기서 멈출 수 없어요)
  const stop = (runId) => run('stop', async () => {
    try {
      if (!await window.room.svcBotCancel(runId)) await svc.loadBot(bot.id); // 그사이 끝난 일
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  // "/" 목록: 이 봇의 실행이 실제로 쓰는 스킬·내 MCP 만(electron/serviceBots/slashItems.mjs). 이 Mac 에서 도는 Claude·Codex 봇에서만 알 수 있어요
  const slash = useAgentSlash({
    ai: plat, scope: [bot.id, plat, bot.settings?.repo || '', !!bot.memoryReview].join(':'), text, setText, input, lead: false,
    load: bot.thisMac !== false && ['claude', 'codex'].includes(plat) ? () => window.room.svcBotCommands(bot.id) : null,
  });
  const onKey = (e) => {
    if (e.nativeEvent.isComposing || slash.key(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    else if (e.key === 'Escape' && working && !busy) { e.preventDefault(); e.stopPropagation(); void stop(working.runId); }
  };
  const fix = (code) => (FIX[code] === 'platform' ? setChipJump(Date.now()) : onTab(FIX[code], { jump: Date.now() }));
  const starters = starterAsks({ extOn, places: places.length, hasPlatform: !!plat });
  const lastId = chat[chat.length - 1]?.id;
  const readFailed = !!svc.failed?.[bot.id]?.runs && svc.runs[bot.id] === undefined;
  let lastDay = null;
  return (
    <div className="svc-chat">
      <div className="svc-log" ref={log} aria-live="polite" onScroll={onScroll}>
        <div className="svc-log-in" ref={inner}>
        {!chat.length && <BotSays bot={bot} first>
          <div className="svc-txt selectable">{t('bots.svcChat.intro')}</div>
          {!readFailed && (
            <div className="svc-starters" role="group" aria-label={t('bots.starter.label')}>
              {starters.map((s) => (
                <button key={s.id} type="button" className="svc-starter" disabled={!!busy} onClick={() => (s.id === 'platform' ? setChipJump(Date.now()) : ask(s.text))}>
                  <span className="svc-starter-icon" aria-hidden="true">{s.icon === 'clock' ? <Icon.Clock size={14} /> : s.icon === 'plug' ? <Icon.Plug size={14} /> : s.icon === 'at' ? <Icon.At size={14} /> : <Icon.Sparkle size={14} />}</span>
                  <span>{s.text}</span>
                </button>
              ))}
            </div>
          )}
        </BotSays>}
        {readFailed && (chat.length ? <FailRow later onRetry={() => svc.loadBot(bot.id)} /> : <LoadFail onRetry={() => svc.loadBot(bot.id)} />)}
        {chat.map((r) => {
          const s = r.summary || null;
          const at = r.createdAt;
          const day = at && (!lastDay || (new Date(at) > new Date(lastDay) && !sameDay(lastDay, at))) ? dayLabel(at) : null; // 오래 걸린 일이 아래로 와도 날짜가 거꾸로 가지 않게
          if (day) lastDay = at;
          const live = ['running', 'needs_owner'].includes(r.state);
          const a = active.find((x) => x.runId === r.id);
          const asked = s?.ask || sent[r.id] || a?.ask || '';
          const runAsks = live ? asks.filter((x) => x.runId === r.id) : [];
          const done = live ? answered[r.id] || [] : [];
          const setups = setupCardsOf(s?.setups, known);
          const code = s?.error || r.error || 'run_error';
          const again = r.id === lastId && onRetryRun && canRetryRun(r);
          const blocked = again ? svcRunBlock(bot) : '';
          return (
            <React.Fragment key={r.id}>
              {day && <div className="svc-day">{day}</div>}
              {r.kind === 'manual'
                ? <div className="svc-sys"><Icon.Play size={11} />{t('bots.svcChat.runNow', { time: clock(at) })}</div>
                : asked ? <div className="svc-me"><div className="svc-me-row"><span className="svc-msg-acts"><CopyAct text={asked} /></span><div className="svc-bub selectable"><SaidText text={asked} ai={plat} /></div></div><time>{clock(at)}</time></div> : null}
              {r.state === 'waiting_mac' && <BotSays bot={bot}><div className="svc-waitline"><Icon.Clock size={13} />{svcWaitText({ here: bot.thisMac !== false, queued: svcQueued(bot, { ahead: runs.some((x) => ['running', 'needs_owner'].includes(x.state)), active: svc.active }) })}</div></BotSays>}
              {live && (
                <BotSays bot={bot}>
                  {done.map((d) => <div key={d.id} className={`svc-mut${d.answer === 'once' ? '' : ' warn'}`}>{d.answer === 'once' ? <Icon.Check size={12} /> : <Icon.Close size={12} />}{t(d.answer === 'once' ? 'bots.svcChat.allowed' : 'bots.svcChat.denied', { what: d.what })}</div>)}
                  {runAsks.length > 0
                    ? (
                      <PressGuard ids={runAsks.map((x) => x.id)}><div className="svc-card warn svc-chat-ask" role="group" aria-label={t('bots.svcChat.askLabel')}>
                        {runAsks.map((x) => <SvcAskRow key={x.id} a={x} full busy={askBusy} primary={runAsks.length === 1} onReply={reply} onOpen={svc.openAsk} />)}
                      </div></PressGuard>
                    )
                    : (
                      <div className="svc-waitrow">
                        <div className={`svc-waitline${r.state === 'needs_owner' ? ' warn' : ' acc'}`}>{r.state === 'needs_owner' ? <><Icon.Shield size={13} />{[t('bots.homeTab.waitOwner'), bot.thisMac === false ? hostMac(bot) : ''].filter(Boolean).join(' · ')}</> : <><WorkSpin size="md" />{a?.step || t('bots.head.working')}</>}</div>
                        {a && <button type="button" className="btn sm" disabled={!!busy} onClick={() => stop(r.id)}>{t('bots.svcChat.stop')}</button>}
                      </div>
                    )}
                </BotSays>
              )}
              {['done', 'failed', 'cancelled'].includes(r.state) && (
                <BotSays bot={bot} at={r.endedAt} copy={s?.text || ''}>
                  {r.state === 'failed' && <div className="svc-waitline bad selectable"><Icon.Close size={13} /><span>{failText(code)}{runWhy(r) && <small>{t('bots.homeTab.why', { why: runWhy(r) })}</small>}</span></div>}
                  {r.state === 'cancelled' && <div className="svc-waitline"><Icon.Pause size={13} />{stopText(r.error) || t('bots.svcChat.cancelled')}</div>}
                  <RunSteps bot={bot} r={r} onToast={onToast} />
                  {s?.text && <RunText bot={bot} r={r} className="svc-txt msg-body selectable" />}
                  <RunOutput r={r} />
                  {(again || (r.id === lastId && r.state === 'failed' && FIX[code])) && (
                    <div className="svc-again">
                      {r.state === 'failed' && FIX[code] && <button type="button" className="btn sm" onClick={() => fix(code)}>{FIX[code] === 'platform' ? t('bots.svcChat.pickPlat') : t('bots.svcChat.openGeneral')}</button>}
                      {again && <RetryButton aria-disabled={blocked ? true : undefined} title={blocked || undefined} onClick={() => { stick.current = true; return onRetryRun(r); }}>{t('ai.chat.retry')}</RetryButton>}
                    </div>
                  )}
                  {r.roomId && r.state === 'done' && <div className="svc-mut"><Icon.Out size={11} />{t('bots.svcChat.alsoPosted', { room: roomTitle(r.roomId) })}</div>}
                  {setups.length > 0 && <SetupCards items={setups} run={r} bot={bot} svc={svc} user={user} onOpenApp={onOpenApp} onMessageAdmin={onMessageAdmin} roomTitle={roomTitle} onTab={onTab} onToast={onToast} state={state} placed={placed} connFailed={conns.failed} ctx={{ gh, gl, jr, sl, gg }} onConnectors={async () => { await conns.load(); await gh.load(); await gl.load(); await jr.load(); await sl.load(); await gg.load(); }} />}
                </BotSays>
              )}
            </React.Fragment>
          );
        })}
        </div>
        {/* 새로 고침은 ⌘R·안내 띠의 [다시 시도]로만. 이 표시는 그 등록부가 대화 칸을 찾는 자리예요 */}
        {pull && <PullRefresh pull={pull} />}
      </div>
      <div className="svc-comp">
        {slash.menu}
        <div className={slash.className}>{slash.layer}
        <AutoTextarea ref={input} className="svc-in" min={22} max={180} {...slash.props} onChange={(e) => slash.change(e.target)} onKeyDown={onKey}
          placeholder={t('bots.svcChat.placeholder')} aria-label={t('bots.svcChat.aria', { name: bot.name })} />
        </div>
        <div className="svc-ctools">
          <PlatformModelChip bot={bot} save={save} onToast={onToast} onShut={async (saved) => { const body = held.current; held.current = ''; if (body && await saved) void ask(body, true); }} openKey={chipJump || (view?.field === 'platform' ? view.jump || 1 : 0)} />
          <PermissionChip bot={bot} save={save} />
          <TargetChip places={places} value={target} onChange={setTarget} onAdd={setAdding} />
          {adding && <PickRoomMenu anchor={adding} bot={bot} svc={svc} rooms={rooms.filter((r) => !places.some((p) => p.value === r.id))} roomTitle={roomTitle} label={t('bots.head.noPlace')} onPick={(id) => void placeAt(id)} onClose={() => setAdding(null)} />}
          <span className="grow" />
          {/* 키 안내(Enter 보내기 · Shift+Enter 줄바꿈)는 글로 두지 않고 보내기 단추 말풍선으로(채널 입력칸과 같은 composer.sendTip). 일하는 동안 빈 칸이면 멈추기(에이전트 대화와 같게) */}
          {working && !text.trim()
            ? <button type="button" className="svc-send stop" aria-label={t('bots.svcChat.stop')} title={t('ai.chat.stopTip')} disabled={!!busy} onClick={() => stop(working.runId)}><span className="stop-square" aria-hidden="true" /></button>
            : <button type="button" className="svc-send" aria-label={t('bots.svcChat.send')} title={t('composer.sendTip')} disabled={!text.trim() || !!busy} onClick={send}><Icon.Up size={14} /></button>}
        </div>
      </div>
    </div>
  );
}
