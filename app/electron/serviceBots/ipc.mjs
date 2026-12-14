// 서비스 봇 화면(4단계)이 메인 프로세스에 부탁할 일. 화면(렌더러)은 열쇠가 없어서, 잠긴 값(봇 설정·트리거 지시문·실행 요약)을 풀고 잠그는 일은 모두 여기서 해요.
// main.mjs 가 handle('svcBots:…') 로 이어 줘요(값 확인은 여기서, 승인의 "직접 누름" 확인은 main.mjs 에서).
// 실시간 서버 알림(svc.changed·svc.inbox·svc.run·방 이벤트 svc.placed·svc.run)은 지금처럼 server:event 로 화면에 가요.
// 이 Mac 의 실행 진행(svcBots:active)·확인 필요(svcBots:asks)·안내(svcBots:notice)는 main.mjs 가 실행기 이벤트로 보내요.
// 시험: test/serviceBotRunner.test.mjs (IPC 시험)
import { openOwned, sealOwned } from '../../core/sealed.mjs';
import { cleanSettings } from './policy.mjs';
import { chatAskBody, manualAskBody, openInbox } from '../../core/serviceBotInbox.mjs';
import { newRemoteId } from '../../core/remote.mjs';
import { uncertainPost } from '../postReceipt.mjs';
import { MAX_RUNS, MAX_RUNS_RANGE } from './runner.mjs';
import { parseClientJson } from './google/oauth.mjs';
import { runSummaryView } from '../../core/serviceBotText.mjs';
import { t } from '../../core/i18n/index.mjs';
import { localError } from '../localError.mjs';

const TEXT_MAX = 20000;
const bad = (message) => Object.assign(new Error(message), { code: 'bad_request', local: true });
export const botNo = (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw bad(t('main.ipc.botNumberIsntValid'));
  return n;
};
const revNo = (v) => {
  if (!Number.isSafeInteger(v) || v < 0) throw bad(t('main.app.versionNumberIsntValid'));
  return v;
};
const pageOf = ({ before, limit } = {}) => {
  const q = new URLSearchParams();
  if (Number.isSafeInteger(before) && before > 0) q.set('before', String(before));
  if (Number.isSafeInteger(limit) && limit > 0) q.set('limit', String(Math.min(limit, 200)));
  const s = q.toString();
  return s ? `?${s}` : '';
};

/**
 * @param {object} d
 * @param {(m:string, p:string, b?:any) => Promise<any>} d.api
 * @param {() => object|null} d.me 내 열쇠
 * @param {() => string} d.device · @param {() => string} [d.deviceName]
 * @param {import('./runner.mjs').SvcRunner} d.runner · @param {import('./home.mjs').SvcHome} d.home
 * @param {(approvalId:number, answer:string) => boolean} d.respond main.mjs 의 승인 대기 목록에 답
 * @param {{ get:() => number, set:(n:number) => void }} [d.maxRuns] 이 Mac 의 동시 실행 수(설정 저장소 svcBotsMaxRuns)
 * @param {import('./google/service.mjs').GoogleService} [d.google] 이 Mac 의 Google 연결(PR 12)
 * @param {import('./google/poller.mjs').GooglePoller} [d.googlePoller] · @param {ReturnType<import('./google/gcloud.mjs').createGcloud>} [d.gcloud]
 */
