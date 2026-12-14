import React, { useEffect, useRef, useState } from 'react';
import { Icon, LoadingText } from '../ui.jsx';
import { ExtAskRow, SvcRoomChip, TriggerIcon, useBusy } from './ServiceBotParts.jsx';
import { ORIGIN_TAG, RUN_KIND, extActNotice, svcRunBlock, agoText, askKindName, askWhereText, firstLine, lastRunOf, nextText, took, triggerTitle, weekUsage } from '../lib/serviceBots.js';
import { EXT_ACT_DONE, extActLoop, extReplyText, failText, upkeepLine } from '../lib/svcText.js';
import { GithubWaiting, useGithubBot } from './ServiceBotGithub.jsx';
import { useProviderBot } from './ServiceBotGitlab.jsx';
import { AutoRunDetail, useSuggestions } from './ServiceBotAuto.jsx';
import { plainTriggers } from '../../core/serviceBotAuto.mjs';
import { extLabelText, runLogSteps } from '../../core/serviceBotText.mjs';
import { useT } from '../lib/i18n.jsx';
import PullRefresh from './PullRefresh.jsx';

// 봇 자세히의 홈 탭(서비스 봇 설계안 7.3.1): 위에서 아래로 내 확인 필요 → 진행 중 → 기다리는 중 → 트리거 + 맨 아래 최근 끝난 실행.
// 확인 필요는 이 Mac 실행기가 기다리는 승인(기한 없음)과, 실행하지 못하고 만료된 요청([다시 보내기]), 기억 확인 필요, 둘러보기 제안([넘기기]·[시키기], PR 13)이에요.
// 둘러보기·기억 정리 트리거는 트리거 묶음에 넣지 않고(설정 탭 "자동"), 실행은 최근 끝난 실행에 보여요(펼치면 제안·바뀐 곳·[되돌리기]).

const LIVE = ['running', 'needs_owner'];

function Section({ title, count, tone = '', aside = null, children }) {
  return (
    <section className="svc-sec">
      <div className={`svc-sec-h${tone ? ` ${tone}` : ''}`}><h3>{title}</h3>{count > 0 && <span className="svc-n">{count}</span>}{aside && <span className="svc-sec-aside">{aside}</span>}</div>
      {children}
    </section>
  );
}

