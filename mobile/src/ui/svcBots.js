// 폰의 서비스 봇 화면(SvcBots.jsx)이 쓰는 계산(React 없이, 시험: test/svc-bots.test.mjs). 값은 내 Mac 이 줄여 준 것(app/electron/remoteSvc.mjs)이에요.
// 상태·자동 실행 이름·실패 까닭은 Mac 서비스 봇 화면과 같은 함수(@app/lib/serviceBots.js·svcText.js)로 만들어 두 앱의 말이 같아요.
import { PAUSED_WHY, RUN_KIND, answerLine, botStatus, canRetryRun, firstLine, hookWaitText, lastFailed, postedOf, providerIcon, runAsk, runOutput, runWhy, saidTitle, tookShown, triggerTitle } from '@app/lib/serviceBots.js';
import { extAskTitle, extProviderName, extReplyText, extWho, failText, hostMac, stopText, svcQueued, svcWaitText, upkeepLine } from '@app/lib/svcText.js';
import { listTail, waitKind } from '@app/lib/soloList.js';
import { extLabelText, runCut, runSummaryView } from '@core/serviceBotText.mjs';
import { autoTrigger, lookCheckedText, openSuggestions, plainTriggers, upkeepRevertible } from '@core/serviceBotAuto.mjs';
import { t } from '@core/i18n/index.mjs';
import { answerLost, approvalQuestion } from './aiState.js';
import { askWhen, whenText } from '@app/lib/format.js';

export const LIVE = ['running', 'needs_owner', 'waiting_mac'];

/** 도는 걸음('@이름')을 보는 사람 언어로. 모르면 "일하는 중" */
export const stepText = (a) => (a?.step ? t('notes.svc.step', { step: a.step }) : '') || t('bots.status.working');
/** 끝난 실행의 글(보는 사람 언어로 다시 그림) */
export const runText = (r) => String(runSummaryView(r?.summary, t)?.text || '');
const failCode = (r) => r.summary?.error || r.error || 'run_error';
/** 보내지 못한 까닭: 같은 글로(일할 AI 가 없으면 Mac 과 같은 말. 고르는 단추는 그 줄에 따로, pickAi) */
export const sendFail = (e, text) => (e?.code === 'no_platform' ? failText(e.code) : text);
/** 일할 AI 를 정하지 않아 하지 못한 일이고 아직 정하지 않았는지(그 줄에 [일할 AI 정하기], Mac 봇 대화 FIX.platform 과 같음) */
export const needsAi = (code, bot) => code === 'no_platform' && !bot?.platform;
const failLine = (r) => runWhy(r) || failText(failCode(r));

/** 끝난 실행 한 줄(목록의 마지막 일) */
export function lastLine(r, bot = null) {
  if (!r) return '';
  if (r.state === 'failed') return failLine(r);
  if (r.state === 'cancelled') return stopText(r.error) || t('bots.svcChat.cancelled');
  if (r.kind === 'upkeep') return upkeepLine(r) || t('bots.homeTab.noSummary');
  if (r.summary?.look?.n) return t('bots.look.suggestions', { n: r.summary.look.n });
  return answerLine(runText(r), 120) || t('bots.homeTab.noSummary');
}

/** 상태 한 줄(봇 화면의 부제, Mac 봇 목록과 같은 말). asks: 이 폰이 아는 이 봇의 승인 요청 */
export function statusText(bot, asks = [], now = Date.now()) {
  if (!bot || bot.places === undefined) return '';
  return botStatus({ ...bot, places: { length: bot.places } }, {
    asks: asks.length + (bot.asks || 0), active: (bot.active || []).map((a) => ({ runId: a.runId, state: a.state })), runs: bot.live || [], unread: bot.unread, next: bot.next,
    lastFailed: failedNow(bot, now),
  }, now).text;
}
const failedNow = (bot, now) => lastFailed(bot, bot.last, now);

