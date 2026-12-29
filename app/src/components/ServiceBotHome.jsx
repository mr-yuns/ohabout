import React, { useEffect, useRef, useState } from 'react';
import { ErrorLine, Icon, LoadFail, LoadingText, RetryButton, Toggle, WorkSpin } from '../ui.jsx';
import ServiceBotStart from './ServiceBotStart.jsx';
import { ExtAskRow, SvcAskRow, TriggerIcon, useBotLinks, useBusy } from './ServiceBotParts.jsx';
import { useRowGuard } from '../lib/rowGuard.js';
import { PressGuard } from '../lib/pressGuard.js';
import { approveAuto, approveRetry } from '../lib/botConsent.js';
import { PAUSED_WHY, RUN_KIND, canRetryRun, extActNotice, runAsk, runWhy, saidTitle, svcRunBlock, answerLine, askWhereText, firstLine, hookWaitText, runOutput, took, triggerTitle, weekUsage } from '../lib/serviceBots.js';
import { extReplyText, failText, hostMac, stopText, svcQueued, svcWaitText, upkeepLine } from '../lib/svcText.js';
import { GithubWaiting, useGithubBot } from './ServiceBotGithub.jsx';
import { useProviderBot } from './ServiceBotGitlab.jsx';
import { UpkeepDiff, useSuggestions } from './ServiceBotAuto.jsx';
import RunDetail, { OutputChips } from './ServiceBotRuns.jsx';
import { plainTriggers } from '../../core/serviceBotAuto.mjs';
import { extLabelText } from '../../core/serviceBotText.mjs';
import { useT } from '../lib/i18n.jsx';
import PullRefresh from './PullRefresh.jsx';
import { num, whenText, agoText } from '../lib/format.js';

// 봇 자세히의 홈 탭(서비스 봇 설계안 7.3.1): 위에서 아래로 시작하기(새 봇) → 확인할 것 → 지금 하는 일 → 최근 결과 → 스스로 하는 일.
// 확인 필요는 이 Mac 실행기가 기다리는 승인(기한 없음)과, 실행하지 못하고 만료된 요청([다시 보내기]), 기억 확인 필요, 둘러보기 제안([넘기기]·[시키기], PR 13)이에요.
// 둘러보기·기억 정리 트리거는 트리거 묶음에 넣지 않고(설정 탭 "자동"), 실행은 최근 끝난 실행에 보여요(펼치면 제안·바뀐 곳·[되돌리기]).

const LIVE = ['running', 'needs_owner'];

function Section({ title, count, tone = '', aside = null, children }) {
  return (
    <section className="svc-sec">
      <div className={`svc-sec-h${tone ? ` ${tone}` : ''}`}><h3>{title}</h3>{count > 0 && <span className="svc-n">{num(count)}</span>}{aside && <span className="svc-sec-aside">{aside}</span>}</div>
      {children}
    </section>
  );
}

