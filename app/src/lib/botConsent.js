import { hasGrant, plainGrant, spaceScope } from '../../core/aiGrant.mjs';
import { autoGrant, restingBot } from '../../core/serviceBotAuto.mjs';
export { exactGrant, hasGrant } from '../../core/aiGrant.mjs';
import { botReadable } from '../../core/botFile.mjs';
import { t } from '../../core/i18n/index.mjs';
import { CHAT_PLATFORM_IDS, isAcpPlatform, isChatPlatform, platformName, platformOf } from '../../electron/agentPlatforms.mjs';

export const CONSENT_PATH = '/api/me/ai-consents';

export function providerName(id) {
  const platform = platformOf(id);
  return platform ? [platform.label, platform.maker].filter(Boolean).join(' · ') : id;
}

/** 묻는 창에서 받는 곳의 이름: ACP 는 받는 곳이 만든 회사와 다를 수 있어 이름만 */
export const receiverName = (id) => (isAcpPlatform(id) ? platformName(id) : providerName(id));

export function spaceEligible(grant, room) {
  return !!room && !room.dm && !room.archived && room.id === grant?.roomId && Number.isSafeInteger(room.id) && room.id > 0
    && Number.isSafeInteger(room.spaceId) && room.spaceId > 0 && grant.scope !== 'context' && spaceScope(grant.scope); // 내 글만 묻는 창(설정)은 고른 대화 하나
}

function unknownProvider() {
  return Object.assign(new Error('unknown_ai_provider'), { code: 'unknown_ai_provider' });
}

export function botGrant(provider, scope, roomId) {
  if (typeof provider !== 'string' || !isChatPlatform(provider)
    || !['bot', 'service', 'context', 'game'].includes(scope)
    || (!(Number.isSafeInteger(roomId) && roomId > 0) && !(scope === 'service' && roomId === null))) throw unknownProvider();
  return { provider, scope, roomId, version: 1 };
}

export function gameGrant(provider, roomId) {
  if (typeof provider !== 'string' || !isChatPlatform(provider) || !Number.isSafeInteger(roomId) || roomId <= 0) return null;
  return { provider, scope: 'game', roomId, version: 1 };
}

// Existing games pin the referee platform. Only creation and referee replacement use current membership.
export function gameConsentFor(game, path, body, members = []) {
  if (!['create', 'join', 'start', 'move', 'referee', 'resume'].includes(path)) return null;
  if (path === 'move' && ['vote', 'skip', 'night'].includes(body?.kind)) return null;
  if (!game?.referee && path !== 'referee') return null;
  const target = path === 'create' ? game.referee : path === 'referee' ? body?.userId : null;
  const provider = path === 'create' || path === 'referee'
    ? members?.find((m) => m.userId === target && !m.disabled)?.ai
    : game.referee.ai;
  const grant = gameGrant(provider, game.roomId);
  if (!grant) throw unknownProvider();
  return grant;
}

export async function ownedServiceGrant(id, roomId, userId, getBot) {
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(userId) || userId <= 0 || !getBot) throw unknownProvider();
  const bot = await getBot(id);
  if (bot?.id !== id || bot.ownerId !== userId) throw unknownProvider();
  if (bot.settingsUnsigned) throw Object.assign(new Error('bot_settings_unsigned'), { code: 'bot_settings_unsigned' });
  return botGrant(bot.settings?.platform, 'service', roomId);
}

/**
 * 자동 실행을 켜기 전: AI 를 쓰는 것이면 봇에게 직접 시킬 때와 같은 창으로 물어요(이미 허용했으면 묻지 않아요) → 켜도 되는지. trg: { kind, action?, targetRoom? }
 * 결과를 올릴 채널에 봇이 아직 없으면 켜면서 넣으므로 그 채널의 것으로 봐요.
 */
export async function approveAuto(svc, bot, trg) {
  const places = trg.targetRoom ? [...(bot.places || []), { roomId: trg.targetRoom }] : bot.places;
  const grant = autoGrant({ ...bot, places }, trg);
  return !grant || svc.approveService(bot.id, grant.roomId, true);
}