/**
 * 서비스 봇 탭의 숫자: Mac 막대 서비스 봇 배지(useServiceBots counts.asks)와 같게 봇의 승인 요청 + 기다리는 외부 요청(봇마다 ext).
 * asks: 이 폰이 아는 서비스 봇의 승인 요청, bots: 받은 봇 목록(받기 전이면 null). ext 를 보내지 않는 옛 Mac 이면 목록에 "승인 기다림"으로 보이는 줄로 세요.
 */
export function botWaitCount(bots, asks = []) {
  if (bots?.length && bots.every((b) => Number.isInteger(b.ext) && b.ext >= 0)) return asks.length + bots.reduce((n, b) => n + b.ext, 0);
  const known = new Set((bots || []).map((b) => b.id));
  return (bots || []).reduce((n, b) => {
    const mine = asks.filter((a) => a.svcBot?.botId === b.id);
    return n + (botRow(b, { asks: mine }).tail?.kind === 'wait' ? Math.max(1, mine.length + (b.asks || 0)) : 0);
  }, asks.filter((a) => !known.has(a.svcBot?.botId)).length);
}

/** 서비스 봇 탭의 점: Mac 막대처럼(useServiceBots counts.running) 일하는 중이거나 주인의 확인을 기다리는 실행이 있는 봇이 있으면 */
export const botsRunning = (bots) => (bots || []).some((b) => (b.active || []).length > 0 || (b.live || []).some((r) => ['running', 'needs_owner'].includes(r.state)));

/**
 * 목록 한 줄: { line 마지막 일이나 지금 하는 일, at 그때, tail 줄 끝 상태({ kind: 'wait'|'busy'|'failed'|'paused', text }) }.
 * still: Mac 이 꺼져 지금 상태를 몰라요(도는 표시·기다림을 빼고 마지막 일만)
 */
export function botRow(bot, { asks = [], still = false, now = Date.now() } = {}) {
  const active = still ? null : bot.active?.[0];
  const live = still ? [] : bot.live || [];
  const paused = bot.state === 'paused' ? { kind: 'paused', text: t('bots.status.paused') } : null;
  const held = live.some((r) => r.state === 'needs_owner');
  if (!still && (asks.length || held || active?.state === 'needs_owner' || bot.asks)) {
    // 무엇을 묻는지 모르면(다른 Mac 의 일, 폰 승인을 끈 Mac) 줄 끝의 "승인 기다림"을 되풀이하지 않고 어느 Mac 인지나 시킨 글을 보여요
    return { line: asks[0] ? approvalQuestion(asks[0]) : !held && active?.state !== 'needs_owner' ? t('mobile.svcBots.todo', { n: bot.asks }) : bot.thisMac === false ? hostMac({ hostName: bot.host }) : firstLine(active?.ask, 80) || saidTitle(active?.said, bot.name, 80), at: active?.startedAt || bot.last?.endedAt || null, tail: listTail({ wait: waitKind(asks[0]), now }) };
  }
  if (active || live.some((r) => r.state === 'running')) {
    const since = Date.parse(active?.startedAt || '') || 0;
    return { line: stepText(active), at: active?.startedAt || null, tail: listTail({ busy: true, since, now }) || { kind: 'busy', text: '' } };
  }
  if (live.length) return { line: svcWaitText({ here: bot.thisMac !== false }), at: null, tail: paused };
  if (bot.last) return { line: lastLine(bot.last, bot), at: bot.last.endedAt || bot.last.createdAt || null, tail: !still && failedNow(bot, now) ? listTail({ failed: true, now }) : paused };
  return { line: paused ? '' : statusText(bot, [], now), at: null, tail: paused };
}