export default function ServiceBotHome({ bot, svc, rooms = [], roomTitle, onTab, onOpenRoom, onToast, now, user, pull = null, onRunNow = null, onRetryRun = null, onOpenApp = null }) {
  const { t } = useT();
  // GitHub PR 이 기다리는 까닭(CI·리뷰·충돌, 서버 svc_gh_pr_state): 이 봇이 일한 PR 가운데 열린 것
  const gh = useGithubBot(bot, user?.features?.svcBotConnectors === true);
  // GitLab MR 도 같은 까닭(파이프라인·리뷰어·충돌, 서버 svc_gh_pr_state 를 같이 씀, PR 10)
  const glBot = useProviderBot('gitlab', bot, user?.features?.svcBotConnectors === true);
  const ghWait = [...(gh.data?.waiting || []), ...(glBot.data?.waiting || [])];
  const links = useBotLinks(bot, user?.features?.svcBotConnectors === true);
  const [inbox, setInbox] = useState(null);
  const [inboxFailed, setInboxFailed] = useState(false); // 못 읽은 것을 없음으로 보이지 않게(MA6a-17)
  const [all, setAll] = useState(false);
  const [busy, run] = useBusy();
  const [openRun, setOpenRun] = useState(null);
  const toggleRun = (r) => setOpenRun(openRun === r.id ? null : r.id);
  const runs = svc.runs[bot.id] || [];
  const allTriggers = svc.triggers[bot.id] || [];
  const triggers = plainTriggers(allTriggers);
  const sug = useSuggestions(bot, svc, onToast, now);
  const asks = svc.asks.filter((a) => a.botId === bot.id);
  const extAsks = (svc.extAsks || []).filter((a) => a.botId === bot.id); // 목록 밖 외부 요청·고리 한도 멈춤(PR 8)
  const active = svc.active.filter((a) => a.botId === bot.id);
  // 늦게 온 옛 응답(다른 봇으로 옮긴 뒤·더 새 읽기가 먼저 끝난 뒤)은 버려요
  const inboxRead = useRef(0);
  const loadInbox = () => {
    const n = ++inboxRead.current;
    return window.room.svcBotInbox(bot.id).then((items) => { if (n === inboxRead.current) { setInbox(items); setInboxFailed(false); } }, () => { if (n === inboxRead.current) setInboxFailed(true); });
  };
  const runChanges = runs.map((r) => `${r.id}:${r.state}`).join(',');
  useEffect(() => { setInbox(null); setInboxFailed(false); }, [bot.id]); // 다른 봇으로 옮기면 앞 봇의 목록을 보이지 않아요
  useEffect(() => { void loadInbox(); }, [bot.id, runChanges]); // eslint-disable-line react-hooks/exhaustive-deps

  const live = runs.filter((r) => LIVE.includes(r.state));
  const waiting = runs.filter((r) => r.state === 'waiting_mac');
  const missed = (inbox || []).filter((i) => ['expired', 'failed'].includes(i.state));
  const ended = runs.filter((r) => ['done', 'failed', 'cancelled'].includes(r.state));
  const retryWhy = svcRunBlock(bot);
  const usage = weekUsage(runs, now);
  const trigName = (id) => {
    const trg = allTriggers.find((x) => x.id === id);
    return trg ? triggerTitle(trg, bot.name) : '';
  };
  // 결과 줄의 제목 = 무슨 일이었나: 시킨 말 → 자동 실행이 하는 일 → 때나 종류
  const runTitle = (r) => {
    if (r.kind === 'ext') return extLabelText(r.ext, t) || RUN_KIND.ext;
    const ask = r.kind === 'chat' && (r.summary?.ask || active.find((x) => x.runId === r.id)?.ask); // 도는 동안에는 이 Mac 의 실행기가 알려 줘요
    if (ask) return firstLine(ask, 60);
    // 다른 사람이 부른 일은 그 사람이 쓴 글: 끝났으면 요약에, 도는 동안에는 실행기에, 기다리는 동안에는 요청에 있어요
    const said = r.kind === 'mention' && saidTitle(r.summary?.said || active.find((x) => x.runId === r.id)?.said || (inbox || []).find((x) => x.runId === r.id)?.said, bot.name);
    if (said) return said;
    if (r.kind === 'manual') return firstLine(bot.settings?.purpose, 60) || RUN_KIND.manual; // [지금 하기]는 이 봇이 맡은 일을 해요
    const trg = allTriggers.find((x) => x.id === r.triggerId);
    return firstLine(trg?.instructions, 60) || trigName(r.triggerId) || RUN_KIND[r.kind] || r.kind;
  };
  // 둘째 줄 = 답의 첫 문장
  const runAnswer = (r) => {
    if (r.kind === 'upkeep') return upkeepLine(r);
    const look = r.summary?.look?.suggestions?.length;
    return look ? t('bots.look.suggestions', { n: look }) : answerLine(r.summary?.text, 120);
  };
  const reply = (a, answer) => run(`ask:${a.id}`, async () => {
    try {
      if (!await window.room.svcBotApprove(a.id, answer)) await svc.reloadAsks(); // 이미 끝난 확인: 줄이 사라져요
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const toggle = (t) => run(`trig:${t.id}`, async () => {
    try {
      if (t.state !== 'on' && !await approveAuto(svc, bot, t)) return;
      await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${t.id}`, { state: t.state === 'on' ? 'paused' : 'on' });
      await svc.loadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const retry = (i) => run(`retry:${i.id}`, async () => {
    try {
      if (!await approveRetry(svc, bot, i)) return;
      await window.room.svcBotRetry(i.id); await Promise.all([loadInbox(), svc.loadBot(bot.id)]); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const stop = (r) => run(`stop:${r.id}`, async () => {
    try {
      if (!await window.room.svcBotCancel(r.id)) await svc.loadBot(bot.id); // 그사이 끝난 일
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  // 바뀐 기억 [괜찮아요]: 보이는 것과 달라졌으면 받지 않고 지금 모습으로 다시 읽어요
  const memoryOk = () => run('memory', async () => {
    try { await window.room.svcBotMemoryOk(bot.id, bot.memoryChanged.mark); } catch (e) { onToast(e.message, null, 'error'); }
    await svc.reloadBot(bot.id);
  });
  const extAct = async (a, action) => {
    try {
      const result = await svc.actExtAsk(a, action);
      const n = extActNotice({ ask: a, action, result, undo: async (botId, entry) => { try { await svc.unallowExt(botId, entry); } catch (e) { onToast(e.message, null, 'error'); } } });
      if (n) onToast(n.text, null, 'info', n.action);
    } catch (e) { onToast(e.message, null, 'error'); }
  };
  // 원본에 [다시 보내기](이 Mac 의 실행 기록으로)
  const resend = (r) => run(`resend:${r.id}`, async () => {
    try { await window.room.svcBotResendReply(bot.id, r.id); await svc.loadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const askCount = asks.length + extAsks.length + missed.length + (bot.memoryReview || bot.memoryLost ? 1 : 0) + sug.count;
  const memoryShown = bot.memoryReview && !bot.memoryLost && !!bot.memoryChanged?.mark && !bot.memoryChanged.cut; // 바뀐 줄이 여기 다 보일 때만 [괜찮아요]. 아니면(읽지 못함 포함) 기억 탭에서 모두 보고 답해요
  // 이어서 눌러 다음 일까지 멈추거나 방금 끈 자동 실행을 도로 켜지 않게. 일은 저절로도 시작되고 끝나니 화면 전체가 아니라 그 묶음에만 걸어요.
  const read = svc.runs[bot.id] !== undefined;
  // 위의 확인 줄에 답하면 그 줄이 사라져 이 묶음들이 올라와요. 승인을 이어 누른 손이 방금 승인한 일의 [멈추기]나 자동 실행 스위치에 닿지 않게 확인 줄도 함께 봐요.
  const above = [...asks, ...extAsks, ...missed].map((x) => x.id).concat(bot.memoryReview ? 'memory' : []).join(' ');
  const liveGuard = useRowGuard(read ? `${above}/${live.map((r) => r.id).join(' ')}` : null);
  const triggerGuard = useRowGuard(read ? `${above}/${triggers.map((x) => `${x.id}:${x.state}`).join(' ')}` : null);
  const doing = live.length + waiting.length + ghWait.length;
  const failed = svc.failed?.[bot.id] || {};
  const nothing = !!failed.runs && !!failed.triggers && !runs.length && !allTriggers.length && !askCount && !doing; // 하나도 못 읽음: 화면에 보일 것이 없어요
  const connected = Object.fromEntries(links.list.map((k) => [k.provider, k.state === 'on']));
  return (
    <div className="svc-scroll">
      {pull && <PullRefresh pull={pull} />}
      {failed.runs && (nothing ? <LoadFail onRetry={() => svc.loadBot(bot.id)} /> : <ErrorLine text={t('bots.homeTab.notRead')} onRetry={() => svc.loadBot(bot.id)} />)}
      {inboxFailed && !failed.runs && <ErrorLine text={t('bots.homeTab.inboxFailed')} onRetry={loadInbox} />}
      <ServiceBotStart bot={bot} svc={svc} rooms={rooms} roomTitle={roomTitle} triggers={triggers} runs={runs} connected={connected} onTab={onTab} onTry={onRunNow} onToggle={toggle} onToast={onToast} onOpenApp={onOpenApp} />
      {askCount > 0 && (
        <Section title={t('bots.homeTab.today')} count={askCount}>
          <PressGuard ids={[...asks, ...extAsks, ...missed].map((x) => (x.preview === undefined ? x.id : `${x.id}:${x.mark || ''}`)).concat(bot.memoryReview ? `memory:${bot.memoryChanged?.mark || ''}` : [])}><div className="svc-card warn">
            {asks.map((a) => (
              <SvcAskRow key={a.id} a={a} busy={busy} primary={askCount === 1} onReply={reply} onOpen={svc.openAsk}
                sub={[askWhereText(a, roomTitle), firstLine(a.why !== undefined ? a.why : a.reason, 80), agoText(a.createdAt, now)].filter(Boolean).join(' · ')} />
            ))}
            {extAsks.map((a) => <ExtAskRow key={a.id} a={a} primary={askCount === 1} onAct={extAct} now={now} />)}
            {missed.map((i) => (
              <div key={i.id} className="svc-ask">
                <span className="svc-ask-icon gray"><Icon.Clock size={15} /></span>
                <div className="svc-ask-text">
                  <b>{i.state === 'expired' ? t('bots.homeTab.expiredTitle') : t('bots.homeTab.failedTitle')}</b>
                  <small>{[saidTitle(i.said, bot.name) || RUN_KIND[i.kind] || i.kind, i.roomId ? roomTitle(i.roomId) : '', agoText(i.createdAt, now)].filter(Boolean).join(' · ')}</small>
                </div>
                <div className="svc-ask-btns"><RetryButton disabled={!!busy} onClick={() => retry(i)}>{t('home.svc.resend')}</RetryButton></div>
              </div>
            ))}
            {sug.rows}
            {(bot.memoryReview || bot.memoryLost) && (
              <div className="svc-ask">
                <span className="svc-ask-icon"><Icon.Doc size={15} /></span>
                <div className="svc-ask-text"><b>{t(bot.memoryReview ? 'bots.homeTab.memChanged' : 'bots.mem.lost')}</b>{bot.memoryChanged?.lines?.length > 0 && <UpkeepDiff u={bot.memoryChanged} />}</div>
                <div className="svc-ask-btns">
                  <button type="button" className={`btn sm${askCount === 1 && !memoryShown ? ' primary' : ''}`} disabled={!!busy} onClick={() => onTab('memory')}>{t('bots.homeTab.viewMemory')}</button>
                  {memoryShown && <button type="button" className={`btn sm${askCount === 1 ? ' primary' : ''}`} disabled={!!busy} onClick={memoryOk}>{t('bots.mem.ok')}</button>}
                </div>
              </div>
            )}
          </div></PressGuard>
        </Section>
      )}
      {doing > 0 && (
        <Section title={t('bots.homeTab.now')}>
          <div className="svc-card" {...liveGuard}>
            {live.map((r) => {
              const a = active.find((x) => x.runId === r.id);
              const waits = r.state === 'needs_owner' || a?.state === 'needs_owner';
              const ask = waits && runAsk(r, svc);
              return (
                <div key={r.id} className="svc-line">
                  <span className="svc-line-icon">{waits ? <Icon.Shield size={14} /> : <WorkSpin size="md" />}</span>
                  <div className="svc-line-text">
                    <b>{runTitle(r)}</b>
                    <small>{[bot.thisMac === false ? hostMac(bot) : '', waits ? t('bots.homeTab.waitOwner') : a?.step || t('bots.head.working'), now - Date.parse(r.startedAt || '') >= 1000 ? t('bots.homeTab.took', { took: took(now - Date.parse(r.startedAt)) }) : '', r.roomId ? t('bots.homeTab.resultTo', { room: roomTitle(r.roomId) }) : ''].filter(Boolean).join(' · ')}</small>
                  </div>
                  {ask && <button type="button" className="btn sm" onClick={() => svc.openAsk(ask)}>{t('ai.permit.view')}</button>}
                  {r.roomId && r.cardMessageId && <button type="button" className="btn sm" onClick={() => onOpenRoom(r.roomId, r.cardMessageId)}><Icon.Out size={12} />{t('bots.homeTab.open')}</button>}
                  {a && <button type="button" className="btn sm" disabled={!!busy} onClick={() => stop(r)}>{t('bots.homeTab.stop')}</button>}
                </div>
              );
            })}
            <GithubWaiting waiting={ghWait} now={now} />
            {waiting.map((r) => {
              const i = (inbox || []).find((x) => x.runId === r.id);
              const here = bot.thisMac !== false;
              const queued = svcQueued(bot, { ahead: live.length > 0 || waiting.indexOf(r) > 0, active: svc.active });
              return (
                <div key={r.id} className="svc-line">
                  <span className="svc-line-icon gray"><Icon.Clock size={14} /></span>
                  <div className="svc-line-text">
                    <b>{runTitle(r)}</b>
                    <small>{svcWaitText({ queued, here, until: i?.expiresAt ? whenText(i.expiresAt, now) : '' })}</small>
                  </div>
                  {(queued || !here) && <span className="svc-chip">{t(queued ? 'bots.homeTab.chipQueued' : 'bots.homeTab.chipMac')}</span>}
                </div>
              );
            })}
          </div>
        </Section>
      )}
      {ended.length > 0 && (
        <Section title={t('bots.homeTab.results')} aside={<>{all && <span className="svc-mut">{usage.text}</span>}{ended.length > 4 && <button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? t('bots.homeTab.fold') : t('bots.homeTab.showAll')}</button>}</>}>
          <div className="svc-card">
            {(all ? ended : ended.slice(0, 4)).map((r) => (
              <React.Fragment key={r.id}>
              <div className={`svc-res${r.state === 'failed' ? ' failed' : ''}`}>
                <button type="button" className="svc-res-main" aria-expanded={openRun === r.id} onClick={() => toggleRun(r)}>
                  <b>{runTitle(r)}</b>
                  {/* 펼치면 아래에 답 전체가 나오니 첫 문장은 감춰요 */}
                  {(openRun !== r.id || ['failed', 'cancelled'].includes(r.state)) && <small>{r.state === 'failed' ? <><em>{t('bots.homeTab.result.failed')}</em> · {runWhy(r) || failText(r.error || 'run_error')}</> : r.state === 'cancelled' ? stopText(r.error) || t('bots.homeTab.result.cancelled') : runAnswer(r) || t('bots.homeTab.noSummary')}</small>}
                </button>
                {/* 접힌 줄에는 바로 열 PR 만. 펼치면 아래에 까닭·브랜치·바뀐 파일까지 나와요 */}
                {openRun !== r.id && <OutputChips chips={runOutput(r).chips.filter((x) => x.url)} />}
                <span className="svc-res-at">{[r.roomId ? roomTitle(r.roomId) : '', agoText(r.endedAt || r.createdAt, now)].filter(Boolean).join(' · ')}</span>
                {/* 실패한 그 일을 그대로 다시(MA6a-01). 멈춘 것은 펼쳤을 때만 보여요 */}
                {onRetryRun && canRetryRun(r) && (r.state === 'failed' || openRun === r.id) && <RetryButton aria-disabled={retryWhy ? true : undefined} title={retryWhy || undefined} onClick={() => onRetryRun(r)}>{t('ai.chat.retry')}</RetryButton>}
              </div>
              {r.extReply && (
                <div className={`svc-run-ext ${r.extReply}`}>
                  {r.ext?.url ? <a href={r.ext.url} target="_blank" rel="noreferrer">{extReplyText(r)} <Icon.Out size={11} /></a> : <span>{extReplyText(r)}</span>}
                  {r.extReply === 'failed' && bot.thisMac !== false && <RetryButton disabled={!!busy} onClick={() => resend(r)}>{t('home.svc.resend')}</RetryButton>}
                </div>
              )}
              {openRun === r.id && <RunDetail bot={bot} svc={svc} r={r} replied={!!extReplyText(r)} onOpenRoom={onOpenRoom} onTab={onTab} onToast={onToast} />}
              </React.Fragment>
            ))}
          </div>
        </Section>
      )}
      {failed.triggers && !failed.runs && <ErrorLine text={t('bots.homeTab.autoFailed')} onRetry={() => svc.loadBot(bot.id)} />}
      {triggers.length > 0 && (
        <Section title={t('bots.homeTab.itself')} aside={<button type="button" className="link-btn" onClick={() => onTab('triggers')}>{t('bots.homeTab.editAuto')} <Icon.Right size={11} /></button>}>
          <div className="svc-card" {...triggerGuard}>
            {triggers.map((trg) => {
              const on = trg.state === 'on';
              const what = firstLine(trg.instructions, 60) || (trg.action === 'raw' ? t('bots.homeTab.jobAsIs') : t('bots.homeTab.jobDefault'));
              const next = trg.broken ? t('bots.homeTab.brokenTime') : hookWaitText(trg, connected[trg.hook?.preset]) || (!on ? t(PAUSED_WHY[trg.pausedBy] || 'bots.homeTab.off') : trg.nextAt ? t('bots.homeTab.next', { when: whenText(trg.nextAt, now) }) : '');
              const where = trg.targetRoom ? roomTitle(trg.targetRoom) : '';
              return (
                <div key={trg.id} className={`svc-line trig${on ? '' : ' off'}`}>
                  <TriggerIcon kind={trg.kind} />
                  <button type="button" className="svc-line-text as-btn" onClick={() => onTab('triggers', { trigger: trg.id })}>
                    <b>{triggerTitle(trg, bot.name)} · {what}</b>
                    <small>{next && where ? t('bots.homeTab.arrow', { next, room: where }) : where ? t('bots.homeTab.toRoom', { room: where }) : next || t('bots.homeTab.hereOnly')}</small>
                  </button>
                  <Toggle checked={on} label={`${triggerTitle(trg, bot.name)} · ${what}`} disabled={!!busy || (!on && (bot.state === 'paused' || trg.broken))} onChange={() => toggle(trg)} />
                </div>
              );
            })}
          </div>
        </Section>
      )}
      {svc.runs[bot.id] === undefined && !failed.runs && <div className="svc-loading" role="status"><LoadingText text={t('common.loading')} /></div>}
    </div>
  );
}
