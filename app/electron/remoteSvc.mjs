// 폰의 서비스 봇 화면이 이 Mac 에 부탁하는 일(remoteAi.mjs 의 svcBots.*, docs/remote-ai.md 4절). Mac 화면과 같은 함수(serviceBots/ipc.mjs)를 쓰고, 폰에 보일 것만 골라 줄여요.
//   · 보기: 봇 목록(list), 봇 하나의 대화·실행 기록·자동 실행(open)
//   · 시키기: 글 보내기(ask), [지금 하기](runNow), 실패·멈춘 일 [다시 하기](retryRun), 이 Mac 에서 도는 일 멈추기(cancel)
//   · 확인할 것(todo): 바깥에서 온 부탁 무시·이번만 승인(extAct), 하지 못한 일 다시 보내기(retry), 바뀐 기억 [괜찮아요](memoryOk). Mac 봇 홈의 "확인할 것"과 같은 일이에요
//   · 자동 실행의 보내기 허용: 아직 정하지 않았으면 봇 하나(open)에 물을 것(consent)을 실어요. 허용은 폰이 서버에 바로 적고, 보내지 않기면(noSend) 그 자동 실행을 꺼요
//   · 봇이 낸 설정 제안 카드 적용(applySetup): Mac 봇 대화의 카드와 같은 확인을 거친 것만, 같은 적용 함수(core applySetupWith)로. 연결·웹훅·Slack 규칙·Gmail 답장 초안은 Mac 에서만
//   · 둘러보기 제안 [넘기기]·[시키기](suggest), 원본에 보낸 답 [다시 보내기](resendReply): Mac 봇 홈과 같은 일
//   · 봇 설정(settings: 이름·영어 이름·하는 일·일할 AI·모델·추론 강도·승인 방식·부를 수 있는 사람·원본 답 미리 보기)과 자동 실행 켜고 끄기(trigger), 봇 기억 읽기(memory, 보기만)
//     (소유자 결정 2027-01-02). 넓히는 바꾸기(승인 방식·채널 구성원 모두)는 Mac 과 같은 확인을 폰에서 받은 것(widen)만, 켜는 자동 실행의 보내기 허용은 Mac approveAuto 와 같게(triggerGrant)
// 만들기·지우기·연결·폴더·저장소·지시문·기억 고치기와 [항상 승인](허용 목록)은 없어요: Mac 이 직접 누른 때만 받는 일이에요(main.mjs needSvcBotInput).
// 폴더·저장소·주소·허용 목록과 봇의 지시문은 폰에 싣지 않아요(화면에 쓰지 않는 값). 봇의 하는 일은 설정 칸의 길이(300자)까지, 자동 실행의 지시문은 화면에 보이는 앞 200자만 실어요.
// Electron 을 쓰지 않아요(시험: test/remoteSvc.test.mjs).
import { REMOTE_PAGE_BYTES } from '../core/remote.mjs';
import { LOOK_DEFAULT, SUGGEST_MAX, autoGrant, lookAroundSchedule, openSuggestions, plainTriggers, suggestionAsk, upkeepSchedule } from '../core/serviceBotAuto.mjs';
import { RUN_TEXT_MAX } from '../core/serviceBotText.mjs';
import { applySetupWith, setupCardsOf, setupDone } from '../core/serviceBotSetup.mjs';
import { myOtherBotIn, settingsPatch, widensPermission } from '../core/serviceBotSetup.mjs';
import { t } from '../core/i18n/index.mjs';
import { isChatPlatform } from './agentPlatforms.mjs';

export const SVC_PAGE = 20; // 한 번에 주는 실행 수(더 오래된 것은 before 로)
export const SVC_PAGE_BYTES = 150000; // 실행 목록 한 쪽의 크기(함께 싣는 다른 칸이 크면 그만큼 더 작게, fitRuns). 가장 긴 답(약 105KB)과 그 뒤의 새 실행이 한 쪽에 있어야 폰이 앞서 받은 실행과 이어 붙여요
const FACTS_RUNS = 8; // 목록의 상태 한 줄을 정하는 데 보는 최근 실행
const FACTS_MS = 60e3; // 서버 알림을 놓쳐도 이만큼 뒤에는 다시 읽어요
const LIVE = ['running', 'needs_owner', 'waiting_mac'];
const ENDED = ['done', 'failed', 'cancelled'];
const RUNS_ROOM = 120000; // 봇 하나를 열 때 가장 긴 답(약 105KB)과 그 뒤의 새 실행은 꼭 들어가게 남겨 두는 자리(확인할 것을 먼저 담되, 넘치는 것은 todo 로 이어서 받아요)
const TODO_BYTES = 60000; // 바깥에서 온 부탁 하나의 글. 더 길어 싣지 못한 부탁은 폰에서 승인하지 않아요(본 글만 승인)
// 폰에서 적용할 수 있는 설정 제안. 연결(로그인 창)·웹훅(한 번만 보이는 주소)·Slack 규칙(채널 이름)·Gmail 답장 초안(Google 허락 창)은 Mac 에서만
const PHONE_SETUPS = ['settings', 'permission', 'place', 'who', 'mention', 'schedule', 'rule'];
const SETUP_ORDER = ['settings', 'permission', 'place', 'who', 'mention', 'schedule', 'webhook', 'rule']; // 켜는 차례(Mac 모은 카드와 같음): 봇을 채널에 넣은 다음에 그 채널에 올리는 일
const connectorOn = (connectors, provider) => connectors.some((c) => c.provider === provider && c.state === 'on');
// connectors: null 은 읽지 못함(켤 때 Mac 이 다시 봐요, applySetup)
const phoneCan = (s, connectors) => PHONE_SETUPS.includes(s.type) && (s.type !== 'rule' || (s.provider !== 'slack' && !(s.provider === 'gmail' && s.replySource) && (connectors === null || connectorOn(connectors, s.provider))));
const rawSetups = (r) => (r?.state === 'done' && Array.isArray(r.summary?.setups) ? r.summary.setups : []);

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const bytes = (v) => Buffer.byteLength(JSON.stringify(v));
const small = (v, max) => (v && typeof v === 'object' && bytes(v) <= max ? v : undefined);
const drop = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const posInt = (v) => (Number.isSafeInteger(v) && v > 0 ? v : undefined);
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
const HANDLE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/; // 영어 이름(서버 SVC_HANDLE_RE 와 같음)
const WHO = ['me', 'room', 'list'];
const PERMISSIONS = ['ask', 'acceptEdits', 'auto', 'bypass'];
const SEALED = ['purpose', 'platform', 'model', 'effort', 'permission', 'replyConfirm']; // 주인 열쇠로 잠근 설정(savePatch)
const PLAIN = ['name', 'handle', 'whoCanAsk', 'askList']; // 서버 평문(PATCH /api/svc-bots/:id, Mac 설정 화면과 같은 요청)
const AUTO_KINDS = ['mention', 'lookaround', 'upkeep']; // 없으면 처음 켤 때 만드는 자동 실행(Mac 설정 화면 @부르기·설정 탭 "자동"과 같음)

