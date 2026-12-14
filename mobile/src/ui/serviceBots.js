// 폰의 서비스 봇(서비스 봇 설계안 7.8, 결정 7·8): 보기·두기·빼기·승인·[멈춤]·둘러보기 제안 [시키기]·[넘기기](승인과 같은 답하기)만 해요. 만들기·대화로 설정·트리거 고치기·연결·기억·권한 방식은 Mac 에서.
// 여기는 화면 없는 계산과 자료(서버 GET /api/svc-bots…)만 둬요. 화면은 ServiceBots.jsx, 시험은 test/service-bots.test.mjs.
// 글·계산은 Mac 과 같은 것을 가져다 써요(@app/lib/serviceBots.js, @core/serviceBotText.mjs).
import { askKindName, nextText } from '@app/lib/serviceBots.js';
import { t } from '@core/i18n/index.mjs';

const SUBJ = '이/가'; // hangul-ok: josa patterns for the ko helper (never shown)
const OBJ = '을/를'; // hangul-ok: josa pattern for the ko helper (never shown)
import { josa } from '@core/roomTerms.mjs';
import { suggestionAsk } from '@core/serviceBotAuto.mjs';
import { runSummaryView } from '@core/serviceBotText.mjs';

// 실행 줄 글·묶음 계산은 Mac 홈 카드와 같은 함수(@app/lib/serviceBots.js)를 그대로 써요
export { RUN_KIND, endedRuns, liveRuns, runStateText, runTitle, upcoming } from '@app/lib/serviceBots.js';
const LIVE = ['running', 'needs_owner'];
const ENDED = ['done', 'failed', 'cancelled'];
const RUNS_LIMIT = 30;

/** 서버가 서비스 봇을 켠 계정인지(Mac 과 같은 features.serviceBots) */
export const svcEnabled = (user) => user?.features?.serviceBots === true;

/** 승인 대기 가운데 서비스 봇 실행의 것(원격 승인 항목에 svcBot 이 실려 옴, app/electron/remoteAi.mjs) */
export const svcApprovals = (list) => (list || []).filter((a) => a?.svcBot && Number.isSafeInteger(Number(a.svcBot.botId)));
/**
 * "내 확인 필요" 카드의 어디서: 채널 실행이면 그 채널 이름, 채널 없는 실행이면 Mac 이 실은 깨운 것("GitHub 이벤트(CI 실패) · owner/api#12"·"예약"),
 * 옛 Mac(where 없음)은 예전처럼 방 이름·"봇 대화".
 */
export function askWhere(a, title = () => '') {
  const roomId = a?.scope?.roomId;
  if (roomId) return title(roomId) || a.roomTitle || '';
  if (a?.svcBot?.where) return String(a.svcBot.where);
  return a?.roomTitle || t('bots.runKind.chat');
}

/** 확인 항목의 종류 이름: "PC 작업 확인" · "명령 실행 승인" · "파일 수정 승인" · "<도구> 승인"(Mac 과 같은 함수 askKindName) */
export const askKind = (a) => askKindName(a);

/**
 * 확인 카드의 한 줄 질문(설계안 7.8 "질문 한 줄 + 단추 한두 개"): 명령이면 첫 줄 명령, PC 작업이면 "이 Mac에서 일해도 될까요?".
 * → { code: 코드 모양으로 보일 조각(없으면 ''), text: 질문 }
 */
