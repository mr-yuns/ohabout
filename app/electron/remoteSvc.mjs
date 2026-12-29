// 폰의 서비스 봇 화면이 이 Mac 에 부탁하는 일(remoteAi.mjs 의 svcBots.*, docs/remote-ai.md 4절). Mac 화면과 같은 함수(serviceBots/ipc.mjs)를 쓰고, 폰에 보일 것만 골라 줄여요.
//   · 보기: 봇 목록(list), 봇 하나의 대화·실행 기록·자동 실행(open)
//   · 시키기: 글 보내기(ask), [지금 하기](runNow), 이 Mac 에서 도는 일 멈추기(cancel)
//   · 확인할 것(todo): 바깥에서 온 부탁 무시·이번만 승인(extAct), 하지 못한 일 다시 보내기(retry), 바뀐 기억 [괜찮아요](memoryOk). Mac 봇 홈의 "확인할 것"과 같은 일이에요
//   · 자동 실행의 보내기 허용: 아직 정하지 않았으면 봇 하나(open)에 물을 것(consent)을 실어요. 허용은 폰이 서버에 바로 적고, 보내지 않기면(noSend) 그 자동 실행을 꺼요
// 만들기·지우기·연결·설정·승인 방식·지시문·기억을 바꾸는 요청과 [항상 승인](허용 목록)은 없어요: Mac 이 직접 누른 때만 받는 일이에요(main.mjs needSvcBotInput).
// 폴더·저장소·주소·허용 목록과 봇의 지시문은 폰에 싣지 않아요(화면에 쓰지 않는 값). 봇의 목적과 자동 실행의 지시문은 화면에 보이는 앞 200자만 실어요.
// Electron 을 쓰지 않아요(시험: test/remoteSvc.test.mjs).
import { REMOTE_PAGE_BYTES } from '../core/remote.mjs';
import { plainTriggers } from '../core/serviceBotAuto.mjs';
import { RUN_TEXT_MAX } from '../core/serviceBotText.mjs';
import { t } from '../core/i18n/index.mjs';

export const SVC_PAGE = 20; // 한 번에 주는 실행 수(더 오래된 것은 before 로)
export const SVC_PAGE_BYTES = 150000; // 실행 목록 한 쪽의 크기(함께 싣는 다른 칸이 크면 그만큼 더 작게, fitRuns). 가장 긴 답(약 105KB)과 그 뒤의 새 실행이 한 쪽에 있어야 폰이 앞서 받은 실행과 이어 붙여요
const FACTS_RUNS = 8; // 목록의 상태 한 줄을 정하는 데 보는 최근 실행
const FACTS_MS = 60e3; // 서버 알림을 놓쳐도 이만큼 뒤에는 다시 읽어요
const LIVE = ['running', 'needs_owner', 'waiting_mac'];
const ENDED = ['done', 'failed', 'cancelled'];
const RUNS_ROOM = 120000; // 봇 하나를 열 때 가장 긴 답(약 105KB)과 그 뒤의 새 실행은 꼭 들어가게 남겨 두는 자리(확인할 것을 먼저 담되, 넘치는 것은 todo 로 이어서 받아요)
const TODO_BYTES = 60000; // 바깥에서 온 부탁 하나의 글. 더 길어 싣지 못한 부탁은 폰에서 승인하지 않아요(본 글만 승인)

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const bytes = (v) => Buffer.byteLength(JSON.stringify(v));
const small = (v, max) => (v && typeof v === 'object' && bytes(v) <= max ? v : undefined);
const drop = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** 다른 사람이 봇을 부른 글(줄의 제목으로 보일 앞부분) */
const saidView = (v) => (v && str(v.text, 300) ? { who: str(v.who, 80), text: str(v.text, 300) } : undefined);