/** 끝난 실행을 다시 하기 전에. 받은 내용을 그대로 올리는 자동 실행은 AI 를 쓰지 않아 묻지 않아요 */
export function approveRetry(svc, bot, run) {
  const trg = run.triggerId ? svc.triggers?.[bot.id]?.find((x) => x.id === run.triggerId) : null;
  return trg?.action === 'raw' ? true : svc.approveService(bot.id, run.roomId ?? null, !['chat', 'manual', 'mention'].includes(run.kind));
}

// 이 허용으로 부르는 남의 서비스 봇들. 묻는 창에 누구의 봇인지 보일 때만 쓰고, 서버에 보내는 모양에는 넣지 않아요
const called = new WeakMap();
/** 묻는 창의 첫 줄: 내 글을 받을 남의 봇(누구의 어느 봇인지). 내 봇만 부르면 빈 목록 → consentFacts 의 줄 모양 */
export const calledRows = (t, grant) => {
  const bots = called.get(grant);
  return bots ? [{ id: 'bot', label: t('composer.consent.facts.bot'), text: bots.map((b) => t('composer.consent.facts.botOf', b)).join(', ') }] : [];
};

/** 다시 부르기(↻) 전에 허용을 확인할 수 있는지: 구성원 줄이 아직 없거나 꺼진 봇이면 묻지 않고 서버의 답을 따라요 */
export const canAskConsent = (members, ownerId) => !!members?.some((m) => m.userId === ownerId && !m.disabled && isChatPlatform(m.ai));

/**
 * Resolve after macro expansion. Never infer another owner's private service settings from past runs.
 * 글이 부르는 봇과 그 허용: { grants, without(뺄 허용들) → 그 허용이 드는 봇을 뺀 meta. 파일을 뺐으면 그 글에 끈 표시(aiFiles: false)를 남겨, 나중에 파일을 허용해도 그 글의 파일은 읽지 않아요 }
 * files: 이 글에 붙인 파일. 내 봇을 부르며 봇이 읽을 수 있는 파일을 붙였으면 파일 보내기도 물어요(남의 봇은 붙인 파일을 읽지 않아요).
 * 남의 서비스 봇은 서버가 그 봇을 부를 수 있는 채널 사람에게만 알려 주는 플랫폼 이름으로 물어요(정함 140). 그사이 바뀌었을 수 있어 api 로 보내기 직전에 다시 읽고,
 * 모르면(주인이 정하지 않음 · 이 이름을 모르는 서버나 옛 앱) 보내지 않아요. 그사이 멈춘 봇이면 묻지 않고 바로 그 까닭으로 멈춰요. 실행 직전에 주인의 Mac 이 실제로 쓰는 플랫폼으로 한 번 더 확인해요(runner.mjs #consent).
 */
export async function botCalls({ roomId, meta, members = [], svcBots = [], userId, getBot, api = null, files = [] }) {
  const grants = [], calls = [];
  const add = (grant) => { const same = grants.find((g) => hasGrant([g], grant)); if (!same) grants.push(grant); return same || grant; };
  for (const id of meta?.aiMentions || []) {
    const bot = add(botGrant(members.find((m) => m.userId === id && !m.disabled)?.ai, 'bot', roomId));
    calls.push(['aiMentions', id, bot]);
    if (id === userId && files?.some(botReadable)) add({ ...bot, scope: 'files', roomId: null });
  }
  const asked = meta?.svcMentions || [];
  const mine = (list, id) => !!getBot && list.find((b) => b.id === id)?.ownerId === userId;
  const bots = api && !asked.every((id) => mine(svcBots, id)) ? (await api('GET', `/api/rooms/${roomId}/svc-bots`))?.bots || [] : svcBots;
  for (const id of asked) {
    const placed = bots.find((b) => b.id === id);
    if (restingBot(placed)) throw Object.assign(new Error(t('errors.ai_mention_unavailable')), { code: 'ai_mention_unavailable' });
    const grant = add(mine(bots, id) ? await ownedServiceGrant(id, roomId, userId, getBot) : botGrant(placed?.platform, 'service', roomId));
    calls.push(['svcMentions', id, grant]);
    if (placed.ownerId !== userId) called.set(grant, [...(called.get(grant) || []), { bot: placed.name, owner: placed.ownerName }]);
  }
  const without = (refused) => {
    const { aiMentions, svcMentions, roomMacro, ...rest } = meta;
    const left = (key) => calls.filter(([k, , grant]) => k === key && !hasGrant(refused, grant)).map(([, id]) => id);
    const ai = left('aiMentions'), svc = left('svcMentions');
    // 에이전트 매크로(rev)는 내 봇이 맡는 것이라, 내 봇을 뺐으면 함께 빼요
    return { ...rest, ...(ai.length ? { aiMentions: ai } : {}), ...(svc.length ? { svcMentions: svc } : {}), ...(roomMacro && (roomMacro.rev === undefined || ai.includes(userId)) ? { roomMacro } : {}), ...(refused.some((g) => g.scope === 'files') ? { aiFiles: false } : {}) };
  };
  return { grants, without };
}
/** 이미 올린 글(고치기·다시 부르기)에서 물을 파일: 끈 표시가 있는 글의 파일은 다시 묻지 않아요 */
export const filesToAsk = (m) => (m?.meta?.aiFiles === false ? [] : m?.meta?.files);
export const botGrants = async (options) => (await botCalls(options)).grants;