export function askQuestion(a) {
  const first = String(a?.detail || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
  if (a?.svcBot?.pcWork) return { code: '', before: '', text: t('mobile.svc.askPc', { name: botNameOf(a), subject: `${botNameOf(a)}${josa(botNameOf(a), SUBJ)}` }) };
  if ((a?.tool === 'Bash' || a?.act === 'command') && first) {
    const [before, after] = t('mobile.svc.askCmd', { code: '\u0001' }).split('\u0001'); // 명령(코드 모양)이 문장 어디에 오는지는 언어가 정해요
    return { code: first.length > 48 ? `${first.slice(0, 47)}…` : first, before, text: after };
  }
  if (a?.act === 'file' || ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(a?.tool)) return { code: '', before: '', text: t('mobile.svc.askFile') };
  const tool = a?.tool || t('ai.parts.tool');
  return { code: '', before: '', text: t('mobile.svc.askTool', { name: tool, object: josa(tool, OBJ) }) };
}
export const botNameOf = (a) => String(a?.svcBot?.botName || '').trim() || t('chat.msg.svcBot');

/** 승인 시트 제목(목업 34): "CI 지킴이가 명령을 실행하려고 해요" · "… 이 Mac에서 일하려고 해요" */
export function askSheetTitle(a) {
  const name = botNameOf(a);
  const p = { name, subject: `${name}${josa(name, SUBJ)}` };
  if (a?.svcBot?.pcWork) return t('mobile.svc.titlePc', p);
  if (a?.tool === 'Bash' || a?.act === 'command') return t('mobile.svc.titleCmd', p);
  if (a?.act === 'file' || ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(a?.tool)) return t('mobile.svc.titleFile', p);
  return t('mobile.svc.titleTool', p);
}

/**
 * 봇 상태 칩(목업 32): 확인 필요 > 일하는 중 > 기다리는 중 > 멈춤 > 다음 실행 > 둔 곳.
 * → { key, tone: 'warn'|'acc'|'bad'|'', text }
 */
export function botChip(bot, { asks = 0, runs = [], next = '' } = {}, now = Date.now()) {
  if (asks > 0) return { key: 'asks', tone: 'warn', text: t('nav.rail.needsReview') };
  if (runs.some((r) => LIVE.includes(r.state))) return { key: 'running', tone: 'acc', text: t('home.board.working') };
  if (runs.some((r) => r.state === 'waiting_mac')) return { key: 'waiting', tone: '', text: t('chat.turn.waiting') };
  if (bot?.state === 'paused') return { key: 'paused', tone: '', text: t('ai.status.stopped') };
  if (runs[0]?.state === 'failed') return { key: 'failed', tone: 'bad', text: t('mobile.svc.chipFailed') };
  if (next) return { key: 'next', tone: '', text: t('mobile.svc.chipNext', { when: nextText(next, now) }) };
  return { key: 'idle', tone: '', text: bot?.places?.length ? t('mobile.svc.chipPlaced', { n: bot.places.length }) : t('bots.status.noPlaces') };
}

/** 켜 둔 예약 트리거의 다음 실행 시각(봇이 멈췄으면 없음) */
export function nextOf(bot, triggers = []) {
  if (bot?.state === 'paused') return '';
  return triggers.filter((t) => t.kind === 'schedule' && t.state === 'on' && t.nextAt).map((t) => t.nextAt).sort()[0] || '';
}

/** 실행하지 못한 요청(만료·실패): 봉한 채 7일 동안 [다시 보내기] */
export const missedOf = (inbox = []) => (inbox || []).filter((i) => ['expired', 'failed'].includes(i.state));
/**
 * "내 확인 필요" 수(에이전트 탭의 서비스 봇 칩과 서비스 봇 칸 머리가 같은 규칙): 서비스 봇 승인 + 기다리는 외부 요청 + 실행하지 못한 요청(다시 보내기).
 * snap: svcStore 스냅숏({ bots, extAsks, inbox })
 */
export function needCount(approvals = [], snap = {}) {
  const missed = (snap?.bots || []).reduce((n, b) => n + missedOf(snap?.inbox?.[b.id]).length, 0);
  return svcApprovals(approvals).length + (snap?.extAsks || []).filter((a) => a.state === 'pending').length + missed;
}

/**
 * [두기] 시트(목업 35): 내가 구성원인 채널·다이렉트 메시지만(보관한 곳 빼고). 한 곳에 내 봇은 하나까지라 다른 내 봇이 있으면 "바꿔요".
 * myBots: 내 봇들(places 가 있음). → [{ room, state: 'here'|'replace'|'free', other: 바꿀 내 봇 이름 }]
 */
export function placeChoices(rooms = [], bot, myBots = []) {
  const placedBy = new Map();
  for (const b of myBots) for (const p of b.places || []) placedBy.set(p.roomId, b);
  return rooms.filter((r) => r.joined !== false && !r.archived).map((room) => {
    const owner = placedBy.get(room.id);
    if (owner?.id === bot.id) return { room, state: 'here', other: '' };
    if (owner) return { room, state: 'replace', other: owner.name };
    return { room, state: 'free', other: '' };
  }).sort((a, b) => rank(a) - rank(b)); // 지금 둔 곳 → 바꿀 곳 → 채널 → 다이렉트 메시지(목업 35 차례)
}
const rank = (c) => (c.state === 'here' ? 0 : c.state === 'replace' ? 1 : c.room.dm ? 3 : 2);
/** [두기] 시트 줄 아래 작은 글 */
export const placeNote = (c) => (c.state === 'here' ? t('mobile.svc.placeHere') : c.state === 'replace' ? t('mobile.svc.placeReplace', { name: c.other, object: josa(c.other, OBJ) }) : '');

/** 시트·목록에 보일 방 이름(다이렉트 메시지는 "○○ 님과의 다이렉트 메시지") */
export const placeName = (room) => (room?.dm ? t('mobile.rooms.dmLabel', { title: room.title || room.dm?.name || '' }) : room?.title || t('room.unnamedChannel'));

/**
 * 서비스 봇 자료: 내 봇 목록(잠긴 설정은 이 폰 열쇠로 풀어 플랫폼만 봄)·트리거·최근 실행(요약을 풀어 봄)·실행하지 못한 요청.
 * 서버 실시간 알림(svc.changed·svc.run·방 이벤트 svc.placed)과 앱이 앞에 올 때 다시 읽어요. 로그인(room)마다 하나.
 */
export class SvcStore {
  constructor(room) {
    this.room = room;
    this.epoch = room.epoch;
    this.state = { bots: null, triggers: {}, runs: {}, inbox: {}, extAsks: [], extError: '', extLoading: true, error: '' };
    this.extRequest = 0;
    this.extActions = new Set();
    this.subs = new Set();
    this.started = false;
    this.onEvent = (msg) => {
      if (msg?.type === 'svc.changed' && Number.isSafeInteger(msg.botId)) void this.loadBot(msg.botId, { bot: true });
      else if ((msg?.type === 'svc.inbox') && Number.isSafeInteger(msg.botId)) void this.loadBot(msg.botId);
      else if (msg?.type === 'svc.extAsk') void this.loadExtAsks();
      else if (msg?.type === 'svc.run' && msg.run?.botId) {
        const r = msg.run;
        const list = this.state.runs[r.botId] || [];
        const next = list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? { ...x, ...r } : x)) : [r, ...list];
        this.set({ runs: { ...this.state.runs, [r.botId]: next } });
        if (ENDED.includes(r.state)) void this.loadBot(r.botId); // 끝난 실행의 잠긴 요약은 다시 읽어야 받아요
      } else if (msg?.type === 'event' && msg.event === 'svc.placed') void this.load();
      else if (msg?.type === 'hello') void this.load();
    };
    this.onFront = () => { void this.load(); };
  }
  subscribe = (fn) => {
    this.subs.add(fn);
    if (!this.started) {
      this.started = true;
      this.room.on?.('event', this.onEvent);
      this.room.on?.('foreground', this.onFront);
      void this.load();
    }
    return () => {
      this.subs.delete(fn);
      if (!this.subs.size && this.started) { this.started = false; this.room.off?.('event', this.onEvent); this.room.off?.('foreground', this.onFront); }
    };
  };
  snapshot = () => this.state;
  set(patch) { this.state = { ...this.state, ...patch }; for (const fn of this.subs) fn(); }
  open(body, key, rev) { return typeof this.room.openSvcSealed === 'function' ? this.room.openSvcSealed(body, key, rev) : null; }
  botView(b) {
    const { sealed, ...rest } = b;
    const settings = sealed ? this.open(sealed, `svcbot:${b.id}`, b.rev) : null;
    const str = (k) => (typeof settings?.[k] === 'string' ? settings[k] : '');
    // 봇 대화의 칩·설정 묶음이 보는 값(플랫폼·모델·추론 강도·권한 방식·목적). 폴더·저장소 같은 이 Mac 값은 두지 않아요.
    return { ...rest, platform: str('platform'), settings: settings ? { platform: str('platform'), model: str('model'), effort: str('effort'), permission: str('permission') || 'ask', purpose: str('purpose') } : null };
  }
  async load() {
    try {
      const { bots = [] } = await this.room.api('GET', '/api/svc-bots');
      const list = bots.map((b) => this.botView(b));
      this.set({ bots: list, error: '' });
      await Promise.all([...list.map((b) => this.loadBot(b.id)), this.loadExtAsks()]);
    } catch (e) {
      this.set({ bots: this.state.bots || [], error: e?.message || t('bots.loadFailed') });
    }
  }
  async loadBot(id, { bot = false } = {}) {
    if (bot) {
      try {
        const out = await this.room.api('GET', `/api/svc-bots/${id}`);
        const view = this.botView(out.bot);
        const list = this.state.bots || [];
        this.set({ bots: list.some((b) => b.id === id) ? list.map((b) => (b.id === id ? view : b)) : [...list, view] });
      } catch (e) {
        if (e?.status === 404) { this.set({ bots: (this.state.bots || []).filter((b) => b.id !== id) }); return; }
      }
    }
    const [trg, r, i] = await Promise.all([
      this.room.api('GET', `/api/svc-bots/${id}/triggers`).catch(() => null),
      this.room.api('GET', `/api/svc-bots/${id}/runs?limit=${RUNS_LIMIT}`).catch(() => null),
      this.room.api('GET', `/api/svc-bots/${id}/inbox`).catch(() => null),
    ]);
    const patch = {};
    if (trg) patch.triggers = { ...this.state.triggers, [id]: (trg.triggers || []).map(({ sealed, ...x }) => x) }; // 지시문은 폰에서 보이지 않아요(Mac 트리거 탭)
    if (r) patch.runs = { ...this.state.runs, [id]: (r.runs || []).map((x) => ({ ...x, summary: x.summary ? runSummaryView(this.open(x.summary, `svcrun:${x.id}`, 1), t) : null })) };
    if (i) patch.inbox = { ...this.state.inbox, [id]: i.inbox || i.items || [] };
    if (Object.keys(patch).length) this.set(patch);
  }
  /**
   * 외부 요청(PR 8): 목록 밖 사람의 부르기·고리 한도 멈춤. 봉한 본문을 이 폰 열쇠로 풀어 첫 줄(preview)만 둬요.
   * 서버가 외부 연결을 켜지 않았으면(features.svcBotConnectors 없음) 404 라 빈 목록이에요.
   */
  async loadExtAsks() {
    const request = ++this.extRequest;
    let r;
    try {
      r = await this.room.api('GET', '/api/svc-bots/ext-asks');
    } catch (e) {
      if (request !== this.extRequest) return;
      if (e?.status === 404) this.set({ extAsks: [], extError: '', extLoading: false });
      else this.set({ extError: t('mobile.svc.extReloadFailed'), extLoading: false });
      return;
    }
    if (request !== this.extRequest) return;
    const asks = (r?.asks || []).map(({ sealedPayload, ...a }) => {
      const v = typeof this.room.openSvcInbox === 'function' ? this.room.openSvcInbox(sealedPayload, a.botId, a.id) : null;
      return { ...a, preview: String(v?.text || '').replace(/\s+/g, ' ').trim().slice(0, 300) };
    });
    this.set({ extAsks: asks, extError: '', extLoading: false });
  }
  /** [이번만 실행]·[늘 허용]·[무시](폰에서도 고를 수 있어요, 설계안 6.2.1) */
  async actExt(id, action) {
    if (this.extActions.has(id)) return false;
    this.extActions.add(id);
    try {
      await this.room.api('POST', `/api/svc-bots/ext-asks/${id}`, { action });
      this.set({ extAsks: this.state.extAsks.filter((a) => a.id !== id) });
      await this.loadExtAsks();
      return true;
    } finally { this.extActions.delete(id); }
  }
  // ---------- 폰에서 하는 일(결정 7): 봇 멈춤·다시 켜기, 트리거 켜기·멈춤, 두기·빼기, 다시 보내기
  async setBotState(id, state) { await this.room.api('PATCH', `/api/svc-bots/${id}`, { state }); await this.loadBot(id, { bot: true }); }
  async setTriggerState(botId, tid, state) { await this.room.api('PATCH', `/api/svc-bots/${botId}/triggers/${tid}`, { state }); await this.loadBot(botId); }
  async place(roomId, botId) { await this.room.api('PUT', `/api/rooms/${roomId}/svc-bots/mine`, { botId }); }
  async unplace(roomId, botId) { await this.room.api('DELETE', `/api/rooms/${roomId}/svc-bots/${botId}`); }
  /** 봇 대화로 시키기(폰의 봇 대화, roomId 는 결과 올릴 곳) */
  async ask(botId, text, roomId = null) { const r = await this.room.svcAsk(botId, { text, roomId }); await this.loadBot(botId); return r; }
  /** 봇 설정 일부 바꾸기(칩·설정 카드): 이 폰 열쇠로 다시 잠가 저장해요(session.svcSaveSettings) */
  async saveSettings(botId, patch) { await this.room.svcSaveSettings(botId, patch); await this.loadBot(botId, { bot: true }); }
  async retry(botId, inboxId) {
    const item = this.state.inbox[botId]?.find((x) => x.id === inboxId);
    if (!item?.kind || item.botId !== botId || this.room.epoch !== this.epoch) throw new Error(t('mobile.aiConsent.changed'));
    if (['mention', 'chat', 'manual'].includes(item.kind)) await this.room.authorizeService(botId, item.roomId);
    await this.room.api('POST', `/api/svc-bots/inbox/${inboxId}/retry`);
    await this.loadBot(botId);
  }
  /**
   * 둘러보기 제안에 답하기: 'dismissed'([넘기기]) · 'asked'([시키기] = 제안을 봇 대화로 보냄, 주인이 시킨 일). Mac 홈(ServiceBotAuto.jsx actSuggestion)과 같은 순서·같은 글.
   * 보내는 글은 core/serviceBotAuto.mjs suggestionAsk, 봉한 본문은 core/serviceBotInbox.mjs chatAskBody(Mac 과 같은 함수).
   */
  async suggest(botId, s, action) {
    if (action === 'asked') await this.room.svcAsk(botId, suggestionAsk(s));
    await this.room.api('POST', `/api/svc-bots/runs/${s.runId}/marks`, { key: `s${s.index}`, value: action });
    await this.loadBot(botId);
  }
}
const stores = new WeakMap();
/** 로그인(room 다리)마다 하나인 자료. 계정을 바꾸면 room.epoch 가 바뀌어 새로 만들어요. */
export function svcStore(room) {
  const had = stores.get(room);
  if (had && had.epoch === room.epoch) return had.store;
  const store = new SvcStore(room);
  stores.set(room, { epoch: room.epoch, store });
  return store;
}

