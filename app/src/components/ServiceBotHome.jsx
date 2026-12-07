import React, { useEffect, useRef, useState } from 'react';
import { Icon, LoadingText } from '../ui.jsx';
import { ExtAskRow, SvcRoomChip, TriggerIcon, useBusy } from './ServiceBotParts.jsx';
import { ORIGIN_TAG, extActNotice, agoText, askKindName, askWhereText, firstLine, lastRunOf, nextText, took, triggerTitle, weekUsage } from '../lib/serviceBots.js';
import { EXT_ACT_DONE, EXT_ACT_LOOP, extReplyText, failText } from '../../core/serviceBotText.mjs';
import { GithubWaiting, useGithubBot } from './ServiceBotGithub.jsx';
import { useProviderBot } from './ServiceBotGitlab.jsx';
import { AutoRunDetail, useSuggestions } from './ServiceBotAuto.jsx';
import { plainTriggers, upkeepLine } from '../../core/serviceBotAuto.mjs';

// 봇 자세히의 홈 탭(서비스 봇 설계안 7.3.1): 위에서 아래로 내 확인 필요 → 진행 중 → 기다리는 중 → 트리거 + 맨 아래 최근 끝난 실행.
// 확인 필요는 이 Mac 실행기가 기다리는 승인(기한 없음)과, 실행하지 못하고 만료된 요청([다시 보내기]), 기억 확인 필요, 둘러보기 제안([넘기기]·[시키기], PR 13)이에요.
// 둘러보기·기억 정리 트리거는 트리거 묶음에 넣지 않고(설정 탭 "자동"), 실행은 최근 끝난 실행에 보여요(펼치면 제안·바뀐 곳·[되돌리기]).

const RUN_KIND = { mention: '멘션', webhook: '웹훅', schedule: '예약', chat: '봇 대화', manual: '지금 실행', ext: '외부 요청', lookaround: '둘러보기', upkeep: '기억 정리' };
const LIVE = ['running', 'needs_owner'];

function Section({ title, count, tone = '', aside = null, children }) {
  return (
    <section className="svc-sec">
      <div className={`svc-sec-h${tone ? ` ${tone}` : ''}`}><h3>{title}</h3>{count > 0 && <span className="svc-n">{count}</span>}{aside && <span className="svc-sec-aside">{aside}</span>}</div>
      {children}
    </section>
  );
}