// 서비스 봇의 허용에 '자동 실행까지 물었음'(auto)을 적어 두는 서버인지(마지막으로 읽은 답). 바꾸기 전에는 늘 먼저 읽어요
let marks = false;
/** 서버에 보내는 모양. 지금의 창과 설정은 서비스 봇의 자동 실행까지 말하므로 허용할 때 함께 적어요(정함 149) */
function changeOf({ spaceId, roomId, provider, scope, version, allowed }) {
  return { ...(spaceId === undefined ? { roomId } : { spaceId }), provider, scope, version, allowed, ...(marks && allowed && scope === 'service' ? { auto: true } : {}) };
}
async function consentsOf(api, change) {
  const body = change?.allow ? { allow: change.allow } : change?.changes ? { changes: change.changes.map(changeOf) } : change?.clear ? change : change && changeOf(change);
  const result = body ? await api('PUT', CONSENT_PATH, body) : await api('GET', CONSENT_PATH);
  if (!Array.isArray(result?.grants)) throw new Error('invalid_ai_consents');
  marks = result.auto === true;
  return result;
}
export const readGrants = async (api, change) => (await consentsOf(api, change)).grants;
/** 설정 화면이 보는 동의 기록 { grants: 허용한 것, revoked: 거둔 것, together: 봇 부르기와 내 글을 함께 저장하는 서버, allowAll: [모두 허용]({ allow: 플랫폼들 })을 받는 서버 }. change 를 주면 바꾸고 그 뒤의 것 */
export async function readConsents(api, change) {
  // 내 글은 다른 용도와 따로 저장해요: 서버는 봇 부르기하고만 함께 받고, 그때는 일부러 끈 대화를 켜지 않아요(봇을 부르며 묻는 창의 규칙)
  const posts = (change?.changes || []).filter((g) => g.scope === 'context');
  if (posts.length && posts.length < change.changes.length) {
    await consentsOf(api, { changes: change.changes.filter((g) => g.scope !== 'context') });
    change = { changes: posts };
  }
  let result = await consentsOf(api, change);
  if (change && result.tells !== true) result = await consentsOf(api); // 바꾼 답에 거둔 것이 없는 옛 서버
  return { grants: result.grants, revoked: Array.isArray(result.revoked) ? result.revoked : [], ...(result.together === true ? { together: true } : {}), ...(result.allowAll === true ? { allowAll: true } : {}) };
}

/**
 * 지금 보내는지(설정의 스위치). 허용한 것은 켜짐이고, [작업 공간]은 묻지 않고 보내므로 정한 적이 없어도 켜짐: 거둔 것만 꺼짐이에요(app/electron/sendConsent.mjs 와 같은 판단, 2026-12-27 소유자 결정).
 * 다른 용도는 처음 보낼 때 물으므로 정한 적이 없으면 꺼짐이에요.
 */
export const sendsNow = ({ grants, revoked }, g) => hasGrant(grants, g) || (g.scope === 'workspace' && !hasGrant(revoked, g));

/**
 * 켜져 있는 [작업 공간]. 허용한 적이 없어도 보내므로, 허용이 하나도 없어도 [모두 철회]로 끌 것이 있는지와 누른 뒤 정말 꺼졌는지를 이것으로 봐요.
 * 서버의 [모두 철회]처럼 지금 참여한 워크스페이스와 그 안의 대화만 세요. ids: 화면에서 고를 수 있는 플랫폼. 연결을 확인하지 못했으면(null·undefined) 모든 플랫폼
 */