/**
 * 한 채널·다이렉트 메시지에 둔 서비스 봇과 진행 중인 실행(GET /api/rooms/:id/svc-bots). 채널 글의 진행 카드·멘션 후보·방 정보가 써요.
 * 방 이벤트 svc.placed 면 다시 읽고 svc.run 이면 그 실행을 고쳐요. → 구독 함수 + 지금 값
 */
export class RoomSvc {
  constructor(room, roomId) {
    this.room = room;
    this.roomId = Number(roomId);
    this.state = { bots: [], runs: new Map(), loaded: false };
    this.subs = new Set();
    this.onEvent = (msg) => {
      if (msg?.type !== 'event' || Number(msg.roomId) !== this.roomId) return;
      if (msg.event === 'svc.placed') void this.load();
      if (msg.event === 'svc.run' && msg.data?.id) {
        const runs = new Map(this.state.runs);
        runs.set(msg.data.id, { ...(runs.get(msg.data.id) || {}), ...msg.data });
        this.set({ runs });
      }
    };
  }
  subscribe = (fn) => {
    this.subs.add(fn);
    if (this.subs.size === 1) { this.room.on?.('event', this.onEvent); void this.load(); }
    return () => { this.subs.delete(fn); if (!this.subs.size) this.room.off?.('event', this.onEvent); };
  };
  snapshot = () => this.state;
  set(patch) { this.state = { ...this.state, ...patch }; for (const fn of this.subs) fn(); }
  async load() {
    try {
      const r = await this.room.api('GET', `/api/rooms/${this.roomId}/svc-bots`);
      const runs = new Map(this.state.runs);
      for (const x of r?.runs || []) runs.set(x.id, x);
      this.set({ bots: Array.isArray(r?.bots) ? r.bots : [], runs, loaded: true });
    } catch { this.set({ loaded: true }); }
  }
}