export default function ServiceBotHome({ bot, svc, roomTitle, onTab, onOpenRoom, onToast, now, user, pull = null, onRetryRun = null }) {
  const { t } = useT();
  // GitHub PR 이 기다리는 까닭(CI·리뷰·충돌, 서버 svc_gh_pr_state): 이 봇이 일한 PR 가운데 열린 것
  const gh = useGithubBot(bot, user?.features?.svcBotConnectors === true);
  // GitLab MR 도 같은 까닭(파이프라인·리뷰어·충돌, 서버 svc_gh_pr_state 를 같이 씀, PR 10)
  const glBot = useProviderBot('gitlab', bot, user?.features?.svcBotConnectors === true);
  const ghWait = [...(gh.data?.waiting || []), ...(glBot.data?.waiting || [])];
  const [inbox, setInbox] = useState(null);
  const [all, setAll] = useState(false);
  const [busy, run] = useBusy();
  const [openRun, setOpenRun] = useState(null);
  const [runLog, setRunLog] = useState(undefined); // 이 Mac 의 실행 기록(단계). null: 없음
  const logRequest = useRef(0);
  const toggleRun = (r) => {
    const request = ++logRequest.current;
    if (openRun === r.id) { setOpenRun(null); return; }
    setOpenRun(r.id);
    setRunLog(undefined);
    const receive = (log) => { if (request === logRequest.current) setRunLog(log || null); };
    if (bot.thisMac !== false) window.room.svcBotRunLog(bot.id, r.id).then(receive, () => receive(null));
  };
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
    return window.room.svcBotInbox(bot.id).then((items) => { if (n === inboxRead.current) setInbox(items); }, () => { if (n === inboxRead.current) setInbox([]); });
  };
  const runChanges = runs.map((r) => `${r.id}:${r.state}`).join(',');
  useEffect(() => { setInbox(null); }, [bot.id]); // 다른 봇으로 옮기면 앞 봇의 목록을 보이지 않아요
  useEffect(() => { void loadInbox(); }, [bot.id, runChanges]); // eslint-disable-line react-hooks/exhaustive-deps

  const live = runs.filter((r) => LIVE.includes(r.state));
  const waiting = runs.filter((r) => r.state === 'waiting_mac');
  const missed = (inbox || []).filter((i) => ['expired', 'failed'].includes(i.state));
  const ended = runs.filter((r) => ['done', 'failed', 'cancelled'].includes(r.state));
  const lastFailedId = ended[0]?.state === 'failed' ? ended[0].id : null; // [다시 시도]는 가장 최근 실행이 실패했을 때 그 줄에만
  const retryWhy = svcRunBlock(bot);
  const usage = weekUsage(runs, now);
  const trigName = (id) => {
    const trg = allTriggers.find((x) => x.id === id);
    return trg ? triggerTitle(trg, bot.name) : '';
  };
  const runTitle = (r) => {
    const s = r.summary;
    const where = r.kind === 'ext' ? extLabelText(r.ext, t) : '';
    if (r.kind === 'chat' && s?.ask) return `${RUN_KIND.chat} · ${firstLine(s.ask, 30)}`;
    if (where) return [where, s?.text ? firstLine(s.text, 30) : ''].filter(Boolean).join(' · ');
    if (r.kind === 'upkeep') return [RUN_KIND.upkeep, upkeepLine(r)].filter(Boolean).join(' · ');
    if (r.kind === 'lookaround') return [RUN_KIND.lookaround, s?.look?.suggestions?.length ? t('bots.look.suggestions', { n: s.look.suggestions.length }) : s?.text ? firstLine(s.text, 34) : ''].filter(Boolean).join(' · ');
    return [trigName(r.triggerId) || RUN_KIND[r.kind] || r.kind, s?.text ? firstLine(s.text, 34) : ''].filter(Boolean).join(' · ');
  };
  const reply = (a, answer) => run(`ask:${a.id}`, async () => {
    try {
      const ok = await window.room.svcBotApprove(a.id, answer);
      if (!ok) onToast(t('bots.homeTab.alreadyHandled'));
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const toggle = (t) => run(`trig:${t.id}`, async () => {
    try {
      await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${t.id}`, { state: t.state === 'on' ? 'paused' : 'on' });
      await svc.loadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const retry = (i) => run(`retry:${i.id}`, async () => {
    try {
      if (['mention', 'chat', 'manual'].includes(i.kind) && !await svc.approveService(bot.id, i.roomId)) return;
      await window.room.svcBotRetry(i.id); await Promise.all([loadInbox(), svc.loadBot(bot.id)]); onToast(t('home.svc.resent')); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const stop = (r) => run(`stop:${r.id}`, async () => {
    try {
      const ok = await window.room.svcBotCancel(r.id);
      if (!ok) onToast(t('bots.homeTab.notHere'));
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const extAct = async (a, action) => {
    try {
      const result = await svc.actExtAsk(a, action);
      const n = extActNotice({ ask: a, action, result, texts: { loop: extActLoop(), done: EXT_ACT_DONE }, undo: async (botId, entry) => { try { await svc.unallowExt(botId, entry); onToast(t('bots.homeTab.allowRemoved')); } catch (e) { onToast(e.message, null, 'error'); } } });
      onToast(n.text, null, 'info', n.action);
    } catch (e) { onToast(e.message, null, 'error'); }
  };
  // 원본에 [다시 보내기](이 Mac 의 실행 기록으로)
  const resend = (r) => run(`resend:${r.id}`, async () => {
    try { await window.room.svcBotResendReply(bot.id, r.id); onToast(t('bots.homeTab.replyResent', { where: extLabelText(r.ext, t) || t('bots.ext.original') })); await svc.loadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const askCount = asks.length + extAsks.length + missed.length + (bot.memoryReview ? 1 : 0) + sug.count;
  const nothing = !askCount && !live.length && !waiting.length && !ghWait.length && !triggers.length && !ended.length;
  return (
    <div className="svc-scroll">
      {pull && <PullRefresh pull={pull} />}
      {nothing && (
        <div className="svc-home-empty">
          <Icon.Sparkle size={18} />
          <p>{t('bots.homeTab.emptyHint')}</p>
          <button type="button" className="btn primary sm" onClick={() => onTab('chat')}>{t('bots.homeTab.openChat')}</button>
        </div>
      )}
      {askCount > 0 && (
        <Section title={t('home.svc.needMe')} count={askCount} tone="warn" aside={t('bots.homeTab.askAside')}>
          <div className="svc-card warn">
            {asks.map((a) => (
              <div key={a.id} className="svc-ask">
                <span className="svc-ask-icon"><Icon.Shield size={15} /></span>
                <div className="svc-ask-text">
                  <b>{askKindName(a)}</b>
                  <small>{[askWhereText(a, roomTitle), firstLine(a.reason, 80), agoText(a.createdAt, now)].filter(Boolean).join(' · ')}</small>
                </div>
                <div className="svc-ask-btns">
                  <button type="button" className="btn sm" disabled={!!busy} onClick={() => reply(a, 'deny')}>{t('bots.homeTab.deny')}</button>
                  <button type="button" className={askCount === 1 ? 'btn sm primary' : 'btn sm'} disabled={!!busy || !Number.isSafeInteger(a.approvalId)} onClick={() => reply(a, 'once')}>{t('bots.homeTab.allow')}</button>
                </div>
              </div>
            ))}
            {extAsks.map((a) => <ExtAskRow key={a.id} a={a} primary={askCount === 1} onAct={extAct} now={now} />)}
            {missed.map((i) => (
              <div key={i.id} className="svc-ask">
                <span className="svc-ask-icon gray"><Icon.Clock size={15} /></span>
                <div className="svc-ask-text">
                  <b>{i.state === 'expired' ? t('bots.homeTab.expiredTitle') : t('bots.homeTab.failedTitle')}</b>
                  <small>{[RUN_KIND[i.kind] || i.kind, i.roomId ? roomTitle(i.roomId) : '', agoText(i.createdAt, now), t('bots.homeTab.resendWindow')].filter(Boolean).join(' · ')}</small>
                </div>
                <div className="svc-ask-btns"><button type="button" className="btn sm" disabled={!!busy} onClick={() => retry(i)}><Icon.Refresh size={12} />{t('home.svc.resend')}</button></div>
              </div>
            ))}
            {sug.rows}
            {bot.memoryReview && (
              <div className="svc-ask">
                <span className="svc-ask-icon"><Icon.Doc size={15} /></span>
                <div className="svc-ask-text"><b>{t('bots.homeTab.memChanged')}</b><small>{t('bots.homeTab.memCheck')}</small></div>
                <div className="svc-ask-btns"><button type="button" className="btn sm" onClick={() => onTab('memory')}>{t('bots.homeTab.viewMemory')}</button></div>
              </div>
            )}
          </div>
        </Section>
      )}
      {live.length > 0 && (
        <Section title={t('bots.homeTab.section.live')} count={live.length}>
          <div className="svc-card">
            {live.map((r) => {
              const a = active.find((x) => x.runId === r.id);
              return (
                <div key={r.id} className="svc-line">
                  <span className="svc-line-icon">{r.state === 'needs_owner' ? <Icon.Shield size={14} /> : <i className="spin" aria-hidden="true" />}</span>
                  <div className="svc-line-text">
                    <b>{runTitle(r)}</b>
                    <small>{[r.state === 'needs_owner' ? t('bots.homeTab.waitOwner') : a?.step || t('bots.head.working'), r.startedAt ? t('bots.homeTab.took', { took: took(now - Date.parse(r.startedAt)) }) : '', r.roomId ? t('bots.homeTab.resultTo', { room: roomTitle(r.roomId) }) : ''].filter(Boolean).join(' · ')}</small>
                  </div>
                  {r.roomId && r.cardMessageId && <button type="button" className="btn sm" onClick={() => onOpenRoom(r.roomId, r.cardMessageId)}><Icon.Out size={12} />{t('bots.homeTab.open')}</button>}
                  {a && <button type="button" className="btn sm" disabled={!!busy} onClick={() => stop(r)}><Icon.Pause size={12} />{t('bots.homeTab.stop')}</button>}
                </div>
              );
            })}
          </div>
        </Section>
      )}
      {(waiting.length > 0 || ghWait.length > 0) && (
        <Section title={t('bots.homeTab.section.waiting')} count={waiting.length + ghWait.length}>
          <div className="svc-card">
            <GithubWaiting waiting={ghWait} now={now} />
            {waiting.map((r) => {
              const i = (inbox || []).find((x) => x.runId === r.id);
              const queued = live.length > 0 || waiting.indexOf(r) > 0;
              return (
                <div key={r.id} className="svc-line">
                  <span className="svc-line-icon gray"><Icon.Clock size={14} /></span>
                  <div className="svc-line-text">
                    <b>{runTitle(r)}</b>
                    <small>{queued ? t('bots.homeTab.queued') : t(bot.thisMac === false ? 'bots.homeTab.waitHost' : 'bots.homeTab.waitMac', { when: i?.expiresAt ? nextText(i.expiresAt, now) : '' })}</small>
                  </div>
                  <span className="svc-chip">{queued ? t('bots.homeTab.chipQueued') : t('bots.homeTab.chipMac')}</span>
                </div>
              );
            })}
          </div>
        </Section>
      )}
      {triggers.length > 0 && (
        <Section title={t('bots.homeTab.section.triggers')} count={triggers.length} aside={<button type="button" className="link-btn" onClick={() => onTab('triggers')}>{t('bots.homeTab.editInTab')} <Icon.Right size={11} /></button>}>
          <div className="svc-card">
            {triggers.map((trg) => {
              const last = lastRunOf(trg.id, runs);
              const on = trg.state === 'on';
              return (
                <div key={trg.id} className="svc-line trig">
                  <i className={`svc-onoff${on ? ' on' : ''}`} role="img" aria-label={on ? t('bots.homeTab.on') : t('bots.paused')} />
                  <TriggerIcon kind={trg.kind} />
                  <button type="button" className="svc-line-text as-btn" onClick={() => onTab('triggers', { trigger: trg.id })}>
                    <b>
                      {triggerTitle(trg, bot.name)}{trg.instructions ? ` ${firstLine(trg.instructions, 24)}` : ''}
                      {trg.targetRoom && <> <Icon.Right size={11} /> <SvcRoomChip id={trg.targetRoom} title={roomTitle(trg.targetRoom)} /></>}
                      {!on && ORIGIN_TAG[trg.origin] && <span className="svc-chip">{ORIGIN_TAG[trg.origin]}</span>}
                    </b>
                    <small>{on && trg.nextAt ? t('bots.homeTab.next', { when: nextText(trg.nextAt, now) }) : last ? t('bots.homeTab.last', { ago: agoText(last.endedAt || last.createdAt, now), result: (last.state === 'done' ? t('bots.homeTab.result.done') : last.state === 'failed' ? t('bots.homeTab.result.failed') : last.state === 'cancelled' ? t('bots.homeTab.result.cancelled') : t('bots.homeTab.section.live')) }) : t('bots.homeTab.never')}</small>
                  </button>
                  {on
                    ? <button type="button" className="btn sm" disabled={!!busy} onClick={() => toggle(trg)}><Icon.Power size={12} />{t('bots.homeTab.turnOff')}</button>
                    : <button type="button" className="btn sm primary" disabled={!!busy || bot.state === 'paused'} title={bot.state === 'paused' ? t('bots.homeTab.needBotOn') : undefined} onClick={() => toggle(trg)}><Icon.Play size={12} />{t('bots.homeTab.turnOn')}</button>}
                </div>
              );
            })}
          </div>
        </Section>
      )}
      {ended.length > 0 && (
        <Section title={t('bots.homeTab.section.recent')} aside={<><span className="svc-mut">{usage.text}</span>{ended.length > 5 && <button type="button" className="btn sm" onClick={() => setAll(!all)}>{all ? t('bots.homeTab.fold') : t('bots.homeTab.showAll')}</button>}</>}>
          <div className="svc-card">
            {(all ? ended : ended.slice(0, 5)).map((r) => (
              <React.Fragment key={r.id}>
              <button type="button" className="svc-run as-btn" aria-expanded={openRun === r.id} onClick={() => toggleRun(r)}>
                <span className={`svc-run-st ${r.state}`}>{r.state === 'done' ? <><Icon.Check size={11} />{t('bots.homeTab.chip.done')}</> : r.state === 'failed' ? <><Icon.Close size={11} />{t('bots.homeTab.result.failed')}</> : <><Icon.Pause size={11} />{t('bots.homeTab.result.cancelled')}</>}</span>
                <b className="svc-run-title">{runTitle(r)}</b>
                <small className="svc-run-where">{[r.roomId ? roomTitle(r.roomId) : r.kind === 'chat' ? RUN_KIND.chat : t('bots.homeTab.botScreen'), r.state !== 'failed' && r.error === 'missed' ? failText(r.error) : '', agoText(r.endedAt || r.createdAt, now)].filter(Boolean).join(' · ')}</small>
                <small className="svc-run-took">{r.usage?.ms ? took(r.usage.ms) : ''}</small>
              </button>
              {/* 실패한 실행: 까닭 한 줄 + [다시 시도](지금 실행과 같은 길, 권한·승인 그대로, U-054). 맨 위의 실패 줄에만. */}
              {r.state === 'failed' && (
                <div className="svc-run-fail" role="note">
                  <Icon.Info size={12} /><span>{failText(r.error || 'run_error')}</span>
                  {r.id === lastFailedId && onRetryRun && <button type="button" className="btn sm" aria-disabled={retryWhy ? true : undefined} title={retryWhy || undefined} onClick={() => onRetryRun()}><Icon.Refresh size={12} />{t('common.retry')}</button>}
                </div>
              )}
              {r.extReply && (
                <div className={`svc-run-ext ${r.extReply}`}>
                  {r.ext?.url ? <a href={r.ext.url} target="_blank" rel="noreferrer">{extReplyText(r)} <Icon.Out size={11} /></a> : <span>{extReplyText(r)}</span>}
                  {r.extReply === 'failed' && <button type="button" className="btn sm" disabled={!!busy || bot.thisMac === false} title={bot.thisMac === false ? t('bots.homeTab.resendFromRunner') : undefined} onClick={() => resend(r)}><Icon.Refresh size={12} />{t('home.svc.resend')}</button>}
                </div>
              )}
              {openRun === r.id && (
                <div className="svc-run-detail">
                  {r.roomId && r.summary?.resultMessageId && <button type="button" className="link-btn" onClick={() => onOpenRoom(r.roomId, r.summary.resultMessageId)}>{t('bots.homeTab.viewPosted')} <Icon.Out size={12} /></button>}
                  {r.summary?.text ? <p>{r.summary.text}</p> : <p className="svc-mut">{t('bots.homeTab.noSummary')}</p>}
                  {['lookaround', 'upkeep'].includes(r.kind) && <AutoRunDetail bot={bot} svc={svc} r={r} onToast={onToast} />}
                  {runLog?.steps?.length > 0 && <ol>{runLogSteps(runLog.steps, t).map((st, i) => <li key={i}>{st}</li>)}</ol>}
                  {runLog === null && bot.thisMac !== false && <small className="svc-mut">{t('bots.homeTab.noLog')}</small>}
                  {bot.thisMac === false && <small className="svc-mut">{t('bots.homeTab.logHost')}</small>}
                </div>
              )}
              </React.Fragment>
            ))}
          </div>
        </Section>
      )}
      {svc.runs[bot.id] === undefined && <div className="svc-loading" role="status"><LoadingText text={t('common.loading')} /></div>}
    </div>
  );
}
