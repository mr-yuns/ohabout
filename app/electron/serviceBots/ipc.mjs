// 서비스 봇 화면(4단계)이 메인 프로세스에 부탁할 일. 화면(렌더러)은 열쇠가 없어서, 잠긴 값(봇 설정·트리거 지시문·실행 요약)을 풀고 잠그는 일은 모두 여기서 해요.
// main.mjs 가 handle('svcBots:…') 로 이어 줘요(값 확인은 여기서, 승인의 "직접 누름" 확인은 main.mjs 에서).
// 실시간 서버 알림(svc.changed·svc.inbox·svc.run·방 이벤트 svc.placed·svc.run)은 지금처럼 server:event 로 화면에 가요.
// 이 Mac 의 실행 진행(svcBots:active)·확인 필요(svcBots:asks)·안내(svcBots:notice)는 main.mjs 가 실행기 이벤트로 보내요.
// 시험: test/serviceBotRunner.test.mjs (IPC 시험)
import { openOwned, sealOwned } from '../../core/sealed.mjs';
import { cleanSettings, extParts, seenLine } from './policy.mjs';
import { TypedPurpose } from './typedPurpose.mjs';
import { dropUnseen } from '../../core/hookPresets/seenText.mjs';
import { chatAskBody, manualAskBody, openInbox } from '../../core/serviceBotInbox.mjs';
import { newRemoteId } from '../../core/remote.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { uncertainPost } from '../postReceipt.mjs';
import { MAX_RUNS, MAX_RUNS_RANGE } from './runner.mjs';
import { briefDiff } from './memoryUpkeep.mjs';
import { parseClientJson } from './google/oauth.mjs';
import { GOOGLE_USES } from '../../core/hookPresets/google.mjs';
import { runSummaryView } from '../../core/serviceBotText.mjs';
import { t } from '../../core/i18n/index.mjs';
import { localError } from '../localError.mjs';

const TEXT_MAX = 20000;
const bad = (message) => Object.assign(new Error(message), { code: 'bad_request', local: true });
const RESEND_AFTER = [1000, 3000]; // 답을 받지 못한 저장을 같은 요청으로 다시 보내는 간격(ms)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shaHex = (text) => createHash('sha256').update(text).digest('hex');
/** 만들기 번호와 순서로 정한 자동 실행의 만든 번호: 같은 만들기를 다시 보내도 자동 실행이 둘 생기지 않아요 */
const triggerCreationId = (creationId, n) => shaHex(`${creationId}:${n}`).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');
/** 화면에 갈 이름들(부른 사람·곳)에서 보이지 않는 글자를 빼요 */
const seenDeep = (v) => (typeof v === 'string' ? dropUnseen(v) : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, seenDeep(x)])) : v);
/**
 * 바깥에서 온 요청을 풀어 화면에 보일 것만(봇이 받을 것 extParts 로 그려요):
 *   { preview 부탁한 글 첫 300자, text·context 봇이 받는 글 그대로(펼치면 보여요), files 함께 보낸 파일 이름, moreFiles 이름도 받지 못한 파일 수, missing 앞 글을 읽지 못함, blank?, mark }
 * blank 는 풀었는데 글이 빈 요청(Slack 에서 봇 이름만 부름·파일만 보냄)이에요: { named 이름만 불렀는지, before 스레드의 앞 글 { author, text } | null }.
 * mark 는 봉한 본문의 해시예요. 화면이 본 것·메인이 견주는 것·서버가 견주는 것이 모두 이 값이에요.
 * 풀지 못했거나 보이지 않는 글자만 들었으면 preview '' 에 blank·mark 도 없어요(화면과 extAct 가 승인을 받지 않아요).
 */