// ---------- 실행 기록(실행한 Mac 에만 있음, 원격 svcBots.runLog)

// 실행 기록 안내 글은 사전(mobile.svc.logOffline · mobile.svc.logNone)에서 읽어요

/**
 * 실행 기록을 실행한 Mac 에서 받아요. 켜진 Mac 마다 차례로 묻고(not_host 면 다음 Mac), 그 Mac 에서 쪽(part)을 이어 붙여요.
 * remote: { macs: [{ sid, online }], svcBots: { runLog(macSid, botId, runId, part) } }
 * → { log: { steps, text, …, cut? } } · { none: true }(실행한 Mac 에 기록이 없음) · { offline: true }(실행한 Mac 이 꺼짐)
 * 기록이 큰 경우를 위해 쪽 수는 Mac 이 정하고(1 + 글 40,000자마다 1), 여기서는 RUN_LOG_PARTS_MAX 쪽까지만 받아요.
 */
export const RUN_LOG_PARTS_MAX = 12;
export async function loadRunLog(remote, botId, runId) {
  const macs = (remote?.macs || []).filter((m) => m.online);
  for (const mac of macs) {
    let first;
    try {
      first = await remote.svcBots.runLog(mac.sid, botId, runId, 0);
    } catch (e) {
      if (['not_host', 'bad_op', 'offline', 'timeout'].includes(e?.code)) continue; // 이 Mac 은 아님(옛 Mac 은 bad_op)
      throw e;
    }
    if (!first?.log) return { none: true };
    const parts = Math.min(Number(first.parts) || 1, RUN_LOG_PARTS_MAX);
    let text = '';
    for (let part = 1; part < parts; part += 1) text += String((await remote.svcBots.runLog(mac.sid, botId, runId, part))?.text || '');
    const cut = !!first.log.cut || (Number(first.parts) || 1) > RUN_LOG_PARTS_MAX;
    return { log: { ...first.log, text, ...(cut ? { cut: true } : {}) } };
  }
  return { offline: true };
}