export default function ServiceBotHome({ bot, svc, roomTitle, onTab, onOpenRoom, onToast, now, user }) {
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
  const usage = weekUsage(runs, now);
  const trigName = (id) => {
    const t = allTriggers.find((x) => x.id === id);
    return t ? triggerTitle(t, bot.name) : '';
  };
  const runTitle = (r) => {
    const s = r.summary;
    if (r.kind === 'chat' && s?.ask) return `봇 대화 · ${firstLine(s.ask, 30)}`;
    if (r.kind === 'ext' && r.ext?.label) return [`${r.ext.label}`, s?.text ? firstLine(s.text, 30) : ''].filter(Boolean).join(' · ');
    if (r.kind === 'upkeep') return ['기억 정리', upkeepLine(r)].filter(Boolean).join(' · ');
    if (r.kind === 'lookaround') return ['둘러보기', s?.look?.suggestions?.length ? `제안 ${s.look.suggestions.length}개` : s?.text ? firstLine(s.text, 34) : ''].filter(Boolean).join(' · ');
    return [trigName(r.triggerId) || RUN_KIND[r.kind] || r.kind, s?.text ? firstLine(s.text, 34) : ''].filter(Boolean).join(' · ');
  };
  const reply = (a, answer) => run(`ask:${a.id}`, async () => {
    try {
      const ok = await window.room.svcBotApprove(a.id, answer);
      if (!ok) onToast('이미 끝난 확인이에요.');
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const toggle = (t) => run(`trig:${t.id}`, async () => {
    try {
      await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${t.id}`, { state: t.state === 'on' ? 'paused' : 'on' });
      await svc.loadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const retry = (i) => run(`retry:${i.id}`, async () => {
    try { await window.room.svcBotRetry(i.id); await Promise.all([loadInbox(), svc.loadBot(bot.id)]); onToast('다시 보냈어요. 실행 Mac이 받으면 시작해요.'); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const stop = (r) => run(`stop:${r.id}`, async () => {
    try {
      const ok = await window.room.svcBotCancel(r.id);
      if (!ok) onToast('이 Mac에서 도는 실행이 아니에요. 실행 Mac에서 멈춰 주세요.');
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const extAct = async (a, action) => {
    try {
      const result = await svc.actExtAsk(a, action);
      const n = extActNotice({ ask: a, action, result, texts: { loop: EXT_ACT_LOOP, done: EXT_ACT_DONE }, undo: async (botId, entry) => { try { await svc.unallowExt(botId, entry); onToast('허용 목록에서 뺐어요.'); } catch (e) { onToast(e.message, null, 'error'); } } });
      onToast(n.text, null, 'info', n.action);
    } catch (e) { onToast(e.message, null, 'error'); }
  };
  // 원본에 [다시 보내기](이 Mac 의 실행 기록으로)
  const resend = (r) => run(`resend:${r.id}`, async () => {
    try { await window.room.svcBotResendReply(bot.id, r.id); onToast(`${r.ext?.label || '원본'}에 다시 보냈어요.`); await svc.loadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const askCount = asks.length + extAsks.length + missed.length + (bot.memoryReview ? 1 : 0) + sug.count;
  const nothing = !askCount && !live.length && !waiting.length && !ghWait.length && !triggers.length && !ended.length;
  return (
    <div className="svc-scroll">
      {nothing && (
        <div className="svc-home-empty">
          <Icon.Sparkle size={18} />
          <p>아직 할 일이 없어요. 대화에서 ‘평일 9시에 어제 바뀐 것 요약해 줘’처럼 말해 보세요.</p>
          <button type="button" className="btn primary sm" onClick={() => onTab('chat')}>대화 열기</button>
        </div>
      )}
      {askCount > 0 && (
        <Section title="내 확인 필요" count={askCount} tone="warn" aside="답할 때까지 남아요">
          <div className="svc-card warn">
            {asks.map((a) => (
              <div key={a.id} className="svc-ask">
                <span className="svc-ask-icon"><Icon.Shield size={15} /></span>
                <div className="svc-ask-text">
                  <b>{askKindName(a)}</b>
                  <small>{[askWhereText(a, roomTitle), firstLine(a.reason, 80), agoText(a.createdAt, now)].filter(Boolean).join(' · ')}</small>
                </div>
                <div className="svc-ask-btns">
                  <button type="button" className="btn sm" disabled={!!busy} onClick={() => reply(a, 'deny')}>거절</button>
                  <button type="button" className="btn sm primary" disabled={!!busy || !Number.isSafeInteger(a.approvalId)} onClick={() => reply(a, 'once')}>허용</button>
                </div>
              </div>
            ))}
            {extAsks.map((a) => <ExtAskRow key={a.id} a={a} onAct={extAct} now={now} />)}
            {missed.map((i) => (
              <div key={i.id} className="svc-ask">
                <span className="svc-ask-icon gray"><Icon.Clock size={15} /></span>
                <div className="svc-ask-text">
                  <b>{i.state === 'expired' ? '주인 Mac이 꺼져 있어 실행하지 못했어요' : '실행하지 못한 요청이에요'}</b>
                  <small>{[RUN_KIND[i.kind] || i.kind, i.roomId ? roomTitle(i.roomId) : '', agoText(i.createdAt, now), '7일 동안 다시 보낼 수 있어요'].filter(Boolean).join(' · ')}</small>
                </div>
                <div className="svc-ask-btns"><button type="button" className="btn sm" disabled={!!busy} onClick={() => retry(i)}><Icon.Refresh size={12} />다시 보내기</button></div>
              </div>
            ))}
            {sug.rows}
            {bot.memoryReview && (
              <div className="svc-ask">
                <span className="svc-ask-icon"><Icon.Doc size={15} /></span>
                <div className="svc-ask-text"><b>다른 사람이 부른 실행 뒤 기억이 바뀌었어요</b><small>남의 글에서 온 내용이 없는지 확인해 주세요.</small></div>
                <div className="svc-ask-btns"><button type="button" className="btn sm" onClick={() => onTab('memory')}>기억 보기</button></div>
              </div>
            )}
          </div>
        </Section>
      )}
      {live.length > 0 && (
        <Section title="진행 중" count={live.length}>
          <div className="svc-card">
            {live.map((r) => {
              const a = active.find((x) => x.runId === r.id);
              return (
                <div key={r.id} className="svc-line">
                  <span className="svc-line-icon">{r.state === 'needs_owner' ? <Icon.Shield size={14} /> : <i className="spin" aria-hidden="true" />}</span>
                  <div className="svc-line-text">
                    <b>{runTitle(r)}</b>
                    <small>{[r.state === 'needs_owner' ? '주인의 확인을 기다려요' : a?.step || '일하는 중', r.startedAt ? `${took(now - Date.parse(r.startedAt))}째` : '', r.roomId ? `결과 → ${roomTitle(r.roomId)}` : ''].filter(Boolean).join(' · ')}</small>
                  </div>
                  {r.roomId && r.cardMessageId && <button type="button" className="btn sm" onClick={() => onOpenRoom(r.roomId, r.cardMessageId)}><Icon.Out size={12} />열기</button>}
                  {a && <button type="button" className="btn sm" disabled={!!busy} onClick={() => stop(r)}><Icon.Pause size={12} />멈추기</button>}
                </div>
              );
            })}
          </div>
        </Section>
      )}
      {(waiting.length > 0 || ghWait.length > 0) && (
        <Section title="기다리는 중" count={waiting.length + ghWait.length}>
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
                    <small>{queued ? '봇마다 한 번에 하나씩 해요 · 앞 실행이 끝나면 시작' : bot.thisMac === false ? `실행 Mac이 받길 기다려요${i?.expiresAt ? ` · ${nextText(i.expiresAt, now)}까지` : ''}` : `주인 Mac이 받으면 곧 시작해요${i?.expiresAt ? ` · ${nextText(i.expiresAt, now)}까지 기다려요` : ''}`}</small>
                  </div>
                  <span className="svc-chip">{queued ? '차례 대기' : 'Mac 대기'}</span>
                </div>
              );
            })}
          </div>
        </Section>
      )}
      {triggers.length > 0 && (
        <Section title="트리거" count={triggers.length} aside={<button type="button" className="link-btn" onClick={() => onTab('triggers')}>트리거 탭에서 수정 <Icon.Right size={11} /></button>}>
          <div className="svc-card">
            {triggers.map((t) => {
              const last = lastRunOf(t.id, runs);
              const on = t.state === 'on';
              return (
                <div key={t.id} className="svc-line trig">
                  <i className={`svc-onoff${on ? ' on' : ''}`} role="img" aria-label={on ? '켬' : '멈춤'} />
                  <TriggerIcon kind={t.kind} />
                  <button type="button" className="svc-line-text as-btn" onClick={() => onTab('triggers', { trigger: t.id })}>
                    <b>
                      {triggerTitle(t, bot.name)}{t.instructions ? ` ${firstLine(t.instructions, 24)}` : ''}
                      {t.targetRoom && <> <Icon.Right size={11} /> <SvcRoomChip id={t.targetRoom} title={roomTitle(t.targetRoom)} /></>}
                      {!on && ORIGIN_TAG[t.origin] && <span className="svc-chip">{ORIGIN_TAG[t.origin]}</span>}
                    </b>
                    <small>{on && t.nextAt ? `다음 ${nextText(t.nextAt, now)}` : last ? `마지막 ${agoText(last.endedAt || last.createdAt, now)} · ${last.state === 'done' ? '성공' : last.state === 'failed' ? '실패' : last.state === 'cancelled' ? '멈춤' : '진행 중'}` : '한 번도 돌지 않았어요'}</small>
                  </button>
                  {on
                    ? <button type="button" className="btn sm" disabled={!!busy} onClick={() => toggle(t)}><Icon.Pause size={12} />멈춤</button>
                    : <button type="button" className="btn sm primary" disabled={!!busy || bot.state === 'paused'} title={bot.state === 'paused' ? '봇을 다시 켜야 트리거가 돌아요' : undefined} onClick={() => toggle(t)}><Icon.Play size={12} />켜기</button>}
                </div>
              );
            })}
          </div>
        </Section>
      )}
      {ended.length > 0 && (
        <Section title="최근 끝난 실행" aside={<><span className="svc-mut">{usage.text}</span>{ended.length > 5 && <button type="button" className="btn sm" onClick={() => setAll(!all)}>{all ? '접기' : '모든 실행 보기'}</button>}</>}>
          <div className="svc-card">
            {(all ? ended : ended.slice(0, 5)).map((r) => (
              <React.Fragment key={r.id}>
              <button type="button" className="svc-run as-btn" aria-expanded={openRun === r.id} onClick={() => toggleRun(r)}>
                <span className={`svc-run-st ${r.state}`}>{r.state === 'done' ? <><Icon.Check size={11} />끝</> : r.state === 'failed' ? <><Icon.Close size={11} />실패</> : <><Icon.Pause size={11} />멈춤</>}</span>
                <b className="svc-run-title">{runTitle(r)}</b>
                <small className="svc-run-where">{[r.roomId ? roomTitle(r.roomId) : r.kind === 'chat' ? '봇 대화' : '봇 화면', (r.state === 'failed' || r.error === 'missed') && r.error ? failText(r.error) : '', agoText(r.endedAt || r.createdAt, now)].filter(Boolean).join(' · ')}</small>
                <small className="svc-run-took">{r.usage?.ms ? took(r.usage.ms) : ''}</small>
              </button>
              {r.extReply && (
                <div className={`svc-run-ext ${r.extReply}`}>
                  {r.ext?.url ? <a href={r.ext.url} target="_blank" rel="noreferrer">{extReplyText(r)} <Icon.Out size={11} /></a> : <span>{extReplyText(r)}</span>}
                  {r.extReply === 'failed' && <button type="button" className="btn sm" disabled={!!busy || bot.thisMac === false} title={bot.thisMac === false ? '실행한 Mac에서 다시 보내 주세요' : undefined} onClick={() => resend(r)}><Icon.Refresh size={12} />다시 보내기</button>}
                </div>
              )}
              {openRun === r.id && (
                <div className="svc-run-detail">
                  {r.roomId && r.summary?.resultMessageId && <button type="button" className="link-btn" onClick={() => onOpenRoom(r.roomId, r.summary.resultMessageId)}>게시된 메시지 보기 <Icon.Out size={12} /></button>}
                  {r.summary?.text ? <p>{r.summary.text}</p> : <p className="svc-mut">남은 요약이 없어요.</p>}
                  {['lookaround', 'upkeep'].includes(r.kind) && <AutoRunDetail bot={bot} svc={svc} r={r} onToast={onToast} />}
                  {runLog?.steps?.length > 0 && <ol>{runLog.steps.map((st, i) => <li key={i}>{st}</li>)}</ol>}
                  {runLog === null && bot.thisMac !== false && <small className="svc-mut">이 Mac에 남은 단계 기록이 없어요.</small>}
                  {bot.thisMac === false && <small className="svc-mut">단계 기록은 실행 Mac에만 남아요.</small>}
                </div>
              )}
              </React.Fragment>
            ))}
          </div>
        </Section>
      )}
      {svc.runs[bot.id] === undefined && <div className="svc-loading" role="status"><LoadingText /></div>}
    </div>
  );
}