/** 실행이 왜 시작됐는지(내가 시킨 일이 아닌 것): 자동 실행의 이름이나 종류 + 결과를 올린 채널 */
export function runCause(r, { triggers = [], botName = '', roomTitle = () => '', active = null } = {}) {
  const trig = triggers.find((x) => x.id === r.triggerId);
  const what = r.kind === 'ext' ? extLabelText(r.ext, t) || RUN_KIND.ext : r.kind === 'mention' ? saidTitle(r.summary?.said || active?.said || r.said, botName) || RUN_KIND.mention : (trig && triggerTitle(trig, botName)) || RUN_KIND[r.kind] || r.kind;
  return [what, r.roomId ? roomTitle(r.roomId) : ''].filter(Boolean).join(' · ');
}
export const causeIcon = (r) => (r.kind === 'manual' ? 'Play' : r.kind === 'mention' ? 'At' : r.kind === 'schedule' || r.kind === 'upkeep' || r.kind === 'lookaround' ? 'Clock' : 'Plug');

/**
 * 대화 한 칸으로 그릴 것: { id, mine 내가 시킨 글, cause·icon 스스로 시작한 까닭, live 도는 모습 { kind, text } | null, bad·gone 끝나지 못한 까닭, text 답, cut 앞부분만 담은 긴 답이면 보이는 글자 수, out 남긴 것 { note 올리지 못한 까닭 등, chips PR·브랜치·바뀐 파일 },
 *   look 둘러보기 { checked, items: [{ title, body, mark }] }, upkeep 바뀐 기억 { lines, added, removed, revert 되돌릴 수 있음, reverted }, did 한 일을 이 Mac 의 기록에서 읽을지, again [다시 하기], notes 답 아래 덧붙임 }
 * 답은 접지 않아요(Mac 과 같음). 한 일(did)만 한 줄로 접혀요
 * carded: 이 실행의 승인 카드가 대화 안 그 자리에 있어요(기다린다는 줄을 또 두지 않아요)
 * recent: 받은 실행(최근 것부터). 되돌릴 수 있는 기억 정리는 가장 최근에 바꾼 것 하나예요
 * need: 이 폰에서 답할 수 있는 자동 실행의 보내기 물음(기다리는 줄의 [보기]). autoAsks: 이 봇이 묻고 있는 것 [{ provider, roomId }]
 * asked: 실행 번호 → 이 폰에서 보낸 글(답이 오기 전까지는 실행 요약에 없어요)
 */