// ---------- 기억 정리 [되돌리기](PR 13, 봇 폴더는 실행 Mac 에만 있음, 원격 svcBots.revertUpkeep)

/**
 * 켜진 Mac 마다 차례로 물어 실행 Mac 이 되돌려요(not_host·옛 Mac 의 bad_op 이면 다음 Mac).
 * → { reverted: true } · { offline: true }(실행 Mac 이 꺼짐). 정리 뒤 기억이 더 바뀌었으면 code changed_since 오류(force 로 다시)
 */
export async function revertUpkeepOnMac(remote, botId, runId, force = false) {
  for (const mac of (remote?.macs || []).filter((m) => m.online)) {
    try {
      return await remote.svcBots.revertUpkeep(mac.sid, botId, runId, force);
    } catch (e) {
      if (['not_host', 'bad_op', 'offline', 'timeout'].includes(e?.code)) continue;
      throw e;
    }
  }
  return { offline: true };
}

/**
 * 당겨서 새로고침(U-119): 서비스 봇 자료(봇·트리거·실행·받은 요청·외부 요청)를 다시 받아요. 받지 못하면 던져요(보이던 자료는 그대로).
 * 서비스 봇 칸·대기 목록은 까닭을 그 칸의 실패 줄(SvcRefreshError)이 보여 줘서 당기기 실패 줄을 따로 그리지 않아요(failLine: false).
 */
export async function pullSvc(room) {
  const store = svcStore(room);
  await store.load();
  const st = store.snapshot();
  if (st.error || st.extError) throw new Error(st.error || st.extError);
}