export function openWork(saved, rooms, spaces, ids) {
  const mine = (spaces || []).filter((s) => s.joined !== false && !s.deleted).map((s) => s.id);
  const targets = [...mine.map((spaceId) => ({ spaceId })), ...rooms.filter((r) => r.joined !== false && !r.archived && mine.includes(r.spaceId)).map((r) => ({ roomId: r.id }))];
  return (ids || CHAT_PLATFORM_IDS).flatMap((provider) => targets.map((x) => ({ ...x, provider, scope: 'workspace', version: 1 }))).filter((g) => sendsNow(saved, g));
}

/**
 * [모두 허용]으로 더 켤 것이 없는지: 이 플랫폼들(ids)의 모든 워크스페이스·채널·다이렉트 메시지의 모든 용도가 켜져 있고, 거둔 개인 요청도 없음.
 * 아직 물은 적이 없는 개인 요청(첨부한 파일 등)은 화면에 줄이 없어, 스위치를 모두 켰는데 단추가 남아 보이지 않게 여기서는 세지 않아요(누르면 함께 허용해요).
 */
export function allAllowed(saved, rooms, spaces, ids) {
  const mine = (spaces || []).filter((s) => s.joined !== false && !s.deleted).map((s) => s.id);
  const targets = [...mine.map((spaceId) => ({ spaceId })), ...rooms.filter((r) => r.joined !== false && !r.archived && mine.includes(r.spaceId)).map((r) => ({ roomId: r.id }))];
  return !saved.revoked.some((g) => ids.includes(g.provider) && g.spaceId === undefined && (g.roomId ?? null) === null)
    && ids.every((provider) => ['bot', 'context', 'service', 'workspace', 'game'].every((scope) => {
      const pick = (list) => list.filter((g) => g.provider === provider && g.scope === scope);
      const on = placesOf(pick(saved.grants));
      const off = scope === 'workspace' ? placesOf(pick(saved.revoked)) : null;
      return targets.every((x) => { const at = x.spaceId === undefined ? x.roomId : 's' + x.spaceId; return on.has(at) || (off && !off.has(at)); });
    }));
}
/** 이 허용들이 닿는 곳(대화 번호, 워크스페이스는 's번호'): 대화가 많아도 하나하나 다시 훑지 않게 */
function placesOf(list) {
  const at = new Set();
  for (const g of list) {
    if (g.version !== 1) continue;
    if (g.spaceId === undefined) at.add(g.roomId);
    else { at.add('s' + g.spaceId); for (const id of g.roomIds || []) at.add(id); }
  }
  return at;
}

/** [모두 허용]을 물을 때 받는 곳을 이름으로 말해요 */
export const allowAllNote = (t, ids) => t('composer.consent.allowAllNote', { names: ids.map(platformName).join(', ') });
/** 스위치 줄에 없는 허용(separateGrants)을 [그 줄에서 고를 수 있는 플랫폼에 내가 직접 시킬 때의 것, 나머지]로 */
export const splitOwn = (rows, ids) => [true, false].map((own) => rows.filter((g) => (g.spaceId === undefined && g.roomId === null && ids.includes(g.provider)) === own));

/** 철회가 됐는지: 그 줄이 목록에서 정말 빠졌는지로 봐요(모르는 모양의 줄이라도 남아 있으면 철회된 것이 아니에요). */
export const grantGone = (rows, g) => !rows.some((x) => x.provider === g.provider && x.scope === g.scope
  && (x.roomId ?? null) === (g.roomId ?? null) && (x.spaceId ?? null) === (g.spaceId ?? null));