/** 다른 사람이 봇을 부른 글(줄의 제목으로 보일 앞부분) */
const saidView = (v) => (v && str(v.text, 300) ? { who: str(v.who, 80), text: str(v.text, 300) } : undefined);

/** 둘러보기 결과: 살펴본 곳과 제안(Mac 봇 화면 AutoRunDetail 과 같은 것). brief 면 수만 */
function lookView(look, brief) {
  const list = Array.isArray(look?.suggestions) ? look.suggestions.filter((x) => str(x?.title, 200)).slice(0, SUGGEST_MAX) : [];
  if (!list.length) return undefined;
  if (brief) return { n: list.length };
  const checked = (Array.isArray(look.checked) ? look.checked : []).slice(0, 20).map((x) => str(x, 100)).filter(Boolean);
  return drop({ n: list.length, suggestions: list.map((x) => ({ title: str(x.title, 200), body: str(x.body, 800) })), checked: checked.length ? checked : undefined });
}

/** 실행 하나를 폰 모양으로. brief: 목록의 마지막 일(글을 짧게) */
export function runView(r, { brief = false } = {}) {
  const s = r.summary && typeof r.summary === 'object' ? r.summary : null;
  const marks = r.marks && typeof r.marks === 'object' && !brief ? Object.fromEntries(Object.entries(r.marks).filter(([k, v]) => /^(s\d+|reverted)$/.test(k) && ['string', 'boolean'].includes(typeof v)).slice(0, 10).map(([k, v]) => [k, typeof v === 'string' ? str(v, 20) : v])) : {};
  return drop({
    id: r.id, askId: str(r.request, 40) || undefined, kind: str(r.kind, 20), state: str(r.state, 20), roomId: r.roomId ?? null, triggerId: r.triggerId ?? null, error: str(r.error, 80), platform: str(r.platform, 40),
    createdAt: r.createdAt || null, startedAt: r.startedAt || null, endedAt: r.endedAt || null, ext: small(r.ext, 1500),
    again: typeof r.again === 'boolean' ? r.again : undefined, marks: Object.keys(marks).length ? marks : undefined, // [다시 하기]를 둘 수 있는지(canRetryRun), 제안에 답한 표시·되돌린 정리
    extReply: ['sent', 'failed', 'sending'].includes(r.extReply) ? r.extReply : undefined, cardMessageId: posInt(r.cardMessageId), // 원본에 보낸 답의 상태(Mac 봇 홈 extReplyText) · 채널의 진행 카드(결과 올린 글로 가기, postedOf)
    usage: !brief && r.usage && typeof r.usage === 'object' ? drop({ ms: num(r.usage.ms), inputTokens: num(r.usage.inputTokens), outputTokens: num(r.usage.outputTokens) }) : undefined, // 이번 주 사용량(weekUsage)
    summary: s ? drop({
      text: str(s.text, brief ? 300 : RUN_TEXT_MAX), cut: (!brief && s.cut === true) || undefined, ask: str(s.ask, brief ? 300 : 4000) || undefined, said: saidView(s.said), why: str(s.why, 500) || undefined, error: str(s.error, 80) || undefined, note: brief ? undefined : str(s.note, 1000) || undefined,
      pr: !brief && s.pr && typeof s.pr === 'object' ? { url: str(s.pr.url, 500), number: Number(s.pr.number) || 0 } : undefined,
      ...(brief ? {} : { branch: str(s.branch, 200) || undefined, files: Number(s.files) || undefined }),
      l10n: small(s.l10n, 3000), upkeep: small(s.upkeep, 1500), resultMessageId: posInt(s.resultMessageId),
      look: lookView(s.look, brief), setups: s.setups?.length ? s.setups.length : undefined,
    }) : null,
  });
}

/**
 * 실행 한 쪽: 새것부터 들어가는 만큼(순수 함수). 쓸 몫은 "원격 한 번에 실을 수 있는 크기 − 함께 싣는 다른 칸(rest: 자동 실행·도는 일·확인할 것 등 전부)"이라, 다른 칸이 늘어도 넘치지 않아요.
 * 하나도 들지 않으면 가장 새 실행의 답 글만 들어가는 데까지 싣고 cut 으로 알려요(화면이 "앞 N자까지"라고 말함).
 */
export function fitRuns(views, rest = {}) {
  const left = REMOTE_PAGE_BYTES - bytes(rest), room = Math.min(SVC_PAGE_BYTES, left);
  const out = [];
  let used = 0;
  for (const v of views) {
    used += bytes(v) + 1;
    if (used > room) break;
    out.push(v);
  }
  const first = views[0], text = first?.summary?.text || '';
  if (out.length || !first) return out;
  if (bytes(first) <= left || !text) return [first];
  const cut = (n) => ({ ...first, summary: { ...first.summary, text: text.slice(0, n).replace(/[\ud800-\udbff]$/, ''), cut: true } });
  let lo = 0, hi = text.length; // 글자마다 크기가 달라 재어 가며 좁혀요
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (bytes(cut(mid)) <= left) lo = mid; else hi = mid - 1; }
  return [cut(lo)];
}

/** 도는 실행(runner.active): 걸음은 '@이름' 그대로 주어 폰이 보는 사람 언어로 그려요 */
export const activeView = (a) => drop({ runId: a.runId, botId: a.botId, kind: str(a.kind, 20), state: str(a.state, 20), step: str(a.stepCode, 300), startedAt: a.startedAt || null, ask: str(a.ask, 4000) || undefined, said: saidView(a.said) });

/** 자동 실행 하나: 이름과 때를 그리는 데 쓰는 것만(주소·비밀값·연결 번호는 빼요). Slack 채널은 폰이 이름을 알 수 없어 번호도 싣지 않아요 */
export function triggerView(x) {
  const { channels: _ids, ...events } = x.events && typeof x.events === 'object' ? x.events : {};
  return drop({
    id: x.id, kind: str(x.kind, 20), state: str(x.state, 20), action: str(x.action, 20), origin: str(x.origin, 20), schedule: small(x.schedule, 1000), broken: x.broken ? true : undefined,
    nextAt: x.nextAt || null, pausedBy: str(x.pausedBy, 20) || undefined, targetRoom: x.targetRoom ?? null, replySource: x.replySource ? true : undefined, events: x.events ? small(events, 3000) : undefined,
    hook: x.hook ? { preset: str(x.hook.preset, 40), lastAt: x.hook.lastAt || null, filter: { events: (x.hook.filter?.events || []).slice(0, 20).map((e) => str(e, 60)) } } : undefined,
    text: str(x.instructions, 200) || undefined,
  });
}