/** 실행 하나를 폰 모양으로. brief: 목록의 마지막 일(글을 짧게) */
export function runView(r, { brief = false } = {}) {
  const s = r.summary && typeof r.summary === 'object' ? r.summary : null;
  return drop({
    id: r.id, askId: str(r.request, 40) || undefined, kind: str(r.kind, 20), state: str(r.state, 20), roomId: r.roomId ?? null, triggerId: r.triggerId ?? null, error: str(r.error, 80), platform: str(r.platform, 40),
    createdAt: r.createdAt || null, startedAt: r.startedAt || null, endedAt: r.endedAt || null, ext: small(r.ext, 1500),
    summary: s ? drop({
      text: str(s.text, brief ? 300 : RUN_TEXT_MAX), cut: (!brief && s.cut === true) || undefined, ask: str(s.ask, brief ? 300 : 4000) || undefined, said: saidView(s.said), why: str(s.why, 500) || undefined, error: str(s.error, 80) || undefined, note: brief ? undefined : str(s.note, 1000) || undefined,
      pr: !brief && s.pr && typeof s.pr === 'object' ? { url: str(s.pr.url, 500), number: Number(s.pr.number) || 0 } : undefined,
      ...(brief ? {} : { branch: str(s.branch, 200) || undefined, files: Number(s.files) || undefined }),
      l10n: small(s.l10n, 3000), upkeep: small(s.upkeep, 1500),
      look: s.look?.suggestions?.length ? { n: s.look.suggestions.length } : undefined, setups: s.setups?.length ? s.setups.length : undefined,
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
 * @param {object} o
 * @param {ReturnType<import('./serviceBots/ipc.mjs').createSvcIpc>} o.ipc
 * @param {{ asks: () => object[], allowed: (grant: object) => Promise<boolean>, decline: (grant: object) => Promise<void> }} [o.autoConsent] serviceBots/autoConsent.mjs
 * @param {(botId: number) => void} [o.changed] 폰에서 봇의 상태를 바꿈(Mac 화면이 다시 읽게)
 * @param {() => string} [o.session] 로그인·서버가 바뀌면 달라지는 값(앞 계정의 기억을 쓰지 않게)
 */
export function createRemoteSvc({ ipc, autoConsent = null, changed = () => {}, session = () => '', now = Date.now }) {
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
    const memoryView = (c) => drop({ lines: (c.lines || []).map((l) => ({ t: l.t === '+' ? '+' : '-', s: String(l.s ?? '') })), added: Number(c.added) || 0, removed: Number(c.removed) || 0, mark: str(c.mark, 80), cut: c.cut === true || undefined });
    const all = [...ext.map((a) => ['asks', () => extView(a, TODO_BYTES)]), ...inbox.filter((i) => ['expired', 'failed'].includes(i.state)).map((i) => ['missed', () => missedView(i)]),
      ...(bot.memoryReview === true ? [['memory', () => memoryView(bot.memoryChanged || {})]] : [])];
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
            ...botView(b), active: activeOf(b.id), asks: (ext.get(b.id) || []).filter((a) => a.state === 'pending').length + (b.memoryReview === true ? 1 : 0), ...(f ? {} : { unread: true }), next: f ? nextOf(f.triggers) : null,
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
      const top = { bot: { ...botView(bot), purpose: str(bot.settings?.purpose, 200), next: nextOf(triggers) }, active, triggers: triggers.map(triggerView), consent: askOf(botId) };
      return pageOf({ ...top, todo: todoOf(bot, ext.get(botId) || [], items, 0, REMOTE_PAGE_BYTES - bytes(top) - 1000 - RUNS_ROOM) });
    },
    /** 봇 하나를 열 때 다 싣지 못한 확인할 것: from(앞 답의 rest)부터 */
    async todo(botId, from) {
      mine();
      const [bot, ext, items] = await Promise.all([ipc.get(botId), extOf(), ipc.inbox(botId).catch(() => [])]);
      return { todo: todoOf(bot, ext.get(botId) || [], items, from, REMOTE_PAGE_BYTES - 1000) };
    },
    ask: (botId, text, askId) => once(askId, () => ipc.ask(botId, { text }, askId)),
    runNow: (botId, askId) => once(askId, () => ipc.runNow(botId, {}, askId)),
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