export function runItem(r, { bot = {}, active = [], triggers = [], asked = {}, roomTitle = () => '', ahead = false, latest = false, carded = false, autoAsks = [], recent = [], now = Date.now() } = {}) {
  const a = active.find((x) => x.runId === r.id);
  const mine = r.kind === 'chat' ? r.summary?.ask || asked[r.id] || a?.ask || r.ask || '' : '';
  const self = !['chat', 'manual'].includes(r.kind);
  const text = LIVE.includes(r.state) ? '' : r.kind === 'upkeep' ? upkeepLine(r) : runText(r);
  const state = (LIVE.includes(r.state) && a?.state) || r.state;
  const live = state === 'needs_owner' ? (carded ? null : { kind: 'wait', text: [t('bots.homeTab.waitOwner'), bot.thisMac === false ? hostMac({ hostName: bot.host }) : ''].filter(Boolean).join(' · ') })
    : state === 'running' ? { kind: 'busy', text: stepText(a) }
      : state === 'waiting_mac' ? { kind: 'queue', text: svcWaitText({ here: bot.thisMac !== false, queued: svcQueued(bot, { ahead }), until: r.until ? whenText(r.until, now) : '' }) } : null;
  const room = r.roomId && !self && r.state === 'done' ? roomTitle(r.roomId) : '';
  const reply = extReplyText(r); // 원본에 보낸 답(Mac 봇 홈과 같은 줄, 보내지 못했으면 [다시 보내기])
  const look = r.summary?.look?.suggestions?.length ? {
    checked: (r.summary.look.checked || []).map((x) => lookCheckedText(x, t)),
    items: r.summary.look.suggestions.map((s, i) => ({ title: s.title, body: s.body || '', mark: r.marks?.[`s${i}`] ? t(r.marks[`s${i}`] === 'asked' ? 'bots.svcAuto.markAsked' : 'bots.svcAuto.markSkipped') : '' })),
  } : null;
  const u = r.kind === 'upkeep' && r.state === 'done' && r.summary?.upkeep?.changed ? r.summary.upkeep : null;
  // 설정 제안: 새 Mac 은 제안마다 준 것(모두 카드로 내용을 보이고, Mac 에서만 되는 것은 켜는 단추만 없어요), 옛 Mac 은 수만
  const sets = Array.isArray(r.summary?.setups) ? r.summary.setups : null;
  const onMac = sets ? 0 : Number(r.summary?.setups) || 0;
  return {
    id: r.id, at: r.createdAt, endedAt: r.endedAt, mine, manual: r.kind === 'manual', cause: self ? runCause(r, { triggers, botName: bot.name, roomTitle, active: a }) : '', icon: causeIcon(r), live, need: live?.kind === 'wait' ? runAsk(r, { autoAsks }) : undefined,
    bad: r.state === 'failed' ? { text: failText(failCode(r)), why: runWhy(r), pickAi: needsAi(failCode(r), bot) } : null,
    gone: r.state === 'cancelled' ? stopText(r.error) || t('bots.svcChat.cancelled') : '',
    text: r.state === 'done' && !text && !r.summary?.look?.n && !r.summary?.setups ? t('bots.homeTab.noSummary') : text,
    took: r.startedAt && r.endedAt ? tookShown(Date.parse(r.endedAt) - Date.parse(r.startedAt)) : '',
    cut: runCut(r.summary),
    out: runOutput(r, { reply: !reply }),
    reply: reply ? { text: reply, state: r.extReply, url: /^https:\/\//.test(r.ext?.url || '') ? r.ext.url : '' } : null,
    posted: LIVE.includes(r.state) ? (r.roomId && r.cardMessageId ? { roomId: r.roomId, id: r.cardMessageId, live: true } : null) : postedOf(r) ? { roomId: r.roomId, id: postedOf(r) } : null, // 결과를 올린 채널 글(Mac 봇 홈 [채널에서 보기]·도는 일의 [열기])
    look,
    setups: sets?.length ? sets : null,
    upkeep: u ? { lines: u.lines || [], added: Number(u.added) || 0, removed: Number(u.removed) || 0, revert: upkeepRevertible(r, recent) && bot.thisMac !== false, reverted: r.marks?.reverted === true } : null,
    did: ['done', 'failed'].includes(r.state) && bot.thisMac !== false, // Mac 봇 홈의 "한 일"(시킨 일도, 실행 Mac 에만 기록이 있어요)
    again: latest && canRetryRun(r), // Mac 봇 대화처럼 마지막 일에만
    notes: [
      r.summary?.look?.n && !look ? t('mobile.svcBots.look', { n: r.summary.look.n }) : '', onMac ? t('mobile.svcBots.setups', { n: onMac }) : '',
      room && !postedOf(r) ? t('bots.svcChat.alsoPosted', { room }) : '', // 올린 글로 갈 수 있으면 같은 말을 누르는 줄로(posted)
    ].filter(Boolean),
    postedText: room ? t('bots.svcChat.alsoPosted', { room }) : t('bots.homeTab.viewPosted'),
  };
}

/** 자동 실행 시트의 줄(둘러보기·기억 정리는 설정 시트의 스위치라 빼요, Mac "스스로 하는 일"과 같음): { id, broken, title, job, when, off } */
export function triggerRows(triggers = [], botName = '', now = Date.now()) {
  return plainTriggers(triggers).map((x) => {
    const on = x.state === 'on';
    return {
      id: x.id, broken: !!x.broken, title: triggerTitle(x, botName), job: x.action === 'raw' ? t('bots.homeTab.jobAsIs') : firstLine(x.text, 80) || t('bots.homeTab.jobDefault'), off: !on,
      when: x.broken ? t('bots.homeTab.brokenTime') : !on ? t(PAUSED_WHY[x.pausedBy] || 'bots.homeTab.off') : x.nextAt ? t('bots.homeTab.next', { when: whenText(x.nextAt, now) }) : hookWaitText(x),
    };
  });
}

/**
 * "확인할 것" 시트의 줄(Mac 봇 홈의 "확인할 것"과 같은 묶음·같은 말. 승인 요청은 대화 안 카드라 빼요). todo: 내 Mac 이 준 것(remoteSvc.mjs todoOf)
 * → { key, icon, title, at, said 그 사람이 쓴 글, more 펼치면 보일 글들, notes, url, acts: [{ id, label, primary? } 또는 { id, again } 다시 보내기], diff? }
 * cut: 글이 길어 다 오지 않은 부탁은 폰에서 승인하지 않아요 · memoryRead: 기억 보기를 아는 Mac(옛 Mac 이면 [기억 보기] 없이)
 */
export function todoRows(todo, { botName = '', roomTitle = () => '', answers = true, now = Date.now(), suggestions = [], memoryRead = true } = {}) {
  if (!todo && !suggestions.length) return [];
  todo = todo || {}; // eslint-disable-line no-param-reassign -- 확인할 것을 주지 않아도 둘러보기 제안은 받은 실행에서 세요
  const asks = (todo.asks || []).map((a) => {
    const loop = a.reason === 'loop';
    const expired = a.state === 'expired';
    const unread = !a.preview && !a.blank;
    const names = a.files || [];
    const context = (a.context || []).map((c) => `${c.author}: ${c.text}`);
    const ready = !unread && !a.cut && !!a.mark && answers;
    const before = a.blank?.before;
    const said = a.preview || (before ? [before.author, before.text].filter(Boolean).join(': ') : '');
    return {
      key: a.id, kind: 'ext', ask: a, icon: providerIcon(a.provider), at: askWhen(a.createdAt, now), said,
      title: loop ? extAskTitle({ ...a, botName }) : [extWho(a.extUser), [extProviderName(a), extLabelText(a.ref, t)].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
      more: a.cut || unread ? [] : [...context, ...(a.preview && a.text ? [a.text] : [])],
      notes: [
        unread ? t('bots.ext.noText') : a.preview || names.length ? '' : t(a.blank.named ? 'bots.ext.nameOnly' : 'bots.ext.noWords'),
        names.length ? t('bots.ext.files', { names: names.join(', '), n: names.length + a.moreFiles, more: a.moreFiles }) : '',
        context.length ? t('bots.ext.reads', { n: context.length }) : '', a.missing ? t('bots.ext.beforeUnread') : '', loop ? t('home.svc.loopReason') : '', expired && !unread ? t('bots.ext.expired') : '',
        unread || ready ? '' : t('mobile.approvals.macNeeded'),
      ].filter(Boolean),
      url: /^https:\/\//.test(a.ref?.url || '') ? a.ref.url : '',
      acts: [{ id: 'ignore', label: t('home.svc.ignore') }, ...(!ready ? [] : expired ? [{ id: 'once', again: true }] : [{ id: 'once', label: t(loop ? 'home.svc.runLoop' : 'home.svc.runOnce'), primary: true }])],
    };
  });
  const missed = (todo.missed || []).map((i) => ({
    key: i.id, kind: 'missed', icon: 'Clock', at: askWhen(i.createdAt, now), title: t(i.state === 'expired' ? 'bots.homeTab.expiredTitle' : 'bots.homeTab.failedTitle'), said: '', more: [], url: '',
    notes: [[firstLine(i.ask, 80) || saidTitle(i.said, botName, 80) || RUN_KIND[i.kind] || i.kind, i.roomId ? roomTitle(i.roomId) : ''].filter(Boolean).join(' · ')],
    acts: [{ id: 'retry', again: true }],
  }));
  // 둘러보기 제안(Mac 봇 홈 useSuggestions): [넘기기]·[시키기]. suggestions: openSuggestions 의 것(폰이 받은 실행에서)
  const sug = suggestions.map((x) => ({
    key: `s:${x.runId}:${x.index}`, kind: 'sug', sug: x, icon: 'Sparkle', at: askWhen(x.at, now), title: x.title, said: x.body.split('\n')[0], more: x.body.includes('\n') ? [x.body] : [], url: '', notes: [],
    acts: [{ id: 'dismissed', label: t('bots.svcAuto.skip') }, { id: 'asked', label: t('bots.svcAuto.assign'), primary: true }],
  }));
  // 바뀐 기억·기억을 읽지 못함(Mac 봇 홈과 같은 한 줄): [기억 보기](폰에서 읽기만)와, 바뀐 줄을 다 본 것만 [괜찮아요]
  const m = todo.memory;
  const review = m && m.review !== false;
  const whole = answers && review && !!m?.mark && !m.cut;
  const memory = m ? [{
    key: 'memory', kind: 'memory', mark: m.mark, icon: 'Doc', at: '', title: t(review ? 'bots.homeTab.memChanged' : 'bots.mem.lost'), said: '', more: [], url: '', diff: review && m.lines?.length ? m : null,
    notes: whole || !review ? [] : [t('mobile.approvals.macNeeded')], acts: [...(memoryRead ? [{ id: 'memory', label: t('bots.homeTab.viewMemory'), primary: !whole }] : []), ...(whole ? [{ id: 'memoryOk', label: t('bots.mem.ok'), primary: true }] : [])],
  }] : [];
  return [...asks, ...missed, ...sug, ...memory];
}

/** 아직 답하지 않은 둘러보기 제안(Mac 봇 홈과 같은 규칙, core openSuggestions). runs: 받은 실행(오래된 것부터) */
export const botSuggestions = (runs, now = Date.now()) => openSuggestions([...(runs || [])].reverse(), { now });

/** 봇 설정 시트의 자동 실행 스위치(Mac 봇 홈 "스스로 하는 일"·설정 탭 "자동"과 같은 것): 둘러보기·기억 정리는 없으면 처음 켤 때 만들어요. 멈춘 봇에서도 켤 수 있어요(Mac 과 같음) */
export function autoRows(triggers = []) {
  const look = autoTrigger(triggers, 'lookaround'), up = autoTrigger(triggers, 'upkeep');
  return [
    { id: 'lookaround', which: look ? { triggerId: look.id } : { kind: 'lookaround' }, on: look?.state === 'on', title: t('bots.svcAuto.look'), sub: t('bots.svcAuto.lookSub') },
    { id: 'upkeep', which: up ? { triggerId: up.id } : { kind: 'upkeep' }, on: up?.state === 'on', title: t('bots.svcAuto.up'), sub: t('bots.svcAuto.upSub') },
  ];
}

/** 받은 쪽들을 번호로 합쳐 오래된 것부터(같은 번호는 나중에 받은 것) */
export function mergeRuns(...pages) {
  const by = new Map();
  for (const page of pages) for (const r of page || []) by.set(r.id, r);
  return [...by.values()].sort((a, b) => a.id - b.id);
}

// ---------- 보낸 글: { askId, text, at, after, runId?, failed?, code? }. 번호(askId)는 다시 보내도 그대로라 Mac 과 서버가 한 번만 받아요
// after: 보낼 때 알던 마지막 실행 번호. 답만 받지 못한 글이 실제로는 갔는지, 그 뒤에 생긴 같은 글의 실행으로 알아봐요

/** 화면에 그릴 보낸 글: 아직 실행 목록에 없는 것만. going: 지금 보내는 중인 번호들(앱을 껐다 켜면 비어 있어, 답을 받지 못한 것은 '보내지 못함'으로 돌아와요) */
export const pendingSends = (sends, runs, going) => (sends || []).filter((x) => !runs.some((r) => r.id === x.runId || r.askId === x.askId)).map((x) => ({ ...x, state: x.runId || x.known ? 'sent' : going.has(x.askId) && !x.failed ? 'sending' : 'failed' }));
/** 새로 보내는 글의 after */
export const lastRunId = (runs = [], sends = []) => Math.max(0, ...runs.map((r) => r.id), ...(sends || []).map((x) => x.runId || 0));
/**
 * 다시 받은 뒤(runs: 최근 한 쪽) 더 들고 있을 것: 실행이 목록에 있고 그 글도 함께 왔으면, 목록에서 밀려날 만큼 지난 실행이면 놓아요.
 * 실행에는 그 지시의 번호(askId)가 있어 답을 받지 못한 글도 번호로 맞춰요. 번호를 주지 않는 옛 서버의 실행은 그 뒤에 생긴 같은 글로 맞춰요
 */
export function keepSends(sends, runs, active) {
  const said = (r) => r.summary?.ask || r.ask || active.find((a) => a.runId === r.id)?.ask || '';
  const oldest = runs.length ? Math.min(...runs.map((r) => r.id)) : 0;
  const taken = new Set((sends || []).map((x) => x.runId).filter(Boolean));
  return (sends || []).map((x) => {
    const own = runs.find((y) => y.askId === x.askId);
    return own && !x.runId ? { askId: x.askId, text: x.text, at: x.at, runId: own.id } : x;
  }).filter((x) => {
    if (x.runId) {
      const r = runs.find((y) => y.id === x.runId);
      return r ? !said(r) : x.runId > oldest; // 막 멈춘 실행은 끝난 것으로 먼저 오고 글은 뒤에 와요. 그사이 시킨 글이 사라지지 않게 들고 있어요
    }
    if (x.known) return false;
    if (x.after === undefined || (x.failed && !answerLost(x))) return true; // Mac 이 거절한 글은 가지 않았어요
    const r = runs.filter((y) => !y.askId && y.id > x.after && y.kind === 'chat' && !taken.has(y.id) && said(y) === x.text).sort((a, b) => a.id - b.id)[0];
    if (r) taken.add(r.id);
    return !r;
  });
}

// ---------- [지금 하기]의 번호: { askId, at, after }. 답만 받지 못했으면 초안의 note.now 에 남겨 같은 번호로 다시 보내요

const NOW_AGAIN_MS = 10 * 60e3; // 이보다 지난 번호는 버려요: 새로 누른 것이 '이미 받은 번호'로 조용히 끝나지 않게
/** 다시 쓸 번호. 없으면 새로 만들어요 */
export const nowAgain = (now, at = Date.now()) => (now && at - now.at < NOW_AGAIN_MS ? now : null);
/** 그 [지금 하기]가 실행 목록에 있는지(번호를 주지 않는 옛 서버는 그 뒤에 생긴 [지금 하기] 실행으로) */
export const nowSeen = (now, runs) => runs.some((r) => (r.askId ? r.askId === now.askId : r.kind === 'manual' && r.id > now.after));

/** 초안의 note: { svc 보낸 글들, now }. 남길 것이 없으면 null */
export const noteOf = (note) => (note.svc?.length || note.now ? note : null);
/** 실행 목록을 다시 받은 뒤의 note. 바뀐 것이 없으면 같은 값(다시 그리거나 저장하지 않게) */
export function settle(note, runs, active = [], at = Date.now()) {
  if (!note) return note;
  const was = note.svc || [];
  const svc = keepSends(was, runs, active);
  const now = nowAgain(note.now, at) && !nowSeen(note.now, runs) ? note.now : undefined; // 다시 쓰지 않을 지난 번호도 치워요
  return now === note.now && svc.length === was.length && svc.every((x, i) => x === was[i]) ? note : noteOf({ ...note, svc, now });
}
/** 보내지 못한 뒤: 'back' 취소해서 글을 입력칸으로 · 'row' 말풍선을 남기고 ↻ */
export const afterFail = (e) => (e?.code === 'consent_declined' ? 'back' : 'row');
/** 더 볼 수 없는 봇: 지운 봇(no_svc_bot)이거나 서버가 서비스 봇을 껐어요(경로가 없는 것과 같은 not_found). 다시 읽어도 같아서 받아 둔 것을 비우고 까닭만 보여요 */
export const botGone = (e) => e?.code === 'no_svc_bot' || e?.code === 'not_found';
export { answerLost };