/** 바깥에서 온 부탁: 봇이 받는 글을 모두 실을 수 있으면 표시(mark)도 주어 폰에서 승인할 수 있어요 */
function extView(a, room) {
  const whole = { text: str(a.text, 1e6), context: (a.context || []).map((c) => ({ author: str(c.author, 60), text: str(c.text, 1e6) })) };
  const fits = bytes(whole) <= room;
  return drop({
    id: str(a.id, 40), provider: str(a.provider, 40), providerLabel: str(a.providerLabel, 80), reason: str(a.reason, 20), state: str(a.state, 20), createdAt: a.createdAt || null,
    extUser: small(a.extUser, 1000), ref: small(a.ref, 2000), preview: str(a.preview, 300), blank: small(a.blank, 2000), files: (a.files || []).map((f) => str(f, 120)), moreFiles: Number(a.moreFiles) || 0,
    missing: a.missing === true || undefined, ...(fits ? { ...whole, mark: str(a.mark, 80) || undefined } : { cut: true }),
  });
}

const botView = (b) => ({
  id: b.id, name: str(b.name, 60), photoV: Number(b.photoV) || 0, state: b.state === 'paused' ? 'paused' : 'on', platform: str(b.settings?.platform, 40),
  thisMac: b.thisMac === true, host: str(b.hostName, 60), hasHost: !!b.hostDevice, places: (b.places || []).length,
});
/**
 * 봇 하나를 열 때 더 싣는 것: 설정 화면에 보이는 값(폴더·저장소·지시문은 빼요), 봇을 둔 곳(결과 올릴 곳 고르기), 기억을 읽지 못함.
 * locked: 이 Mac 이 확인하지 못한 설정이라 고치지 않아요(Mac 설정 화면과 같음)
 */
const botTop = (b, triggers) => {
  const s = b.settings || {};
  const mention = (triggers || []).find((x) => x.kind === 'mention');
  return drop({
    ...botView(b), purpose: str(s.purpose, 300), model: str(s.model, 120), effort: str(s.effort, 20), permission: PERMISSIONS.includes(s.permission) ? s.permission : 'ask',
    handle: HANDLE.test(b.handle || '') ? b.handle : undefined, whoCanAsk: WHO.includes(b.whoCanAsk) ? b.whoCanAsk : 'me',
    askList: b.whoCanAsk === 'list' && Array.isArray(b.askList) ? b.askList.filter((x) => Number.isSafeInteger(x) && x > 0).slice(0, 100) : undefined,
    rooms: (b.places || []).map((p) => p.roomId).filter((x) => Number.isSafeInteger(x) && x > 0).slice(0, 100),
    replyConfirm: s.replyConfirm !== false, mention: !mention || mention.state === 'on', memoryLost: b.memoryLost === true || undefined,
    locked: b.settingsUnsigned || b.settingsError ? true : undefined,
  });
};

/**
 * @param {object} o
 * @param {ReturnType<import('./serviceBots/ipc.mjs').createSvcIpc>} o.ipc
 * @param {{ asks: () => object[], allowed: (grant: object) => Promise<boolean>, decline: (grant: object) => Promise<void> }} [o.autoConsent] serviceBots/autoConsent.mjs
 * @param {(botId: number) => void} [o.changed] 폰에서 봇의 상태를 바꿈(Mac 화면이 다시 읽게)
 * @param {() => string} [o.session] 로그인·서버가 바뀌면 달라지는 값(앞 계정의 기억을 쓰지 않게)
 * @param {(method: string, path: string, body?: any) => Promise<any>} [o.api] 서버 API(설정 제안 적용: Mac 카드와 같은 요청)
 */