/** 봇을 부를 때 함께 묻는 것: 그 대화에서 내가 쓴 글(내 봇의 답 포함). 봇이 방금 한 말도 모르고 답하지 않게(2026-12-27 소유자 결정 D-53) */
const postsWith = (g) => ({ provider: g.provider, scope: 'context', roomId: g.roomId, version: 1 });
/** 워크스페이스 전체를 골라도 내 글은 지금 있는 채널에만 저장되는지: 그 안에 내 글을 끈 곳(off, requireGrants)이 있으면 앞으로 참여할 채널은 빠져요 */
export const postsHereOnly = (off, spaceId, rooms) => !!off?.some((g) => (g.spaceId ?? rooms.find((r) => r.id === g.roomId)?.spaceId) === spaceId);
/** 봇을 부를 때 그 대화의 내 글도 함께 묻는지: 일부러 끈 대화이거나 둘을 함께 저장하지 못하는 옛 서버면 묻지 않아요. saved: 동의 기록 { revoked, together } */
export const asksPosts = (saved, g) => saved.together === true && !hasGrant(saved.revoked, postsWith(g));

/**
 * Wait for every decision before saving any. Recheck the complete server response before sending.
 * 봇을 부를 때는 부르기·내 글·첨부한 파일 가운데 아직 허용하지 않은 것을 한 번에 물어요(정함 147). 파일 하나만 남았으면 파일만 물어요.
 * confirm(grant, { posts, files, call, again, off }) → true 이 대화만 · { spaceId } 워크스페이스 전체(파일은 늘 내 요청 모두) · 'request' 내 글은 빼고 보냄(posts 가 'only' 일 때) · 'without' 이 봇은 빼고 보냄 · 그 밖은 보내지 않음.
 *   posts: 'with' 내 글도 함께 물음 · 'only' 부르기는 이미 허용했고 내 글을 물음(예전 판에서 부르기만 허용한 사람에게 한 번) · null 묻지 않음. files: true 첨부한 파일도 함께 물음 · 'on' 이미 허용해 함께 나감 · off: 이 플랫폼에서 내 글을 끈 곳들(동의 기록의 revoked) · call: 봇을 부르며 첨부한 파일만 물음
 *   again: 직접 시키는 일만 허용했던 서비스 봇의 자동 실행을 물음(정함 149. 그 표지를 적어 두지 않는 옛 서버면 이미 허용한 것으로 봐요)
 *   파일만 빼려면 그 답을 { choice, files: false } 로 싸요: 봇은 부르고 파일 허용은 저장하지 않아(다음에 붙이면 다시 물음) 봇이 볼 수 없다고 답해요(정함 154).
 *   설정에서 내 글을 일부러 끈 대화이거나 둘을 함께 저장하지 못하는 옛 서버면 내 글은 묻지 않아요. confirm 이 null 이면 묻지 않고 grants 를 허용했는지만 봐요.
 * → true 보냄 · { without: 뺀 허용들 } 그 봇이나 파일만 빼고 보냄(botCalls 의 without 에 넘겨요) · false 보내지 않음
 */
export async function requireGrants(api, grants, confirm, current) {
  if (!grants.length) return true;
  if (!current()) return false;
  let saved = await consentsOf(api);
  const has = (g) => hasGrant(saved.grants, saved.auto === true ? g : plainGrant(g));
  const lacks = (g) => !!g && !has(g);
  const decisions = [];
  const asked = new Set(); // 봇과 한 창에서 물은 파일
  const left = new Set(); // 허용하지 않고 빼는 것
  const without = [];
  for (const grant of grants) {
    if (asked.has(grant)) continue;
    const call = grant.scope === 'bot';
    const attached = grant.scope === 'files' && grants.some((g) => g.scope === 'bot' && g.provider === grant.provider);
    const mine = call && confirm && asksPosts(saved, grant) ? postsWith(grant) : null;
    const file = call ? grants.find((g) => g.scope === 'files' && g.provider === grant.provider) : null;
    const missing = lacks(grant);
    if (!missing && !lacks(mine)) continue;
    if (!confirm || !current()) return false;
    const answer = await confirm(grant, { posts: !mine ? null : missing ? 'with' : 'only', files: lacks(file) || (file ? 'on' : false), call: attached, again: missing && hasGrant(saved.grants, plainGrant(grant)), off: mine ? saved.revoked?.filter((g) => g.scope === 'context' && g.provider === grant.provider) || [] : [] });
    const cut = answer?.files === false && (attached || lacks(file)); // 파일은 빼고
    const choice = answer?.files === false ? answer.choice : answer;
    const both = [grant, mine].filter(Boolean);
    if (file) asked.add(file);
    if (cut) { left.add(attached ? grant : file); without.push(attached ? grant : file); }
    if (cut && attached && choice === true) continue;
    if (choice === 'without' && missing) {
      for (const g of [grant, file]) if (g) left.add(g);
      without.push(grant);
      continue;
    }
    if (choice === true) decisions.push(both.filter(lacks).map((g) => ({ ...g, allowed: true })));
    else if (Number.isSafeInteger(choice?.spaceId) && choice.spaceId > 0 && spaceScope(grant.scope) && grant.scope !== 'context'
      && Number.isSafeInteger(grant.roomId) && grant.roomId > 0) {
      decisions.push(both.map(({ provider, scope, version }) => ({ spaceId: choice.spaceId, provider, scope, version, allowed: true })));
    } else if (choice === 'request' && !missing) decisions.push([{ ...mine, allowed: false }]);
    else return false;
    if (lacks(file) && !cut) decisions.push([{ ...file, allowed: true }]);
  }
  for (const changes of decisions) {
    if (!current()) return false;
    saved = await consentsOf(api, changes.length > 1 ? { changes } : changes[0]);
  }
  if (!grants.every((g) => left.has(g) || has(g))) throw new Error('missing_ai_consent');
  return current() && (without.length ? { without } : true);
}