export function createSvcIpc(d) {
  const me = () => {
    const k = d.me();
    if (!k) throw Object.assign(localError(t('main.ipc.stillGettingReadyTry')), { code: 'keys_waiting' });
    return k;
  };
  const google = () => {
    if (!d.google) throw Object.assign(localError(t('main.ipc.googleConnectionsCantUsed')), { code: 'no_google' });
    return d.google;
  };
  const openSettings = (bot, keys) => {
    if (!bot.sealed) return { settings: null, settingsError: false };
    // settingsUnsigned: 주인 서명이 없는 설정(옛 앱이 저장함). 실행 Mac 은 다시 저장할 때까지 안전 모드로만 돌려요.
    try { const o = openOwned(bot.sealed, keys, { key: `svcbot:${bot.id}`, rev: bot.rev }); return { settings: cleanSettings(o.value), settingsError: false, ...(o.signed ? {} : { settingsUnsigned: true }) }; } catch { return { settings: null, settingsError: true }; }
  };
  const botView = (bot, keys) => {
    const { sealed, ...rest } = bot;
    let local = {};
    try { local = d.home.state(bot.id); } catch {}
    return { ...rest, ...openSettings({ ...bot, sealed }, keys), thisMac: bot.hostDevice === d.device(), memoryReview: local.memoryReview === true };
  };
  const openSummary = (run, keys) => {
    if (!run.summary) return null;
    // 결과 글·덧붙임 글은 이 Mac 화면의 언어로(잠근 번역 재료가 있는 요약만, core/serviceBotText.mjs)
    try { return runSummaryView(openOwned(run.summary, keys, { key: `svcrun:${run.id}`, rev: 1 }).value, t); } catch { return null; }
  };
  const requireSameUser = (keys) => {
    const current = me();
    if (current.userId !== keys.userId || current.publicKey !== keys.publicKey) throw bad(t('main.app.accountChangedSoPrevious'));
  };
  const patchSettings = async (botId, settings, baseRev, { name, handle } = {}, keys = me()) => {
    const id = botNo(botId);
    const rev = revNo(baseRev);
    const clean = cleanSettings(settings);
    // 주인 서명을 더해 잠가요(실행 Mac 은 서명이 확인된 설정만 주인 방식에 써요, core/sealed.mjs sealOwned)
    const sealed = sealOwned(clean, keys, { key: `svcbot:${id}`, rev: rev + 1 });
    const fields = { ...(name === undefined ? {} : { name }), ...(handle === undefined ? {} : { handle }) };
    const { bot } = await d.api('PATCH', `/api/svc-bots/${id}`, { ...fields, sealed, baseRev: rev });
    requireSameUser(keys);
    // 이 Mac 에서 주인이 고른 권한 방식이라 이 Mac 에서는 실행 전에 다시 묻지 않아요(runner.mjs #permissionCheck)
    d.runner?.notePermission?.(id, clean.permission);
    return botView(bot, keys);
  };
  const triggerText = (text, replyConfirm) => {
    const instructions = typeof text === 'string' ? text.replace(/\r\n?/g, '\n').trim() : '';
    if (instructions.length > TEXT_MAX) throw bad(t('main.ipc.instructionsTooLong'));
    return { instructions, ...(replyConfirm === false ? { replyConfirm: false } : {}) };
  };
  const patchTrigger = (path, triggerId, body, value, baseRev, keys) => {
    const tid = botNo(triggerId);
    if (!value) return d.api('PATCH', `${path}/${tid}`, body);
    const rev = revNo(baseRev);
    const sealed = sealOwned(value, keys, { key: `svctrig:${tid}`, rev: rev + 1 });
    return d.api('PATCH', `${path}/${tid}`, { ...body, sealed, baseRev: rev });
  };
  return {
    /** 이 Mac 표시(봇을 만들 때 hostDevice 로 보냄)와 이름 */
    device: () => ({ device: d.device(), name: d.deviceName ? d.deviceName() : '', ...(d.session ? { session: d.session() } : {}) }),
    /** 내 봇 목록(설정을 푼 값 · 이 Mac 이 실행 Mac 인지 · 기억 확인 필요) */
    async list() {
      const keys = me();
      const { bots = [] } = await d.api('GET', '/api/svc-bots');
      return bots.map((b) => botView(b, keys));
    },
    async get(botId) {
      const { bot } = await d.api('GET', `/api/svc-bots/${botNo(botId)}`);
      return botView(bot, me());
    },
    /** 새 봇과 봉한 초기 설정을 버튼을 누른 한 요청에서 저장해요. */
    async createServiceBot({ name, handle, settings, triggers, expectedSession } = {}) {
      const keys = me();
      const session = d.session?.();
      const checkSession = () => {
        if (session !== expectedSession || session !== d.session?.()) throw Object.assign(localError(t('main.ipc.signStatusChangedSo')), { code: 'session_changed' });
        requireSameUser(keys);
      };
      checkSession();
      if (triggers !== undefined && (!Array.isArray(triggers) || triggers.length > 16)) throw bad(t('main.ipc.startingTriggerListIsnt'));
      const { bot } = await d.api('POST', '/api/svc-bots', { name, handle, hostDevice: d.device() });
      checkSession();
      let saved = botView(bot, keys);
      try {
        saved = await patchSettings(bot.id, { ...settings, permission: 'ask' }, bot.rev, {}, keys);
        checkSession();
        if (triggers) {
          const path = `/api/svc-bots/${bot.id}/triggers`;
          for (const { instructions, ...body } of triggers) {
            const { trigger } = await d.api('POST', path, body);
            checkSession();
            if (instructions) {
              await patchTrigger(path, trigger.id, {}, triggerText(instructions), trigger.rev, keys);
              checkSession();
            }
          }
          // 폴더는 다음에 다시 준비할 수 있어요. 서버에 저장한 봇은 그대로 돌려줘요.
          const { bot: full } = await d.api('GET', `/api/svc-bots/${bot.id}`);
          checkSession();
          saved = botView(full, keys);
          if (full.hostDevice === d.device()) {
            try { d.home.ensure(full, saved.settings || cleanSettings({})); } catch {}
          }
        }
        return { bot: saved };
      } catch (e) {
        checkSession();
        return { bot: saved, setupError: e?.message || t('main.ipc.couldntSaveStartingSettings') };
      }
    },
    /** 봇 설정과 바뀐 이름·핸들을 한 PATCH로 저장해요(판이 다르면 409 stale). */
    saveSettings: (botId, settings, baseRev, fields) => patchSettings(botId, settings, baseRev, fields),
    /** 트리거 목록(지시문을 푼 값) */
    async triggers(botId) {
      const keys = me();
      const { triggers = [] } = await d.api('GET', `/api/svc-bots/${botNo(botId)}/triggers`);
      return triggers.map(({ sealed, ...t }) => {
        let instructions = '';
        let instructionsError = false;
        let replyConfirm = true; // 남이 시작한 실행의 원본 답을 보내기 전에 주인 확인(M3, 잠근 값에 false 일 때만 끔)
        if (sealed) { try { const v = openOwned(sealed, keys, { key: `svctrig:${t.id}`, rev: t.rev }).value; instructions = String(v?.instructions || ''); replyConfirm = v?.replyConfirm !== false; } catch { instructionsError = true; } }
        return { ...t, instructions, instructionsError, replyConfirm };
      });
    },
    /** 트리거 지시문 저장. o.replyConfirm: 원본 답 전 주인 확인(M3, 기본 켬 — false 만 잠가 둠) */
    async saveTriggerText(botId, triggerId, text, baseRev, o = {}) {
      const path = `/api/svc-bots/${botNo(botId)}/triggers`;
      return (await patchTrigger(path, triggerId, {}, triggerText(text, o?.replyConfirm), baseRev, me())).trigger;
    },
    /** 새 트리거는 받은 번호로 지시문을 봉해요. 기존 것은 일반 옵션과 함께 한 PATCH로 저장해요. */
    async saveTrigger(botId, triggerId, fields, o) {
      const path = `/api/svc-bots/${botNo(botId)}/triggers`;
      const value = o ? triggerText(o.text, o.replyConfirm) : null;
      const keys = value ? me() : null;
      // 평문 옵션에서 잠긴 값과 판은 받지 않아요. 이 IPC가 둘을 함께 만들어요.
      const { sealed, baseRev, ...body } = fields || {};
      if (triggerId !== null) return patchTrigger(path, triggerId, body, value, o?.baseRev, keys);
      const created = await d.api('POST', path, body).catch((e) => {
        if (body.creationId && uncertainPost(e)) throw Object.assign(new Error(e.message), { code: 'svc_trigger_create_uncertain' });
        throw e;
      });
      // 최초의 지시문 저장까지 끝났거나 다른 Mac이 먼저 저장했다면 재전송으로 덮지 않아요.
      if (!value || (created.replayed && created.trigger.rev > 0)) return created;
      requireSameUser(keys);
      try {
        const { configVersion } = created.trigger;
        const { trigger } = await patchTrigger(path, created.trigger.id, configVersion ? { configVersion } : {}, value, created.trigger.rev, keys);
        requireSameUser(keys);
        return { ...created, trigger };
      } catch (e) {
        requireSameUser(keys);
        return { ...created, setupError: e?.message || t('main.ipc.couldntSaveTriggerInstructions') };
      }
    },
    /** 실행 기록(서버) + 잠근 요약을 푼 값 */
    async runs(botId, page) {
      const keys = me();
      const { runs = [] } = await d.api('GET', `/api/svc-bots/${botNo(botId)}/runs${pageOf(page)}`);
      return runs.map(({ summary, ...r }) => ({ ...r, summary: openSummary({ ...r, summary }, keys) }));
    },
    /** 이 Mac 에 남은 실행 기록(단계·결과 전문). 다른 Mac 이 돌렸거나 열쇠가 없으면 null */
    runLog: (botId, runId) => d.home.readRunLog(botNo(botId), botNo(runId)),
    /** 기다리는 요청(본문 없이) */
    async inbox(botId) {
      return (await d.api('GET', `/api/svc-bots/${botNo(botId)}/inbox`)).items || [];
    },
    /** 만료·실패한 요청 다시 보내기(봉한 채 7일) */
    async retry(inboxId) {
      if (typeof inboxId !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(inboxId)) throw bad(t('main.remoteAi.requestNumberIsntValid'));
      return (await d.api('POST', `/api/svc-bots/inbox/${inboxId}/retry`)).item;
    },
    /** 이 Mac 에서 도는 실행 */
    active: () => d.runner.active(),
    /** 내 확인 필요(기한 없음) */
    asks: () => d.runner.asks(),
    /** 확인 필요에 답하기: once(허용)·deny(거절). 이미 끝났으면 false */
    approve(askId, answer) {
      const id = Number(askId);
      const ask = d.runner.asks().find((a) => a.id === id);
      if (!ask || !Number.isSafeInteger(ask.approvalId)) return false;
      if (!['once', 'deny'].includes(answer)) throw bad(t('main.ipc.answerIsntValid'));
      return d.respond(ask.approvalId, answer) === true;
    },
    /** [실행 멈추기] */
    cancel: (runId) => d.runner.cancel(botNo(runId)),
    /**
     * 봇 대화(설계안 7.3 대화 탭): 내 글을 내 공개 열쇠로 봉해 서버 대기열에 넣어요(서버는 풀지 못함). → { request, run }
     * roomId: 결과 올릴 곳(봇을 둔 곳만, 없으면 봇 대화에만 남음)
     * origin 'look': 둘러보기 제안 [시키기](core/serviceBotAuto.mjs suggestionAsk). 실행기가 남이 시작한 실행처럼 다뤄요(보안 리뷰 M4)
     */
    async ask(botId, { text, roomId = null, origin } = {}) {
      const id = botNo(botId);
      const room = roomId === null || roomId === undefined ? null : botNo(roomId);
      // 봉한 본문은 폰과 같은 함수로(core/serviceBotInbox.mjs chatAskBody)
      return d.api('POST', `/api/svc-bots/${id}/ask`, chatAskBody(me(), id, { text, roomId: room, origin }, newRemoteId()));
    },
    /** [지금 실행]: 봇의 목적대로 한 번(글은 없고 주인 서명만 봉해 실어요, core/serviceBotInbox.mjs manualAskBody). → { request, run } */
    async runNow(botId, { roomId = null } = {}) {
      const id = botNo(botId);
      const room = roomId === null || roomId === undefined ? null : botNo(roomId);
      return d.api('POST', `/api/svc-bots/${id}/ask`, manualAskBody(me(), id, { roomId: room }, newRemoteId()));
    },
    /** 이 Mac 의 동시 실행 수(설정 › 에이전트, 1~4, 기본 2) */
    maxRuns: () => {
      const n = Number(d.maxRuns?.get());
      return Number.isInteger(n) && n >= MAX_RUNS_RANGE[0] && n <= MAX_RUNS_RANGE[1] ? n : MAX_RUNS;
    },
    setMaxRuns(n) {
      if (!Number.isInteger(n) || n < MAX_RUNS_RANGE[0] || n > MAX_RUNS_RANGE[1]) throw bad(t('main.ipc.setNumberSimultaneousRuns', { min: MAX_RUNS_RANGE[0], max: MAX_RUNS_RANGE[1] }));
      d.maxRuns?.set(n);
      d.runner.wake?.();
      return n;
    },
    /** 봇 폴더 준비(만든 직후·기억 탭): 이 Mac 이 실행 Mac 이면 SOUL.md(목적에서)·MEMORY.md 를 만들어 둬요. → 기억 탭 값 */
    async prepare(botId) {
      const { bot } = await d.api('GET', `/api/svc-bots/${botNo(botId)}`);
      if (bot.hostDevice !== d.device()) throw Object.assign(localError(t('main.ipc.botFolderOnlyExists')), { code: 'not_host' });
      const { settings } = openSettings(bot, me());
      d.home.ensure(bot, settings || cleanSettings({}));
      return d.home.files(bot.id);
    },
    /**
     * 내 확인 필요의 외부 요청(PR 8, 설계안 6.2.1·7.7): 목록 밖 사람의 부르기·고리 한도에서 멈춘 요청.
     * 서버는 본문을 봉해 두어서 여기서 내 열쇠로 풀어 첫 줄(preview)만 화면에 줘요(봉한 본문은 넘기지 않음).
     */
    async extAsks() {
      const keys = me();
      const { asks = [] } = await d.api('GET', '/api/svc-bots/ext-asks');
      return asks.map(({ sealedPayload, ...a }) => {
        let preview = '';
        try {
          const v = openInbox(sealedPayload, keys, { botId: a.botId, inboxId: a.id }).value;
          preview = String(v?.text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
        } catch {}
        return { ...a, preview };
      });
    },
    /** 외부 요청에 답하기: once([이번만 실행], 안전 모드)·always([늘 허용])·ignore([무시]) */
    async extAct(askId, action) {
      if (typeof askId !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(askId)) throw bad(t('main.remoteAi.requestNumberIsntValid'));
      if (!['once', 'always', 'ignore'].includes(action)) throw bad(t('main.ipc.answerIsntValid'));
      return d.api('POST', `/api/svc-bots/ext-asks/${askId}`, { action });
    },
    /** [늘 허용] 되돌리기: 방금 더한 허용 항목({ provider, id | email })만 허용 목록에서 빼요 */
    async extUnallow(botId, entry) {
      const provider = typeof entry?.provider === 'string' ? entry.provider : '';
      if (!provider || !(entry?.id !== undefined || typeof entry?.email === 'string')) throw bad(t('main.ipc.itemRemoveIsntValid'));
      return d.api('POST', `/api/svc-bots/${botNo(botId)}/ext-allow/remove`, { provider, ...(provider === 'email' ? { email: String(entry.email) } : { id: String(entry.id) }) });
    },
    /** 원본에 [다시 보내기]: 이 Mac 의 실행 기록(결과 글)으로 다시 보내요. 실행 Mac 이 아니면 not_host */
    async resendReply(botId, runId) {
      const log = d.home.readRunLog(botNo(botId), botNo(runId));
      if (!log?.text) throw Object.assign(localError(t('main.ipc.macDoesntHaveResult')), { code: 'not_host' });
      return d.api('POST', `/api/svc-bots/runs/${botNo(runId)}/reply`, { body: String(log.text) });
    },
    /** 기억 탭: SOUL.md·MEMORY.md·되돌릴 판·확인 필요 */
    files: (botId) => d.home.files(botNo(botId)),
    writeSoul: (botId, text) => d.home.writeSoul(botNo(botId), typeof text === 'string' ? text : ''),
    writeMemory: (botId, text) => d.home.writeMemory(botNo(botId), typeof text === 'string' ? text : ''),
    revertMemory: (botId) => d.home.revertMemory(botNo(botId)),
    memoryOk: (botId) => d.home.memoryOk(botNo(botId)),
    /**
     * 기억 정리 [되돌리기](PR 13): 이 Mac 의 봇 폴더에서 가장 최근 정리 전 판으로 돌리고, 실행에 reverted 표시를 달아요(Mac·폰이 같은 것을 봄).
     * 정리 뒤에 기억이 더 바뀌었으면 force 없이는 changed_since 로 거절해요(화면이 한 번 더 물어요).
     */
    async revertUpkeep(botId, runId, o = {}) {
      const id = botNo(botId);
      const run = botNo(runId);
      d.home.revertUpkeep(id, run, { force: o?.force === true });
      const marked = await d.api('POST', `/api/svc-bots/runs/${run}/marks`, { key: 'reverted', value: true }).then(() => true, () => false);
      return { reverted: true, marked };
    },

    // ---------- Google(PR 12, 이 Mac 만): 토큰·보안 비밀은 화면으로 넘기지 않아요
    googleStatus: async () => ({ ...(await google().status()), lastCheck: d.googlePoller?.last || null }),
    googleSaveClient: (o = {}) => google().saveClient({ clientId: o.clientId, clientSecret: o.clientSecret, testing: o.testing === true }),
    /** 끌어 놓은 client_secret_….json → 저장(값은 화면에 돌려주지 않음) */
    async googleClientJson(text) {
      if (typeof text !== 'string' || text.length > 20000) throw bad(t('main.ipc.jsonFileTooLarge'));
      const c = parseClientJson(text);
      const st = await google().status();
      return google().saveClient({ ...c, testing: st.testing });
    },
    googleSetTesting: (on) => google().setTesting(on === true),
    async googleLogin(o = {}) {
      const st = await google().login({ ...(typeof o.send === 'boolean' ? { send: o.send } : {}), ...(typeof o.calendarWrite === 'boolean' ? { calendarWrite: o.calendarWrite } : {}) });
      void d.googlePoller?.tick();
      return st;
    },
    googleCancelLogin: () => { google().cancelLogin(); return true; },
    googleDisconnect: (o = {}) => google().disconnect({ forgetClient: o.forgetClient === true }),
    googleLabels: () => google().labels(),
    googleCalendars: () => google().calendars(),
    googlePreview: (q) => google().preview(typeof q === 'string' ? q.slice(0, 500) : ''),
    /** [지금 확인]: 1분을 기다리지 않고 한 번 */
    googleCheckNow: async () => (d.googlePoller ? d.googlePoller.tick() : { queued: 0 }),
    /** 마법사 "대신 해 주기": gcloud 확인·1걸음(프로젝트)·2걸음(API) */
    async googleGcloud(step, o = {}) {
      if (!d.gcloud) throw bad(t('main.ipc.gcloudCantUsed'));
      if (step === 'check') return d.gcloud.check();
      if (step === 'project') return d.gcloud.project(String(o.projectId || ''));
      if (step === 'apis') return d.gcloud.apis(String(o.projectId || ''));
      throw bad(t('main.ipc.stepIsntValid'));
    },
  };
}