export function createRemoteSvc({ ipc, api = null, features = () => null, autoConsent = null, changed = () => {}, session = () => '', now = Date.now }) {
  const facts = new Map(); // 봇 번호 → { at, runs, triggers }
  const asked = new Map(); // 폰이 붙인 번호 → 그 요청의 답(답만 끊겨 다시 보낸 것에 같은 답)
  let owner = null;
  const mine = () => { const s = session(); if (s !== owner) { owner = s; facts.clear(); asked.clear(); } };

  const factsOf = async (botId) => {
    const kept = facts.get(botId);
    if (kept && now() - kept.at < FACTS_MS) return kept;
    const mark = { at: now(), runs: null, triggers: null };
    facts.set(botId, mark); // 읽는 사이 touch 가 지우면 이번 답은 남기지 않아요
    try {
      const [runs, triggers] = await Promise.all([ipc.runs(botId, { limit: FACTS_RUNS }), ipc.triggers(botId)]);
      const got = { at: mark.at, runs, triggers };
      if (facts.get(botId) === mark) facts.set(botId, got);
      return got;
    } catch (e) { if (facts.get(botId) === mark) facts.delete(botId); throw e; }
  };
  const nextOf = (triggers) => plainTriggers(triggers).filter((x) => x.state === 'on' && x.nextAt).map((x) => x.nextAt).sort()[0] || null;
  const askOf = (botId) => (autoConsent?.asks() || []).filter((g) => g.botIds.includes(botId)).map(({ provider, scope, roomId, version, auto }) => ({ provider, scope, roomId, version, auto }));
  // 바깥에서 온 부탁(봇 번호 → 부탁들). 연결 기능이 없는 서버면 비어 있어요
  const extOf = async () => { const by = new Map(); for (const a of await ipc.extAsks().catch(() => [])) by.set(a.botId, [...(by.get(a.botId) || []), a]); return by; };
  // 확인할 것: from 번째부터 room 바이트 안에 드는 만큼. 남으면 rest 에 다음 번호를 주고 폰이 이어서 받아요(todo)
  const todoOf = (bot, ext, inbox, from, room) => {
    const missedView = (i) => drop({ id: str(i.id, 40), kind: str(i.kind, 20), state: str(i.state, 20), roomId: i.roomId ?? null, createdAt: i.createdAt || null, ask: str(i.ask, 300) || undefined, said: saidView(i.said) });
    // 바뀐 줄은 자르지 않아요(다 싣지 못했으면 cut: 폰에서 [괜찮아요]를 받지 않아요)
    // lost: 기억을 읽지 못함(Mac 봇 홈 bots.mem.lost, 기억 보기로). 바뀐 기억 확인이 함께 있으면 바뀐 줄도
    const memoryView = (c, review) => drop({ lines: review ? (c.lines || []).map((l) => ({ t: l.t === '+' ? '+' : '-', s: String(l.s ?? '') })) : [], added: review ? Number(c.added) || 0 : 0, removed: review ? Number(c.removed) || 0 : 0, mark: review ? str(c.mark, 80) : '', cut: (review && c.cut === true) || undefined, lost: bot.memoryLost === true || undefined, ...(review ? {} : { review: false }) });
    const all = [...ext.map((a) => ['asks', () => extView(a, TODO_BYTES)]), ...inbox.filter((i) => ['expired', 'failed'].includes(i.state)).map((i) => ['missed', () => missedView(i)]),
      ...(bot.memoryReview === true || bot.memoryLost === true ? [['memory', () => memoryView(bot.memoryChanged || {}, bot.memoryReview === true)]] : [])];
    const out = { asks: [], missed: [], memory: null };
    for (let i = from; i < all.length; i++) {
      const [kind, view] = all[i];
      const v = view();
      room -= bytes(v) + 1;
      if (room < 0) return { ...out, rest: i };
      if (kind === 'memory') out.memory = v; else out[kind].push(v);
    }
    return out;
  };
  const activeOf = (botId) => ipc.active().filter((a) => a.botId === botId).map(activeView);

  // 설정 제안이 지금 봇과 견줄 것(Mac 봇 대화의 state 와 같은 모양). 연결은 규칙 제안이 있을 때만, 내 다른 봇은 채널에 넣는 일이 있을 때만 읽어요
  // soft: 화면에 보일 상태만 정할 때(open). 연결·트리거·내 다른 봇을 읽지 못해도 켤 수 있는 제안을 'Mac 에서만'으로 바꾸지 않아요(켤 때 applySetup 이 다시 읽어요)
  const setupState = async (botId, { bot = null, triggers = null, rule = false, room = false, soft = false } = {}) => {
    const or = (p, v) => (soft ? p.catch(() => v) : p);
    const [b, trg, connectors, bots] = await Promise.all([bot || ipc.get(botId), triggers || or(ipc.triggers(botId), null),
      rule && api ? or(api('GET', `/api/svc-bots/${botId}/connectors`).then((r) => r?.connectors || []), null) : [], room ? or(ipc.list(), []) : []]);
    return { bot: b, settings: b.settings || {}, triggers: trg, connectors, bots };
  };
  // 제안 카드를 거르는 것(Mac 봇 대화의 known 과 같게, setupCardsOf): 내 방, 봇을 둔 곳(처음 10곳)의 사람(주인·봇 빼고, 사람을 고르는 제안이 있을 때만), 연결 기능
  const knownFor = async (bot, raws) => {
    const needPeople = raws.some((s) => s?.type === 'who' && s.whoCanAsk !== 'me');
    const [rooms, people] = await Promise.all([
      // 내 채널 목록을 읽지 못하면 봇을 둔 곳으로 걸러요(그곳 밖의 채널 제안은 빠져요)
      api('GET', '/api/rooms').then((r) => (r?.rooms || []).map((x) => x.id), () => (bot.places || []).map((p) => p.roomId)),
      needPeople ? Promise.all((bot.places || []).slice(0, 10).map((p) => api('GET', `/api/rooms/${p.roomId}?limit=1`)
        .then((r) => (r?.members || []).filter((m) => m.userId !== bot.ownerId && !m.bot).map((m) => m.userId), () => []))).then((l) => l.flat()) : null,
    ]);
    return { rooms, people, extOn: features()?.svcBotConnectors === true };
  };
  /** 실행 하나의 제안 카드(Mac 봇 대화와 같은 것을 같은 번호로): [{ index, setup }] */
  const cardsOf = async (botId, runs, bot = null) => {
    const raws = runs.map(rawSetups);
    if (!raws.some((l) => l.length)) return { lists: raws.map(() => []), bot };
    const b = bot || await ipc.get(botId);
    const known = await knownFor(b, raws.flat());
    return { lists: raws.map((l) => setupCardsOf(l, known)), bot: b };
  };
  /** 실행들의 설정 제안을 폰 모양으로(views 를 고쳐요): [{ i: Mac 카드와 같은 번호, s, st: 'open' 폰에서 적용 · 'same' 이미 그렇게 · 'mac' Mac 에서만, join?, swap? }]. 못 읽으면 수만 둬요(옛 모양) */
  // 봇을 읽지 못한 것(열기도 함께 실패해요)만 수로 남겨요. 그 밖의 읽기가 실패하면 그 부분을 모르는 채로 켤 수 있는 제안은 그대로 'open'(켤 때 Mac 이 다시 봐요)
  const addSetups = async (botId, runs, views, have = {}) => {
    if (!api || !runs.some((r) => rawSetups(r).length)) return;
    let lists, bot;
    try { ({ lists, bot } = await cardsOf(botId, runs, have.bot)); } catch { return; }
    const all = lists.flat().map((x) => x.setup);
    const st = all.length ? await setupState(botId, { ...have, bot, soft: true, rule: all.some((s) => s.type === 'rule'), room: all.some((s) => ['schedule', 'rule'].includes(s.type) && s.room) }).catch(() => null) : null;
    lists.forEach((list, k) => {
      if (!rawSetups(runs[k]).length || !views[k].summary) return;
      views[k].summary.setups = list.map(({ index: i, setup: s }) => {
        const b = st?.bot || bot;
        const join = ['schedule', 'rule'].includes(s.type) && !!s.room && !(b.places || []).some((p) => p.roomId === s.room);
        const swap = join && st ? str(myOtherBotIn(st.bots, b.id, s.room)?.name, 60) : '';
        const same = !!st && setupDone(s, st); // 트리거를 읽지 못했으면 자동 실행 제안은 아직 아닌 것으로(켤 때 Mac 이 이미 된 것은 건너뛰어요)
        return drop({ i, s, st: same ? 'same' : phoneCan(s, st ? st.connectors : null) ? 'open' : 'mac', join: join || undefined, swap: swap || undefined });
      });
    });
  };
  /** 바꾼 칸만 지금 설정에 얹어 저장(Mac lib/svcSave.js saveBotPatch 와 같음): 다른 기기가 먼저 바꿨으면 같은 칸이 그대로일 때만 새 설정 위에 다시 */
  const savePatch = async (bot, patch) => {
    const send = (b) => ipc.saveSettings(b.id, { ...(b.settings || {}), ...patch }, b.rev, {});
    try { return await send(bot); } catch (e) {
      if (e?.code !== 'stale') throw e;
      const fresh = await ipc.get(bot.id);
      if (!fresh?.settings || fresh.settingsUnsigned || Object.keys(patch).some((k) => (fresh.settings[k] ?? '') !== (bot.settings?.[k] ?? ''))) throw e;
      return send(fresh);
    }
  };
  const refuse = (code, key) => Object.assign(new Error(t(key)), { code, remote: true });
  const bad = () => refuse('bad_request', 'main.remoteAi.couldntProcessRequest');
  /** 그 봇을 둔 곳인지(결과 올릴 곳) */
  const placeOf = async (botId, roomId) => {
    if (!((await ipc.get(botId)).places || []).some((p) => p.roomId === roomId)) throw refuse('bad_request', 'main.remoteAi.requestNumberIsntValid');
    return roomId;
  };
  const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
  /** 켜는 자동 실행의 보내기 허용(Mac botConsent.js approveAuto 와 같음): AI 를 쓰지 않으면 null, 아니면 { roomId, auto: true } */
  const triggerGrant = async (botId, { triggerId = null, kind = null }) => {
    const [bot, list] = await Promise.all([ipc.get(botId), ipc.triggers(botId)]);
    const trg = triggerId !== null ? list.find((x) => x.id === triggerId) : list.find((x) => x.kind === kind);
    if (triggerId !== null && !trg) throw refuse('not_found', 'errors.no_svc_trigger');
    const one = trg || { kind };
    const places = one.targetRoom ? [...(bot.places || []), { roomId: one.targetRoom }] : bot.places; // 결과를 올릴 채널에 아직 없으면 켜면서 넣어요(Mac 과 같음)
    const grant = autoGrant({ ...bot, places }, one);
    return grant ? { roomId: grant.roomId, auto: true } : null;
  };
  /** 길면 앞부분만(잠근 body 한 번에 들게, 바이트로 재요) → { text, cut?: 원래 글자 수 } */
  const fitText = (v, max) => {
    const text = typeof v === 'string' ? v : '';
    if (Buffer.byteLength(text) <= max) return { text };
    let lo = 0, hi = text.length;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (Buffer.byteLength(text.slice(0, mid)) <= max) lo = mid; else hi = mid - 1; }
    return { text: text.slice(0, lo).replace(/[\ud800-\udbff]$/, ''), cut: text.length };
  };
  /** 봇 설정 바꾸기의 값 확인(Mac 설정 화면이 고를 수 있는 것만): 잘못된 칸이 하나라도 있으면 아무것도 바꾸지 않아요 */
  const settingsArg = (patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length || Object.keys(patch).some((k) => ![...SEALED, ...PLAIN].includes(k))) throw bad();
    const ok = {
      purpose: (v) => typeof v === 'string' && v.length <= 300,
      platform: (v) => v === '' || (typeof v === 'string' && isChatPlatform(v)),
      model: (v) => typeof v === 'string' && v.length <= 160,
      effort: (v) => typeof v === 'string' && /^[a-z]{0,20}$/.test(v),
      permission: (v) => PERMISSIONS.includes(v),
      replyConfirm: (v) => typeof v === 'boolean',
      name: (v) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 30,
      handle: (v) => typeof v === 'string' && HANDLE.test(v) && !v.includes('--'),
      whoCanAsk: (v) => WHO.includes(v),
      askList: (v) => Array.isArray(v) && v.length > 0 && v.length <= 100 && v.every((x) => Number.isSafeInteger(x) && x > 0) && new Set(v).size === v.length,
    };
    if (Object.entries(patch).some(([k, v]) => !ok[k](v))) throw bad();
    if ('askList' in patch && patch.whoCanAsk !== 'list') throw bad();
    if (patch.whoCanAsk === 'list' && !('askList' in patch)) throw bad();
    return { ...patch, ...('purpose' in patch ? { purpose: patch.purpose.trim() } : {}), ...('name' in patch ? { name: patch.name.trim() } : {}) };
  };
  /** 봇을 둔 곳(처음 10곳)의 사람(주인·봇 빼고): Mac 설정 화면의 "선택한 사람" 고르기와 같은 목록 */
  const peopleOf = async (bot) => (await Promise.all((bot.places || []).slice(0, 10).map((p) => api('GET', `/api/rooms/${p.roomId}?limit=1`)
    .then((r) => (r?.members || []).filter((m) => m.userId !== bot.ownerId && !m.bot).map((m) => m.userId))))).flat();

  // 같은 번호는 한 번만: 이 Mac 이 기억하는 것은 같은 답, Mac 을 다시 켠 뒤에는 서버가 이미 받은 번호라고 거절한 것을 '받았음'으로 봐요
  const once = (askId, run) => {
    mine();
    if (asked.has(askId)) return asked.get(askId);
    const p = run().then((r) => ({ runId: r?.run?.id ?? null }), (e) => {
      if (e?.code === 'bad_request_id') return { runId: null, known: true };
      asked.delete(askId);
      throw e;
    });
    asked.set(askId, p);
    if (asked.size > 200) asked.delete(asked.keys().next().value);
    return p;
  };

  return {
    /** 목록: 봇마다 상태 한 줄과 마지막 일을 그리는 데 쓰는 것. 실행을 읽지 못한 봇은 unread */
    async list() {
      mine();
      const [bots, ext] = await Promise.all([ipc.list(), extOf()]);
      return {
        bots: await Promise.all(bots.map(async (b) => {
          const f = await factsOf(b.id).catch(() => null);
          const last = f?.runs.find((r) => ENDED.includes(r.state));
          return {
            // ext: 기다리는 외부 요청 수(폰 서비스 봇 탭 숫자가 Mac 막대 배지 useServiceBots counts.asks 와 같게 세요)
            ...botView(b), active: activeOf(b.id), asks: (ext.get(b.id) || []).filter((a) => a.state === 'pending').length + (b.memoryReview === true ? 1 : 0),
            ext: (ext.get(b.id) || []).filter((a) => a.state === 'pending').length, ...(f ? {} : { unread: true }), next: f ? nextOf(f.triggers) : null,
            live: (f?.runs || []).filter((r) => LIVE.includes(r.state)).map((r) => ({ id: r.id, state: r.state })), last: last ? runView(last, { brief: true }) : null,
          };
        })),
      };
    },
    /** 봇 하나: 대화·실행 기록 한 쪽(최근 것부터), 자동 실행, 도는 일. before 를 주면 그보다 오래된 실행만 */
    async open(botId, before = null) {
      mine();
      const page = { limit: SVC_PAGE, ...(before ? { before } : {}) };
      const [bot, runs, triggers, ext, items] = await Promise.all([
        before ? null : ipc.get(botId), ipc.runs(botId, page), before ? null : ipc.triggers(botId), before ? null : extOf(), before ? [] : ipc.inbox(botId).catch(() => []),
      ]);
      const views = runs.map((r) => runView(r));
      await addSetups(botId, runs, views, before ? {} : { bot, triggers });
      const pageOf = (rest) => { const out = fitRuns(views, { ...rest, runs: [], more: true }); return { ...rest, runs: out, more: out.length < runs.length || runs.length === SVC_PAGE }; };
      if (before) return pageOf({});
      const active = activeOf(botId);
      // 답이 오기 전에는 보낸 글이 요약에 없어요: 다른 기기에서 보낸 것은 기다리는 요청에서 읽어요(Mac 봇 대화와 같음)
      for (const v of views) {
        if (!['chat', 'mention'].includes(v.kind) || !LIVE.includes(v.state) || v.summary?.ask || active.some((a) => a.runId === v.id && (a.ask || a.said))) continue;
        const i = items.find((x) => x.runId === v.id);
        if (v.kind === 'mention') v.said = saidView(i?.said);
        else if (str(i?.ask, 4000)) v.ask = str(i.ask, 4000);
      }
      // 확인할 것을 먼저 담고, 남은 자리만큼 실행을 담아요(지난 실행은 before 로 이어서 받을 수 있어요). 칸을 더할 때는 top 에(todo 와 실행의 몫이 그만큼 줄어요)
      // 기다리는 실행은 언제까지 기다리는지(Mac 봇 홈 svcWaitText until, 요청의 expiresAt)
      for (const v of views) if (v.state === 'waiting_mac') { const at = items.find((x) => x.runId === v.id)?.expiresAt; if (typeof at === 'string' && at.length <= 40) v.until = at; }
      const top = { bot: { ...botTop(bot, triggers), next: nextOf(triggers) }, active, triggers: triggers.map(triggerView), consent: askOf(botId) };
      return pageOf({ ...top, todo: todoOf(bot, ext.get(botId) || [], items, 0, REMOTE_PAGE_BYTES - bytes(top) - 1000 - RUNS_ROOM) });
    },
    /** 봇 하나를 열 때 다 싣지 못한 확인할 것: from(앞 답의 rest)부터 */
    async todo(botId, from) {
      mine();
      const [bot, ext, items] = await Promise.all([ipc.get(botId), extOf(), ipc.inbox(botId).catch(() => [])]);
      return { todo: todoOf(bot, ext.get(botId) || [], items, from, REMOTE_PAGE_BYTES - 1000) };
    },
    /** 결과 올릴 곳(roomId): 봇을 둔 곳만(Mac 봇 대화 TargetChip 과 같음). 없으면 봇 화면에만 */
  ask: (botId, text, askId, roomId = null) => once(askId, async () => {
    if (roomId !== null) await placeOf(botId, roomId);
    return ipc.ask(botId, { text, ...(roomId !== null ? { roomId } : {}) }, askId);
  }),
    runNow: (botId, askId) => once(askId, () => ipc.runNow(botId, {}, askId)),
    /** 실패·멈춘 실행의 그 일을 다시(Mac 봇 대화의 [다시 하기]와 같은 ipc.retryRun). → { runId } */
    retryRun: async (botId, runId) => { mine(); const r = await ipc.retryRun(botId, runId); changed(botId); return { runId: r?.id ?? null }; },
    /**
     * [다시 하기] 전에 물을 보내기 허용(Mac botConsent.js approveRetry 와 같음): 받은 것을 그대로 올리는 자동 실행은 AI 를 쓰지 않아 null(묻지 않음),
     * 아니면 { roomId: 그 실행의 채널(봇 화면이면 null), auto: 자동 실행인지(자동 실행까지 허용했어야 해요) }
     */
    retryGrant: async (botId, runId) => {
      mine();
      const run = (await ipc.runs(botId, { limit: 200 })).find((r) => r.id === runId);
      if (!run) throw refuse('not_found', 'errors.no_svc_run');
      const trg = run.triggerId ? (await ipc.triggers(botId)).find((x) => x.id === run.triggerId) : null;
      return trg?.action === 'raw' ? null : { roomId: run.roomId ?? null, auto: !['chat', 'manual', 'mention'].includes(run.kind) };
    },
    /**
     * 봇이 낸 설정 제안 카드 적용(Mac 봇 대화의 [켜기]·[모두 켜기]와 같은 적용). picks: 제안 번호들, widen: 승인 방식을 넓히는 확인을 폰에서 받음.
     * 실행은 이 Mac 이 서버에서 다시 읽어요(폰이 준 제안은 믿지 않음). 이미 그렇게 된 것은 건너뛰고, 폰에서 적용할 수 없는 것이 섞였으면 아무것도 바꾸지 않아요.
     * 자동 실행을 켜는 것의 보내기 허용은 다른 기기에서 켠 자동 실행과 같이 따로 물어요(autoConsent). → { applied, same }
     */
    async applySetup(botId, runId, picks, widen = false, { approvals = true } = {}) {
      mine();
      if (!api) throw refuse('mac_only', 'main.remoteAi.requestMustAnsweredMac');
      const run = (await ipc.runs(botId, { limit: 200 })).find((r) => r.id === runId);
      if (!rawSetups(run).length) throw refuse('not_found', 'errors.no_svc_run');
      const cards = (await cardsOf(botId, [run])).lists[0]; // Mac 봇 대화와 같은 거름·같은 번호(내 방이 아닌 곳·봇 둔 곳 밖의 사람은 빠져요)
      const list = Object.fromEntries(cards.map((x) => [x.index, x.setup]));
      if (!picks.length || picks.some((i) => !list[i])) throw refuse('bad_request', 'main.remoteAi.requestNumberIsntValid');
      const st = await setupState(botId, { rule: picks.some((i) => list[i].type === 'rule') });
      if (st.bot.settingsUnsigned || st.bot.settingsError) throw refuse('mac_only', 'main.remoteAi.requestMustAnsweredMac'); // 이 Mac 이 확인하지 못한 설정 위에는 적지 않아요
      const todo = picks.filter((i) => !setupDone(list[i], st));
      if (todo.some((i) => !phoneCan(list[i], st.connectors))) throw refuse('mac_only', 'main.remoteAi.requestMustAnsweredMac');
      // 승인 방식을 넓히는 제안(자동·모든 권한으로)은 폰 승인이 켜진 Mac 에서 폰이 Mac 과 같은 확인을 받은 것(widen)만(설정 제안 칸은 SETTINGS_FIELDS 뿐이라 원본 답 확인은 바꾸지 못해요)
      const widens = todo.some((i) => list[i].type === 'permission' && widensPermission(st.settings.permission, list[i].permission));
      if (widens && !approvals) throw refuse('approvals_off', 'main.remoteAi.widenMacOnly');
      if (widens && !widen) throw refuse('need_confirm', 'main.remoteAi.couldntProcessRequest');
      // 설정과 승인 방식은 한 번에 저장해요(판 번호가 하나라 따로 저장하면 뒤의 것이 밀려요)
      const saved = todo.filter((i) => ['settings', 'permission'].includes(list[i].type));
      try {
        if (saved.length) await savePatch(st.bot, Object.assign({}, ...saved.map((i) => (list[i].type === 'permission' ? { permission: list[i].permission } : settingsPatch(list[i], st.settings)))));
        const rest = todo.filter((i) => !saved.includes(i)).sort((a, b) => SETUP_ORDER.indexOf(list[a].type) - SETUP_ORDER.indexOf(list[b].type));
        for (const i of rest) await applySetupWith(list[i], { bot: st.bot, state: st, api, saveTriggerText: (...a) => ipc.saveTriggerText(...a) });
      } finally { facts.delete(botId); changed(botId); }
      return { applied: todo, same: picks.filter((i) => !todo.includes(i)) };
    },
    /**
     * 동의를 물을 때의 채널·자동 실행 표시(remoteAi 의 consent.preflight·확인). Mac 화면과 같게 그 요청마다 정해요:
     * 하지 못한 일 다시 보내기(retry)는 approveRetry, 결과 올릴 곳을 고른 글(ask)은 그 채널, 켜는 자동 실행(trigger)은 approveAuto.
     * undefined 면 봇 화면의 것(roomId null), null 이면 AI 를 쓰지 않아 묻지 않아요
     */
    async grantFor(op, a) {
      mine();
      const botId = a.botId;
      if (!Number.isSafeInteger(botId) || botId <= 0) return undefined;
      if (op === 'svcBots.retry' && typeof a.id === 'string') {
        const item = (await ipc.inbox(botId)).find((i) => i.id === a.id);
        if (!item) throw refuse('bad_request', 'main.remoteAi.requestNumberIsntValid');
        const trg = item.triggerId ? (await ipc.triggers(botId)).find((x) => x.id === item.triggerId) : null;
        return trg?.action === 'raw' ? null : { roomId: item.roomId ?? null, auto: !['chat', 'manual', 'mention'].includes(item.kind) };
      }
      if (op === 'svcBots.ask' && Number.isSafeInteger(a.roomId) && a.roomId > 0) return { roomId: await placeOf(botId, a.roomId), auto: false };
      if (op === 'svcBots.trigger' && a.state === 'on') return triggerGrant(botId, { triggerId: Number.isSafeInteger(a.triggerId) ? a.triggerId : null, kind: AUTO_KINDS.includes(a.kind) ? a.kind : null });
      return undefined;
    },
    /**
     * 둘러보기 제안 [넘기기](dismissed)·[시키기](asked): Mac 봇 홈(ServiceBotAuto.jsx actSuggestion)과 같은 일. 시키기는 같은 글(suggestionAsk, 출처 표시 origin 'look')을 봇 대화로 보낸 뒤 표시를 달아요.
     * 제안은 이 Mac 이 실행을 다시 읽어 봐요(폰이 준 글은 믿지 않음). 이미 답한 제안이면 그 표시를 돌려줘요. → { ok, mark?, runId? }
     */
    async suggest(botId, runId, index, action, askId) {
      mine();
      if (!api) throw refuse('mac_only', 'main.remoteAi.requestMustAnsweredMac');
      const run = (await ipc.runs(botId, { limit: 200 })).find((r) => r.id === runId);
      if (!run || run.kind !== 'lookaround' || run.state !== 'done' || !run.summary?.look?.suggestions?.[index]?.title) throw refuse('not_found', 'errors.no_svc_run');
      if (run.marks?.[`s${index}`]) return { ok: true, mark: str(run.marks[`s${index}`], 20) };
      const s = openSuggestions([run], { now: now() }).find((x) => x.index === index);
      if (!s) throw refuse('not_found', 'errors.no_svc_run'); // 오래된 제안(Mac 봇 홈에도 없어요)
      let made = null;
      try {
        if (action === 'asked') made = (await once(askId, () => ipc.ask(botId, suggestionAsk(s), askId))).runId;
        await api('POST', `/api/svc-bots/runs/${runId}/marks`, { key: `s${index}`, value: action });
      } finally { facts.delete(botId); changed(botId); }
      return { ok: true, ...(made ? { runId: made } : {}) };
    },
    /** 원본에 [다시 보내기](Mac 봇 홈과 같은 ipc.resendReply): 보내지 못한 답만, 이 Mac 이 그 봇의 실행 Mac 일 때만(결과 글은 실행 기록에 있어요) */
    async resendReply(botId, runId) {
      mine();
      const [bot, runs] = await Promise.all([ipc.get(botId), ipc.runs(botId, { limit: 200 })]);
      const run = runs.find((r) => r.id === runId);
      if (!run) throw refuse('not_found', 'errors.no_svc_run');
      if (run.extReply !== 'failed') throw bad();
      if (bot.thisMac === false) throw refuse('not_host', 'main.remoteAi.macIsntOneRan');
      try { await ipc.resendReply(botId, runId); } finally { facts.delete(botId); changed(botId); }
      return { ok: true };
    },
    /**
     * 봇 설정 바꾸기(Mac 봇 설정 화면·대화 입력칸 칩과 같은 칸, 같은 저장): 잠근 설정은 savePatch(saveBotPatch 와 같음), 이름·영어 이름·부를 수 있는 사람은 서버 평문 PATCH.
     * 넓히는 바꾸기(승인 방식을 자동·모든 권한으로, 부를 수 있는 사람을 채널 구성원 모두로)는 폰에서 Mac 과 같은 확인을 받은 것(widen)만, 아니면 need_confirm.
     * 플랫폼을 바꾸면 모델·추론 강도는 고르지 않음으로(Mac 칩과 같음). 선택한 사람은 봇을 둔 곳의 사람만. → { bot } 바꾼 뒤의 값
     */
    async settings(botId, patch, widen = false, { approvals = true } = {}) {
      mine();
      if (!api) throw refuse('mac_only', 'main.remoteAi.requestMustAnsweredMac');
      const want = settingsArg(patch);
      const bot = await ipc.get(botId);
      const sealed = Object.fromEntries(Object.entries(want).filter(([k]) => SEALED.includes(k)));
      const plain = Object.fromEntries(Object.entries(want).filter(([k]) => PLAIN.includes(k)));
      if (Object.keys(sealed).length && (bot.settingsUnsigned || bot.settingsError || !bot.settings)) throw refuse('mac_only', 'main.remoteAi.requestMustAnsweredMac'); // 이 Mac 이 확인하지 못한 설정 위에는 적지 않아요
      // 넓히는 바꾸기는 "폰에서도 승인 받기"가 켜진 Mac 에서만(방식을 넓혀 승인을 대신하지 않게, #optionsArg 와 같은 규칙), 그리고 폰이 Mac 과 같은 확인을 받은 것(widen)만
      const widens = ('permission' in sealed && widensPermission(bot.settings?.permission || 'ask', sealed.permission)) || (plain.whoCanAsk === 'room' && bot.whoCanAsk !== 'room') || (sealed.replyConfirm === false && bot.settings?.replyConfirm !== false);
      if (widens && !approvals) throw refuse('approvals_off', 'main.remoteAi.widenMacOnly');
      if (widens && !widen) throw refuse('need_confirm', 'main.remoteAi.couldntProcessRequest');
      if ('platform' in sealed && sealed.platform !== (bot.settings?.platform || '')) { if (!('model' in sealed)) sealed.model = ''; if (!('effort' in sealed)) sealed.effort = ''; }
      if (plain.askList) { const known = new Set(await peopleOf(bot)); if (plain.askList.some((id) => !known.has(id))) throw bad(); }
      try {
        if (Object.keys(sealed).length) await savePatch(bot, sealed);
        if (Object.keys(plain).length) await api('PATCH', `/api/svc-bots/${botId}`, plain);
      } finally { facts.delete(botId); changed(botId); }
      const [fresh, triggers] = await Promise.all([ipc.get(botId), ipc.triggers(botId).catch(() => [])]);
      return { bot: { ...botTop(fresh, triggers), next: nextOf(triggers) } };
    },
    /**
     * 자동 실행 켜고 끄기(Mac 봇 홈 "스스로 하는 일"의 스위치·설정 탭 "자동"·@부르기와 같은 요청). triggerId 로 고르거나,
     * kind(mention·lookaround·upkeep)면 그 봇의 그 자동 실행(없으면 Mac 처럼 만들어요: 둘러보기·기억 정리는 기본 시각, 이 Mac 의 시간대).
     * 켜는 것의 보내기 허용은 원격 동의가 먼저 봐요(grantFor → triggerGrant). 멈춘 봇·시각이 망가진 자동 실행은 켜지 않아요(Mac 스위치와 같음). → { ok }
     */
    async trigger(botId, { triggerId = null, kind = null, state }) {
      mine();
      if (!api) throw refuse('mac_only', 'main.remoteAi.requestMustAnsweredMac');
      const [bot, list] = await Promise.all([ipc.get(botId), ipc.triggers(botId)]);
      const trg = triggerId !== null ? list.find((x) => x.id === triggerId) : list.find((x) => x.kind === kind);
      if (triggerId !== null && !trg) throw refuse('not_found', 'errors.no_svc_trigger');
      if (state === 'on' && (trg?.broken || (bot.state === 'paused' && !AUTO_KINDS.includes(trg?.kind || kind)))) throw bad();
      const path = `/api/svc-bots/${botId}/triggers`;
      try {
        if (trg) await api('PATCH', `${path}/${trg.id}`, { state });
        else if (kind === 'mention') {
          try { await api('POST', path, { kind, state }); } catch (e) {
            if (e?.code !== 'svc_mention_exists') throw e; // 그사이 다른 기기가 만들었어요: 그것을 바꿔요
            const made = (await ipc.triggers(botId)).find((x) => x.kind === 'mention');
            if (!made) throw e;
            await api('PATCH', `${path}/${made.id}`, { state });
          }
        } else await api('POST', path, { kind, state, schedule: kind === 'lookaround' ? lookAroundSchedule(LOOK_DEFAULT, zone()) : upkeepSchedule({}, zone()) });
      } finally { facts.delete(botId); changed(botId); }
      return { ok: true };
    },
    /** 봇 기억 읽기(보기만, Mac 기억 탭의 SOUL.md·MEMORY.md): 봇 폴더는 실행 Mac 에만 있어요(아니면 not_host). 폴더를 만들지 않아요 → { soul, memory: { text, cut? }, exists, review, lost } */
    async memory(botId) {
      mine();
      if ((await ipc.get(botId)).thisMac === false) throw refuse('not_host', 'main.remoteAi.macIsntOneRan');
      const f = await ipc.files(botId);
      const half = Math.floor((REMOTE_PAGE_BYTES - 4000) / 2);
      return { soul: fitText(f?.soul, half), memory: fitText(f?.memory, half), exists: f?.exists !== false, review: f?.memoryReview === true, lost: f?.memoryLost === true };
    },
    /** 이 Mac 에서 도는 그 봇의 실행만 멈춰요(이미 끝났거나 다른 Mac 의 일이면 stopped: false) */
    cancel: (botId, runId) => ({ stopped: ipc.active().some((a) => a.botId === botId && a.runId === runId) && ipc.cancel(runId) === true }),
    // 확인할 것에 답하기. 본 글(mark)과 달라졌으면 Mac 화면과 같이 받지 않아요(ipc extAct·home memoryOk)
    extAct: (askId, action, mark) => ipc.extAct(askId, action, mark),
    retry: async (botId, inboxId) => { if (!(await ipc.inbox(botId)).some((i) => i.id === inboxId)) throw Object.assign(new Error(t('main.remoteAi.requestNumberIsntValid')), { code: 'bad_request', remote: true }); await ipc.retry(inboxId); return { ok: true }; },
    memoryOk: async (botId, mark) => {
      if ((await ipc.get(botId)).memoryChanged?.cut) throw Object.assign(new Error(t('main.remoteAi.requestMustAnsweredMac')), { code: 'mac_only', remote: true }); // 폰은 바뀐 줄을 다 보지 못했어요
      ipc.memoryOk(botId, mark); changed(botId); return { ok: true };
    },
    /** 폰의 창에서 보내지 않기로 함: 이 봇이 묻고 있던 것만 받아요. 그사이 다른 기기에서 허용했으면 그대로 두고 알려 줘요(allowed) */
    async noSend(botId, provider, roomId) {
      const grant = askOf(botId).find((g) => g.provider === provider && g.roomId === roomId);
      if (await autoConsent?.allowed({ provider, roomId })) return { ok: true, allowed: true };
      if (grant) await autoConsent.decline(grant);
      return { ok: true };
    },
    active: () => ipc.active().map(activeView),
    /** 폰이 고른 봇이 쓸 에이전트(보내기 동의의 대상) */
    async provider(botId) {
      const bot = await ipc.get(botId);
      const id = bot.settings?.platform;
      if (!id) throw Object.assign(new Error(t('bots.fail.no_platform')), { code: 'no_platform', key: 'bots.fail.no_platform', remote: true });
      return id;
    },
    /** 서버가 그 봇이 바뀌었다고 알림: 다음 목록에서 다시 읽어요 */
    touch(botId) { if (Number.isSafeInteger(botId)) facts.delete(botId); else facts.clear(); },
  };
}