/**
 * 위의 스위치 줄(WorkspaceConsent)에 나오지 않는 허용. ids: 그 줄에서 고를 수 있는 플랫폼. 동료의 봇만 쓰는 플랫폼의 허용은 내가 연결하지 않아 그 줄에 없으니, 여기서 보고 거둬요(S2B-28).
 * 목록이 없으면(null) 연결을 확인하지 못한 것이라 모든 플랫폼이 줄에 있다고 봐요(다이렉트 메시지는 빼고). together: 내가 쓴 글도 그 줄에 나오는 서버(readConsents)
 */
export function separateGrants(grants, rooms, spaces, ids = null, together = false) {
  const spaceIds = spaces && new Set(spaces.filter((s) => s.joined !== false && !s.deleted).map((s) => s.id));
  const shown = new Map(rooms.filter((r) => r.joined !== false && !r.archived && (!spaceIds || spaceIds.has(r.spaceId))).map((r) => [r.id, r]));
  const inBoard = (g, dm = false) => (g.scope === 'context' ? together : spaceScope(g.scope)) && (ids ? ids.includes(g.provider) : !dm);
  return grants.filter((g) => g.spaceId ? !!spaceIds && !(spaceIds.has(g.spaceId) && inBoard(g))
    : !(shown.has(g.roomId) && inBoard(g, shown.get(g.roomId).dm)));
}

/**
 * 동의 화면의 이름: 채널은 '# 이름', 다이렉트 메시지는 사람 이름. 내부 번호는 보이지 않아요(MA7-08, Mac·폰 같이).
 * 같은 이름이 둘 이상이면 워크스페이스 이름을 붙이고, 이제 볼 수 없는 채널은 '나간 채널'로 말해요.
 */
export function consentNames(t, rooms = [], spaces = []) {
  const key = (r) => (r.dm ? '@' : '#') + r.title;
  const seen = new Map();
  for (const r of rooms) if (r.title) seen.set(key(r), (seen.get(key(r)) || 0) + 1);
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const spaceOf = (id) => { const s = spaces.find((x) => x.id === id); return s?.isDefault ? t('nav.allWorkspaces') : s?.name || ''; };
  // "가나다 팀 전체"를 [앞말, 이름, 뒷말]로: 자리가 모자란 단추는 이름만 줄여요. '전체 워크스페이스'와 나간 곳은 그 말 그대로예요
  const spaceParts = (id) => {
    const name = spaceOf(id);
    if (!name || spaces.find((x) => x.id === id)?.isDefault) return ['', name || t('composer.consent.leftSpace'), ''];
    const [before, after = ''] = t('composer.consent.spaceName', { name: '\n' }).split('\n');
    return [before, name, after];
  };
  return {
    spaceOf,
    room(id) {
      const r = byId.get(id);
      if (!r?.title) return t('composer.consent.leftRoom');
      const name = r.dm ? r.title : `# ${r.title}`;
      return [name, seen.get(key(r)) > 1 && !r.dm && spaceOf(r.spaceId)].filter(Boolean).join(' · ');
    },
    spaceParts,
    space: (id) => spaceParts(id).join(''),
  };
}