const askView = (a, keys) => {
  let v = null;
  try { v = openInbox(a.sealedPayload, keys, { botId: a.botId, inboxId: a.id }).value; } catch {}
  const p = typeof v?.text === 'string' ? extParts(v) : null;
  const preview = p ? seenLine(p.text, 300) : '';
  if (!p || (!preview && v.text.trim())) return { preview: '', files: [] };
  // 앞 글: 이 봇이 쓴 글은 건너뛰고 가장 나중 것
  const last = preview ? null : p.context.findLast((c) => !c.self);
  const before = last ? { author: last.author, text: seenLine(last.text, 300) } : null;
  return { preview, text: p.text, context: p.context, files: p.files, moreFiles: p.moreFiles, missing: p.missing, ...(preview ? {} : { blank: { named: v.event === 'mention', before } }), mark: shaHex(a.sealedPayload) };
};
const NAME_ERRORS = ['svc_bot_name_taken', 'svc_bot_handle_taken', 'bad_svc_bot_name', 'bad_svc_bot_handle'];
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
 * @param {import('./ownerSeen.mjs').OwnerSeen} [d.ownerSeen] 이 Mac 이 주인이 저장한 것으로 확인한 내용(실행기와 같은 것)
 * @param {() => string[]} [d.picked] 이 Mac 에서 사람이 고른 폴더(채널·홈 세션) · @param {(path:string) => Promise<void>} [d.trash] 휴지통으로 옮기기
 * @param {(bot:object) => Promise<Array>} [d.slashItems] 그 봇의 실행이 쓸 수 있는 스킬·MCP(slashItems.mjs)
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
  // 푼 요청(봉한 본문 → 화면에 보일 것): 목록을 다시 읽을 때 바뀌지 않은 글을 또 풀고 거르지 않아요. 풀지 못한 것은 열쇠가 오면 다시 풀게 적지 않아요
  let asked = new Map();
  const readAsks = async () => {
    const keys = me();
    const { asks = [] } = await d.api('GET', '/api/svc-bots/ext-asks');
    const list = [];
    for (const a of asks) {
      if (!asked.has(a.sealedPayload)) await new Promise(setImmediate); // 처음 푸는 긴 요청이 여럿이어도 앱이 멈추지 않게 하나씩
      list.push({ a, view: asked.get(a.sealedPayload) || askView(a, keys) });
    }
    asked = new Map(list.filter((x) => x.view.mark).map(({ a, view }) => [a.sealedPayload, view]));
    return list;
  };
  // 채널에서 봇을 부른 글(대기 줄에는 번호만 있어요) → { who, text 앞부분 }. 읽지 못하면 null(지운 글·열쇠가 아직 없음)
  const called = new Map();
  const calledBy = async (i, keys) => {
    if (!Number.isSafeInteger(i.roomId) || !Number.isSafeInteger(i.messageId)) return null;
    const key = `${keys.publicKey}:${i.roomId}:${i.messageId}`;
    if (called.has(key)) return called.get(key);
    const m = await d.api('GET', `/api/rooms/${i.roomId}/messages/${i.messageId}`).then((r) => r?.message, () => null);
    const text = m && !m.deleted && !m.locked && !m.concealed ? dropUnseen(m.body).trim().slice(0, 300) : '';
    if (!text) return null;
    const said = { who: seenLine(m.authorName, 80), text };
    if (called.size >= 200) called.clear();
    called.set(key, said);
    return said;
  };
  // 주인이 저장한 것인지. 서명이 맞는 것을 보면 내용을 기억해 둬요(비밀번호를 다시 정한 뒤에도 묻지 않게)
  const owned = (key, o, rev) => (d.ownerSeen ? d.ownerSeen.of(key, o, rev) === 'yes' : o.signed);
  const openSettings = (bot, keys) => {
    if (!bot.sealed) return { settings: null, settingsError: false };
    // settingsUnsigned: 주인 것으로 확인하지 못한 설정(서명이 없고, 이 Mac 이 전에 확인한 내용과도 다름). 실행 Mac 은 주인이 확인할 때까지 안전 모드로만 돌려요.
    try { const o = openOwned(bot.sealed, keys, { key: `svcbot:${bot.id}`, rev: bot.rev }); return { settings: cleanSettings(o.value), settingsError: false, ...(owned(`svcbot:${bot.id}`, o, bot.rev) ? {} : { settingsUnsigned: true }) }; } catch { return { settings: null, settingsError: true }; }
  };
  const botView = (bot, keys) => {
    const { sealed, ...rest } = bot;
    let local = {};
    let changed = null; // 확인할 기억에서 바뀐 줄 { lines, added, removed, mark }
    try {
      local = d.home.state(bot.id);
      if (local.memoryReview === true) {
        changed = { lines: [], added: 0, removed: 0, cut: true }; // 지금 읽지 못하면 이대로: 바뀐 줄을 보지 못했으니 여기서는 [괜찮아요]를 받지 않아요
        changed = briefDiff(d.home.files(bot.id).review);
      }
    } catch {}
    return { ...rest, ...openSettings({ ...bot, sealed }, keys), thisMac: bot.hostDevice === d.device(), memoryReview: local.memoryReview === true, ...(local.memoryLost === true ? { memoryLost: true } : {}), ...(changed ? { memoryChanged: changed } : {}) };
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
  // 화면에 보이지 않는 글자는 빼고 저장해요: 확인하지 못한 설정(서버가 숨은 지시를 넣었을 수 있음)을 그대로 다시 저장해도 주인 서명이 붙지 않게
  const seenSettings = (settings) => {
    const clean = cleanSettings(settings);
    for (const k of ['purpose', 'instructions', 'folder', 'repo']) clean[k] = dropUnseen(clean[k]);
    return clean;
  };
  // 삭제할 때 함께 치울 봇 폴더(home.leaving). 다른 봇의 설정까지 봐서 고른 폴더가 그 안에 있는지 확인하고, 하나라도 볼 수 없으면 두어요
  const leavingOf = async (id) => {
    if (!d.trash || !d.home.leaving(id)) return null;
    try {
      const keys = me();
      const { bots = [] } = await d.api('GET', '/api/svc-bots');
      const all = bots.map((b) => openSettings(b, keys));
      if (!bots.some((b) => b.id === id) || all.some((x) => x.settingsError)) return null;
      const picked = [...(d.picked?.() || []), ...all.flatMap(({ settings: s }) => (s ? [s.folder, s.repo] : []))];
      const at = d.home.leaving(id, picked);
      return at && { ...at, picked };
    } catch { return null; }
  };
  /**
   * 봇을 부를 수 있는 채널 사람이 자기 글이 어디로 가는지 묻는 창에서 볼 플랫폼 이름(서버 svc_bots.platform)을 지금 설정과 맞춰요. 설정을 저장할 때 함께 적지만,
   * 이 이름이 생기기 전의 봇과 옛 앱이 설정만 바꾼 봇(서버가 비움)은 목록을 읽을 때 채워요. 이 이름을 모르는 서버와 주인 서명이 확인되지 않은 설정은 건너뛰어요. 못 적었으면 다음에 읽을 때 다시 해요.
   */
  const tellPlatform = (bot) => {
    if (bot.platform === undefined || !bot.settings || bot.settingsUnsigned || bot.settings.platform === bot.platform) return;
    Promise.resolve(d.api('PATCH', `/api/svc-bots/${bot.id}`, { platform: bot.settings.platform, baseRev: bot.rev })).catch(() => {});
  };
  const patchSettings = async (botId, settings, baseRev, { name, handle } = {}, keys = me(), { picked = true } = {}) => {
    const id = botNo(botId);
    const rev = revNo(baseRev);
    const clean = seenSettings(settings);
    // 주인 서명을 더해 잠가요(실행 Mac 은 서명이 확인된 설정만 주인 방식에 써요, core/sealed.mjs sealOwned)
    const sealed = sealOwned(clean, keys, { key: `svcbot:${id}`, rev: rev + 1 });
    const fields = { ...(name === undefined ? {} : { name }), ...(handle === undefined ? {} : { handle }) };
    const { bot } = await d.api('PATCH', `/api/svc-bots/${id}`, { ...fields, sealed, baseRev: rev, platform: clean.platform });
    requireSameUser(keys);
    // 이 Mac 에서 주인이 고른 권한 방식이라 이 Mac 에서는 실행 전에 다시 묻지 않아요(runner.mjs #permissionCheck)
    if (picked) d.runner?.notePermission?.(id, clean.permission);
    d.ownerSeen?.allow(`svcbot:${id}`, clean, rev + 1);
    // 하는 일을 바꾸면 봇이 읽는 SOUL.md 도 바로 맞춰요(폴더를 아직 만들지 않았으면 처음 만들 때 들어감, MA6a-10)
    if (bot.hostDevice === d.device() && d.home?.state?.(id)?.botId) { try { d.home.ensure(bot, clean, { trusted: true }); } catch {} }
    return botView(bot, keys);
  };
  // 사람이 적을 때 받아 둔 "하는 일"(typedPurpose.mjs). 계정은 열쇠와 로그인 차례까지 봐요
  const typed = new TypedPurpose();
  const whoNow = () => { const k = d.me(); return k ? JSON.stringify([k.userId, k.publicKey, d.session?.() ?? '']) : ''; };
  const notPressed = () => Object.assign(localError(t('main.app.pressButtonDirectlyMain')), { code: 'need_press' });
  /** 늦게 온 저장이 바꾸는 것이 "하는 일" 하나뿐인지. 화면이 준 앞 설정은 믿지 않고, 서버에서 지금 읽어 내 서명을 확인한 설정과 견줘요. */
  const onlyPurpose = async (id, settings, baseRev, keys) => {
    const { bot } = await d.api('GET', `/api/svc-bots/${id}`);
    requireSameUser(keys);
    const now = openSettings(bot, keys);
    if (now.settingsError || now.settingsUnsigned) throw notPressed();
    if (bot.rev !== revNo(baseRev)) throw Object.assign(localError(t('core.sealed.stale')), { code: 'stale' }); // 화면이 새 설정을 읽어 다시 보내면 여기서 다시 견줘요
    const want = seenSettings(settings);
    if (!same({ ...want, purpose: '' }, { ...(now.settings || cleanSettings({})), purpose: '' })) throw notPressed();
  };
  const triggerText = (text, replyConfirm) => {
    const instructions = typeof text === 'string' ? dropUnseen(text.replace(/\r\n?/g, '\n')).trim() : '';
    if (instructions.length > TEXT_MAX) throw bad(t('main.ipc.instructionsTooLong'));
    return { instructions, ...(replyConfirm === false ? { replyConfirm: false } : {}) };
  };
  const patchTrigger = async (path, triggerId, body, value, baseRev, keys) => {
    const tid = botNo(triggerId);
    if (!value) return d.api('PATCH', `${path}/${tid}`, body);
    const rev = revNo(baseRev);
    const sealed = sealOwned(value, keys, { key: `svctrig:${tid}`, rev: rev + 1 });
    const out = await d.api('PATCH', `${path}/${tid}`, { ...body, sealed, baseRev: rev });
    d.ownerSeen?.allow(`svctrig:${tid}`, value, rev + 1);
    return out;
  };
  const wait = d.wait || ((ms) => new Promise((r) => { setTimeout(r, ms); }));
  /**
   * 답을 받지 못한 저장만 같은 요청으로 다시 보내요(D-24). 만든 번호(creationId)나 판 번호(baseRev)가 같아 두 번 적용되지 않는 것만 넘겨요.
   * check(): 그사이 계정이나 서버가 바뀌었으면 던져요(다른 서버로 보내지 않게, 보낼 때마다 봐요).
   * landed(): 다시 보냈더니 판이 이미 올라가 있으면(stale) 앞의 것이 들어간 것인지 서버의 지금 값으로 확인해요 → 저장된 것 | null
   */
  const resend = async (send, check, landed = async () => null) => {
    for (let i = 0; ; i += 1) {
      try { return await send(); } catch (e) {
        check();
        if (i > 0 && e?.code === 'stale') { const got = await landed(); if (got) return got; }
        if (!uncertainPost(e) || i >= RESEND_AFTER.length) throw e;
        await wait(RESEND_AFTER[i]);
        check();
      }
    }
  };
  const createTrigger = (path, body, check) => (body.creationId ? resend(() => d.api('POST', path, body), check) : d.api('POST', path, body));
  /** 막 만든 자동 실행의 첫 지시문 → { trigger } */
  const firstText = (path, trigger, body, value, keys, check) => resend(() => patchTrigger(path, trigger.id, body, value, trigger.rev, keys), check, async () => {
    const row = ((await d.api('GET', path)).triggers || []).find((x) => x.id === trigger.id);
    if (!row?.sealed || row.rev !== trigger.rev + 1) return null;
    try { return same(openOwned(row.sealed, keys, { key: `svctrig:${row.id}`, rev: row.rev }).value, value) ? { trigger: row } : null; } catch { return null; }
  });
  /**
   * 만든 봇의 첫 설정과 템플릿의 자동 실행을 저장해요. 도중에 실패해 다시 불러도 이미 저장한 것은 그대로 두고 남은 것만 해요(자동 실행은 creationId 하나에 하나).
   * check(): 그사이 로그인이 바뀌었으면 던져요. onSaved(bot): 여기까지 저장한 봇. fields: 첫 설정과 함께 바꿀 이름·영어 이름
   */
  const finishBot = async (bot, { settings, triggers = null }, keys, check, onSaved = () => {}, fields = {}) => {
    const read = async () => { const r = await d.api('GET', `/api/svc-bots/${bot.id}`); check(); return botView(r.bot, keys); };
    let saved = botView(bot, keys);
    if (!bot.sealed) {
      const first = { ...settings, permission: 'ask' };
      saved = await resend(() => patchSettings(bot.id, first, bot.rev, fields, keys), check, async () => {
        const now = await read();
        return now.rev === bot.rev + 1 && !now.settingsUnsigned && same(now.settings, seenSettings(first)) ? now : null;
      });
      check();
    }
    onSaved(saved);
    if (!triggers) return saved;
    const path = `/api/svc-bots/${bot.id}/triggers`;
    for (const { instructions, ...body } of triggers) {
      try {
        const { trigger } = await createTrigger(path, body, check);
        check();
        if (instructions && !trigger.rev) await firstText(path, trigger, {}, triggerText(instructions), keys, check);
      } catch (e) {
        // 저장하는 사이 다른 기기에서 지웠거나 이미 고친 자동 실행은 그대로 두고 이어서 저장해요
        if (!['no_svc_trigger', 'stale'].includes(e?.code)) throw e;
      }
      check();
    }
    saved = await read();
    // 폴더는 다음에 다시 준비할 수 있어요. 서버에 저장한 봇은 그대로 돌려줘요.
    if (saved.hostDevice === d.device()) {
      try { d.home.ensure(saved, saved.settings || cleanSettings({}), { trusted: true }); } catch {}
    }
    return saved;
  };
  /**
   * 봇 만들기 → { bot, found: 앞서 보낸 만들기로 이미 생긴 봇인지 }
   * 만든 번호를 아는 서버(features.svcBotCreation)에는 같은 번호로 다시 보내요. 앞의 것이 닿았으면 그 봇이 와요.
   * 번호를 모르는 서버(1.0.97 까지)에는 다시 만들지 않고 목록에서 확인만 해요. 앞서 답을 잃은 채 만들어진 봇은 앞서 보낸 이름(before)과
   * 영어 이름이 같고 이 Mac 에서 만든, 아직 설정이 없는 내 봇이에요.
   */
  const createBot = async ({ name, handle, creationId, before = [] }, check) => {
    const post = () => d.api('POST', '/api/svc-bots', { name, handle, hostDevice: d.device(), ...(d.deviceName?.() ? { hostName: d.deviceName() } : {}), ...(creationId ? { creationId } : {}) });
    const unsure = (e) => Object.assign(new Error(e.message), { code: 'svc_bot_create_uncertain' });
    if (creationId && d.features?.()?.svcBotCreation) {
      try { const r = await resend(post, check); return { bot: r.bot, found: r.replayed === true }; } catch (e) { check(); throw uncertainPost(e) ? unsure(e) : e; }
    }
    const made = async (names) => (await d.api('GET', '/api/svc-bots')).bots?.find((b) => b.hostDevice === d.device() && !b.sealed && names.some((x) => x?.name === b.name && x?.handle === b.handle)) || null;
    if (before.length) {
      // 앞서 보낸 것이 만들어졌는지 모르는 채로는 새로 만들지 않아요
      const got = await made(before).catch((e) => { check(); throw uncertainPost(e) ? unsure(e) : e; });
      check();
      if (got) return { bot: got, found: true };
    }
    try { return { bot: (await post()).bot, found: false }; } catch (e) {
      check();
      const lost = uncertainPost(e);
      if (!lost && !['svc_bot_name_taken', 'svc_bot_handle_taken'].includes(e?.code)) throw e;
      const got = await (lost ? resend(() => made([{ name, handle }]), check) : made([{ name, handle }])).catch(() => null);
      check();
      if (got) return { bot: got, found: true };
      throw lost ? unsure(e) : e;
    }
  };
  return {
    /** 이 Mac 표시(봇을 만들 때 hostDevice 로 보냄)와 이름 */
    device: () => ({ device: d.device(), name: d.deviceName ? d.deviceName() : '', ...(d.session ? { session: d.session() } : {}) }),
    /** 내 봇 목록(설정을 푼 값 · 이 Mac 이 실행 Mac 인지 · 기억 확인 필요) */
    async list() {
      const keys = me();
      const { bots = [] } = await d.api('GET', '/api/svc-bots');
      return bots.map((b) => { const v = botView(b, keys); tellPlatform(v); return v; });
    },
    /** 삭제하면 봇 폴더도 휴지통으로 가는지, 그 안에 남은 작업(확인 창이 먼저 알려요) */
    async leaving(botId) {
      const at = await leavingOf(botNo(botId));
      return { folder: !!at, works: at?.works || [] };
    },
    /**
     * 봇 삭제. 서버에서 삭제한 뒤 이 Mac 에서 하던 일을 멈추고, 앱이 만든 봇 폴더만(하던 일의 작업 폴더도 함께) 휴지통으로 옮겨요.
     * 그사이 달라졌거나 확실하지 않으면 폴더는 두어요. seen: 확인 창이 알린 남은 작업, 아직 읽지 못했으면 null(폴더를 둠). → { deleted, trashed }
     */
    async deleteBot(botId, seen = null) {
      const id = botNo(botId);
      const keys = me();
      const at = await leavingOf(id);
      const release = d.runner.keepTrees(id);
      let deleted;
      // 거절된 것이 분명할 때만 거둬요. 답을 잃었으면 서버에서는 삭제됐을 수 있고, 없는 봇이라는 답이면 앞서 삭제된 것이에요
      typed.dropBot(id);
      try { ({ deleted } = await d.api('DELETE', `/api/svc-bots/${id}`)); } catch (e) { if (!uncertainPost(e) && e?.status !== 404) release(); throw e; }
      if (deleted !== true) { release(); return { deleted: false, trashed: false }; }
      d.runner.keepTrees(id); // 답을 기다리는 사이 새 일을 받아 풀렸어도
      d.home.dropBranch?.(id);
      if (!at || !Array.isArray(seen)) return { deleted, trashed: false };
      try {
        if (!(await d.runner.stopBot(id))) return { deleted, trashed: false };
        requireSameUser(keys);
        const now = d.home.leaving(id, at.picked);
        const told = new Set(seen);
        if (!now || now.dir !== at.dir || now.works.some((w) => !told.has(w))) return { deleted, trashed: false };
        const stay = d.home.leave?.(id); // 옮기는 사이 이 봇의 기억이 봇 폴더에 되살아나지 않게
        try { await d.trash(now.dir); } catch (e) { stay?.(); throw e; }
        d.home.forget?.(id);
        await d.runner.forgetTrees(id);
        return { deleted, trashed: true };
      } catch { return { deleted, trashed: false }; }
    },
    async get(botId) {
      const { bot } = await d.api('GET', `/api/svc-bots/${botNo(botId)}`);
      return botView(bot, me());
    },
    /** 대화 입력칸의 "/" 목록(slashItems.mjs) */
    async commands(botId) {
      const { bot } = await d.api('GET', `/api/svc-bots/${botNo(botId)}`);
      return d.slashItems ? d.slashItems(botView(bot, me())) : [];
    },
    /**
     * 새 봇과 봉한 초기 설정을 버튼을 누른 한 요청에서 저장해요. creationId: 화면이 만들기 한 번에 하나씩 정한 번호, before: 이 번호로 앞서 보낸 이름들.
     * → { bot, setup?, setupError?, used? } used: 이 번호의 봇이 이미 설정까지 끝나 있었음(그대로 둬요)
     */
    async createServiceBot({ name, handle, settings, triggers, expectedSession, creationId, before } = {}) {
      const keys = me();
      const session = d.session?.();
      const checkSession = () => {
        if (session !== expectedSession || session !== d.session?.()) throw Object.assign(localError(t('main.ipc.signStatusChangedSo')), { code: 'session_changed' });
        requireSameUser(keys);
      };
      checkSession();
      if (triggers !== undefined && (!Array.isArray(triggers) || triggers.length > 16)) throw bad(t('main.ipc.startingTriggerListIsnt'));
      const { bot, found } = await createBot({ name, handle, creationId, before: Array.isArray(before) ? before.slice(-8) : [] }, checkSession);
      checkSession();
      if (found && bot.sealed) return { bot: botView(bot, keys), used: true };
      // 남은 것을 다시 저장할 때(finishServiceBot) 자동 실행이 둘 생기지 않게 만든 번호를 붙여요
      const setup = { settings, ...(triggers ? { triggers: triggers.map((x, n) => ({ creationId: creationId ? triggerCreationId(creationId, n) : randomUUID(), ...x })) } : {}) };
      // 앞서 다른 이름으로 생긴 봇이면 지금 적은 이름으로
      const fields = { ...(bot.name === name ? {} : { name }), ...(bot.handle === handle ? {} : { handle }) };
      let saved = botView(bot, keys);
      try {
        return { bot: await finishBot(bot, setup, keys, checkSession, (b) => { saved = b; }, fields) };
      } catch (e) {
        checkSession();
        if (Object.keys(fields).length && NAME_ERRORS.includes(e?.code)) throw e; // 이름을 고쳐 다시 누르면 같은 번호로 이 봇을 이어서 써요
        return { bot: saved, setup, setupError: e?.message || t('main.ipc.couldntSaveStartingSettings') };
      }
    },
    /** 만들다 저장하지 못한 것을 이어서 저장해요(createServiceBot 이 돌려준 setup). → 봇 */
    async finishServiceBot(botId, setup) {
      const keys = me();
      const { bot } = await d.api('GET', `/api/svc-bots/${botNo(botId)}`);
      const triggers = Array.isArray(setup?.triggers) ? setup.triggers : null;
      if (triggers && (triggers.length > 16 || triggers.some((x) => typeof x?.creationId !== 'string'))) throw bad(t('main.ipc.startingTriggerListIsnt'));
      return finishBot(bot, { settings: setup?.settings, triggers }, keys, () => requireSameUser(keys));
    },
    /**
     * 봇 설정과 바뀐 이름·핸들을 한 PATCH로 저장해요(판이 다르면 409 stale).
     * from: 보낸 창. late: 누른 지 오래됨(main.mjs) → 사람이 적을 때 받아 둔 "하는 일" 그대로이고 그것만 바뀔 때만 저장해요. 권한·폴더 같은 나머지 설정은 이 길로 바뀌지 않아요.
     */
    async saveSettings(botId, settings, baseRev, fields, { from = null, late = false } = {}) {
      const id = botNo(botId), keys = me();
      const held = typed.find(from, whoNow(), id, settings?.purpose);
      if (late) {
        if (!held || Object.values(fields || {}).some((v) => v !== undefined)) throw notPressed();
        await onlyPurpose(id, settings, baseRev, keys);
        if (!typed.has(from, held)) throw notPressed();
      }
      const bot = await patchSettings(id, settings, baseRev, fields, keys, { picked: !late });
      typed.used(from, held);
      return bot;
    },
    /** 사람이 지금 적은 "하는 일"을 받아 둬요(누름 확인은 main.mjs). */
    holdPurpose: (from, botId, text) => typed.hold(from, whoNow(), botNo(botId), text),
    /** 받아 둔 글을 없애요. from 이 없으면 모든 창(로그아웃·계정 바꾸기) */
    dropTyped: (from = null) => { if (from) typed.drop(from); else typed.clear(); },
    /** 트리거 목록(지시문을 푼 값) */
    async triggers(botId) {
      const keys = me();
      const { triggers = [] } = await d.api('GET', `/api/svc-bots/${botNo(botId)}/triggers`);
      return triggers.map(({ sealed, ...t }) => {
        let instructions = '';
        let instructionsError = false;
        let replyConfirm = true; // 남이 시작한 실행의 원본 답을 보내기 전에 주인 확인(M3, 잠근 값에 false 일 때만 끔)
        if (sealed) { try { const o = openOwned(sealed, keys, { key: `svctrig:${t.id}`, rev: t.rev }); const v = o.value; owned(`svctrig:${t.id}`, o, t.rev); instructions = String(v?.instructions || ''); replyConfirm = v?.replyConfirm !== false; } catch { instructionsError = true; } }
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
      const created = await createTrigger(path, body, () => requireSameUser(keys)).catch((e) => {
        if (body.creationId && uncertainPost(e)) throw Object.assign(new Error(e.message), { code: 'svc_trigger_create_uncertain' });
        throw e;
      });
      // 최초의 지시문 저장까지 끝났거나 다른 Mac이 먼저 저장했다면 재전송으로 덮지 않아요.
      if (!value || (created.replayed && created.trigger.rev > 0)) return created;
      requireSameUser(keys);
      try {
        const { configVersion } = created.trigger;
        const { trigger } = await firstText(path, created.trigger, configVersion ? { configVersion } : {}, value, keys, () => requireSameUser(keys));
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
    /** 기다리는·실패한 요청. ask: 봇 대화에서 보낸 글(다른 Mac 에서 보냈어도 대화에 보이게), said: 채널에서 봇을 부른 글 */
    async inbox(botId) {
      const id = botNo(botId);
      const keys = me();
      const { items = [] } = await d.api('GET', `/api/svc-bots/${id}/inbox`);
      return Promise.all(items.map(async ({ sealedPayload, ...i }) => {
        if (i.kind === 'mention') { const said = await calledBy(i, keys); return said ? { ...i, said } : i; }
        if (!sealedPayload) return i;
        try { return { ...i, ask: String(openInbox(sealedPayload, keys, { botId: id, inboxId: i.id }).value?.text || '').slice(0, TEXT_MAX) }; } catch { return i; }
      }));
    },
    /** 만료·실패한 요청 다시 보내기(봉한 채 7일) */
    async retry(inboxId) {
      if (typeof inboxId !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(inboxId)) throw bad(t('main.remoteAi.requestNumberIsntValid'));
      return (await d.api('POST', `/api/svc-bots/inbox/${inboxId}/retry`)).item;
    },
    /**
     * 실패·멈춘 실행의 그 일(적은 글·부른 글·지시문)을 다시(MA6a-01). → 새 실행
     * 이 길이 없는 옛 서버에서는 봇 대화는 같은 글을, [지금 실행]은 같은 실행을 새로 보내요(다른 종류는 본문이 서버에 남지 않아 할 수 없음).
     */
    async retryRun(botId, runId) {
      const id = botNo(botId);
      const no = botNo(runId);
      try {
        return (await d.api('POST', `/api/svc-bots/runs/${no}/retry`)).run;
      } catch (e) {
        if (e?.status !== 404 || e?.code !== 'not_found') throw e;
        const keys = me();
        const run = ((await d.api('GET', `/api/svc-bots/${id}/runs?limit=200`)).runs || []).find((r) => r.id === no);
        const ask = run?.kind === 'chat' ? openSummary(run, keys)?.ask : '';
        const roomId = run?.roomId ?? null;
        if (ask) return (await this.ask(id, { text: ask, roomId })).run;
        if (run?.kind === 'manual') return (await this.runNow(id, { roomId })).run;
        throw e;
      }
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
    // requestId: 폰이 붙인 번호(remoteSvc.mjs). 같은 번호는 서버가 한 번만 받아요. Mac 화면은 보내지 않아요(main.mjs 가 넘기지 않음)
    async ask(botId, { text, roomId = null, origin } = {}, requestId = newRemoteId()) {
      const id = botNo(botId);
      const room = roomId === null || roomId === undefined ? null : botNo(roomId);
      // 봉한 본문은 폰과 같은 함수로(core/serviceBotInbox.mjs chatAskBody)
      return d.api('POST', `/api/svc-bots/${id}/ask`, chatAskBody(me(), id, { text, roomId: room, origin }, requestId));
    },
    /** [지금 실행]: 봇의 목적대로 한 번(글은 없고 주인 서명만 봉해 실어요, core/serviceBotInbox.mjs manualAskBody). → { request, run } */
    async runNow(botId, { roomId = null } = {}, requestId = newRemoteId()) {
      const id = botNo(botId);
      const room = roomId === null || roomId === undefined ? null : botNo(roomId);
      return d.api('POST', `/api/svc-bots/${id}/ask`, manualAskBody(me(), id, { roomId: room }, requestId));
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
      const { settings, settingsUnsigned } = openSettings(bot, me());
      d.home.ensure(bot, settings || cleanSettings({}), { trusted: !!settings && !settingsUnsigned });
      return d.home.files(bot.id);
    },
    /**
     * 내 확인 필요의 외부 요청(PR 8, 설계안 6.2.1·7.7): 목록 밖 사람의 부르기·고리 한도에서 멈춘 요청.
     * 서버는 본문을 봉해 두어서 여기서 내 열쇠로 풀어 보일 것(askView)만 화면에 줘요(봉한 본문은 넘기지 않음).
     */
    async extAsks() {
      return (await readAsks()).map(({ a: { sealedPayload, ...a }, view }) => ({ ...a, extUser: seenDeep(a.extUser), ref: a.ref && { ...seenDeep(a.ref), ...(a.ref.url ? { url: a.ref.url } : {}) }, ...view }));
    },
    /**
     * 외부 요청에 답하기: once([이번만 실행], 안전 모드)·always([늘 허용])·ignore([무시]).
     * 부탁한 글을 읽지 못한 요청은 무엇을 허락하는지 모르니 무시만 받아요. 화면이 보낸 것을 믿지 않고 서버의 지금 요청을 다시 풀어 봐요(옛 창이 보내도 막혀요).
     * mark: 화면이 보여 준 글의 표시(extAsks). 같은 스레드에서 또 부르면 같은 번호의 글이 바뀌어서, 본 글과 다르면 승인하지 않아요.
     * 여기서 견준 뒤 서버에 닿기 전에 바뀐 것은 서버가 같은 값(seen)으로 막아요.
     */
    async extAct(askId, action, mark = '') {
      if (typeof askId !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(askId)) throw bad(t('main.remoteAi.requestNumberIsntValid'));
      if (!['once', 'always', 'ignore'].includes(action)) throw bad(t('main.ipc.answerIsntValid'));
      if (action !== 'ignore') {
        const now = (await readAsks()).find((x) => x.a.id === askId)?.view;
        if (!now) throw localError(t('errors.no_ext_ask'), { code: 'no_ext_ask' });
        if (!now.mark) throw localError(t('main.ipc.askUnread'), { code: 'ask_unread' });
        if (now.mark !== mark) throw localError(t('errors.ext_ask_changed'), { code: 'ext_ask_changed' });
      }
      return d.api('POST', `/api/svc-bots/ext-asks/${askId}`, { action, ...(action === 'ignore' ? {} : { seen: mark }) });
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
    // base: 고치기 시작할 때의 글. 그 사이 봇이 고쳤으면 changed_since 로 거절해요(MA6a-11)
    writeSoul: (botId, text, base) => d.home.writeSoul(botNo(botId), typeof text === 'string' ? text : '', base),
    writeMemory: (botId, text, base) => d.home.writeMemory(botNo(botId), typeof text === 'string' ? text : '', base),
    revertMemory: (botId) => d.home.revertMemory(botNo(botId)),
    memoryOk: (botId, mark, lost) => d.home.memoryOk(botNo(botId), typeof mark === 'string' ? mark : undefined, lost === true),
    /** 봇 폴더의 글 파일 자리(Finder 에서 보기). 두 이름만 받아요 */
    filePath: (botId, name) => d.home.filePath(botNo(botId), name),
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
    /** company: 회사 관리자가 회사 몫으로 만들 때(서버에 둠). 아니면 내 앱(이 Mac 에만) */
    googleSaveClient: (o = {}) => google()[o.company === true ? 'saveCompany' : 'saveClient']({ clientId: o.clientId, clientSecret: o.clientSecret, testing: o.testing === true }),
    /** 끌어 놓은 client_secret_….json → 저장(값은 화면에 돌려주지 않음) */
    async googleClientJson(text, o = {}) {
      if (typeof text !== 'string' || text.length > 20000) throw bad(t('main.ipc.jsonFileTooLarge'));
      const c = parseClientJson(text);
      if (o?.company === true) return google().saveCompany({ ...c, testing: o.testing === true });
      const st = await google().status();
      return google().saveClient({ ...c, testing: typeof o?.testing === 'boolean' ? o.testing : st.testing });
    },
    googleSetTesting: (on) => google().setTesting(on === true),
    async googleLogin(o = {}) {
      try { return await google().login(Object.fromEntries(GOOGLE_USES.map((u) => [u, o?.[u] === true]))); } finally { void d.googlePoller?.tick(); }
    },
    googleCancelLogin: () => { google().cancelLogin(); return true; },
    /** 다른 계정으로 로그인했을 때 [이 계정으로 바꾸기]. email: 화면이 보여 준 계정 */
    async googleSwitch(email) {
      try { return await google().switchAccount(String(email || '')); } finally { void d.googlePoller?.tick(); }
    },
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
