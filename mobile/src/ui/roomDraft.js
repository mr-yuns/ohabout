// 방을 나갔다 돌아와도 같은 로그인 세션 안에서만 입력과 읽던 자리를 복원합니다. 쓰던 글은 앱을 껐다 켜도 남아요(room.drafts, bridge/draftStore.js).
// askTo: 질문하기로 고른 사람({ userId, name, tone, photoV }). 있으면 일반 글 대신 그 사람에게 질문으로 보냅니다.
// aiPicks: @ 목록에서 고른 봇 자리({ userId, name, start, end }, Mac 과 같은 모양). 글을 고치면 자리를 옮기고 겹친 것은 버려요(aiMentionText.mjs moveAiPicks).
// macroPick: / 목록에서 선택한 채널 봇 매크로({ item, rev, name, mode }, Mac 과 같은 @app/lib/roomMacros.js). 맨 앞 "/이름" 을 고치면 버려요.
// outbox: 보내자마자 목록 끝에 그리는 내 글(낙관적 보내기, Mac 의 @app/lib/outbox.js 와 같은 모양의 줄).
//   방을 나갔다 와도 같은 로그인 세션 안에서는 남아, 실패한 글을 그 자리에서 [다시 보내기]·[삭제]할 수 있어요.
//   끊긴 동안 보낸 글과 닿지 못한 글은 줄을 섰다가(queued, 시계 | ✕) 다시 이어지면 쓴 차례대로 저절로 가요(flush, Mac 의 App.jsx flushQueued 와 같은 규칙). 그 대화를 열어 두지 않아도 가요.
//   앱을 껐다 켜도, 로그인이 만료됐다 돌아와도 남아 이어서 가요: iPhone 은 뒤로 간 앱을 스스로 끄므로 Mac 과 달리 다시 켠 뒤에도 줄을 이어요. 같은 번호로 보내 서버가 한 번만 만들어요.
//   서버가 거절한 글만 '보내지 못했어요'(↻ | ✕)로 남고 저절로 다시 보내지 않아요. 봇을 부른 글은 5분, 그 밖의 글은 하루까지만 기다려요(stopLate).
import { t as tNow } from '@core/i18n/index.mjs';
import { toWire } from '@app/lib/listInput.js';
import { ASK_AGAIN_MS, askSame, askUnsure, backState, copyBehind, copyBody, copyLate, copyWaits, failState, maybeDelivered, nextLate, noAnswer, parkRoom, readyToPost, replyRef, restAsks, retryDelay, seeListed, stopLate, toAsk, tooLate, withoutLostReply } from '@app/lib/outbox.js';
import { publishUnsent } from '@app/lib/unsentMarks.js';
import { callsEveryone } from '@app/lib/mentions.js';
import { aiMentionCandidates, moveAiPicks, replyMentionInsert, replyMentionOf, replyMentionUntouched, resolveAiMentions } from '../../../app/electron/aiMentionText.mjs';
import { askBotInsert, botMentionToken } from '@core/botName.mjs';
import { keepMacroPick, roomMacroCandidates, roomMacroInsert, roomMacroOf, roomMacroPick, withRoomMacro } from '@app/lib/roomMacros.js';
import { svcMentionCandidates, svcMentionsOf } from '@app/lib/serviceBots.js';
import { slashAt } from '@app/lib/slash.js';
import { botHeldTooLong, botWaitOver, callsBot } from '@app/lib/sendBlock.js';
import { askTogether } from '@core/placeAsk.mjs';
import { followNames, saidNames } from '@core/people.mjs';
import { leftLogin, sameLogin } from '../bridge/sameLogin.js';
import { clearHeld, letGo, needsFit, stopFit, stopFits } from '../bridge/videoFit.js';
import { keepFile, keptFiles, keptList, readFile, stillKept, unreadable } from './keptFile.js';
import { holdUploads, leaveOut, sendWithFiles, shownId, uploadsOf } from './photoPost.js';

/**
 * 보낼 글에서 부른 사람(멘션)을 찾습니다. 본문은 잠겨 서버가 읽지 못하므로 부른 사람 번호를 따로 보내야 알림이 갑니다.
 * Mac 과 같은 규칙: 구성원 이름을 긴 것부터 "@이름" 으로 찾고, 채널에서는 @전체·@ALL·@Everyone 도 봅니다(1:1 에서는 쓰지 않음).
 * body: 봇 호출 표기를 떼지 않은 글(모두 부르기는 말풍선에 보이는 글 그대로 봐요). placed: 이 채널에 둔 서비스 봇(그 이름을 모두 부르기로 읽지 않게, placedBots.js).
 * @returns {{ mentions?: number[], mentionAll?: true }}
 */
export function mentionsOf(text, members = [], meId = 0, { dm = false, body = text, placed = [] } = {}) {
  const others = members.filter((m) => m.userId !== meId && m.name && !m.disabled);
  let rest = String(text || '');
  const ids = new Set();
  for (const name of [...new Set(others.map((m) => m.name))].sort((a, b) => b.length - a.length)) {
    if (!rest.includes(`@${name}`)) continue;
    for (const m of others) if (m.name === name) ids.add(m.userId);
    rest = rest.split(`@${name}`).join(' ');
  }
  const all = !dm && others.length > 0 && callsEveryone(body, members, placed);
  return { ...(ids.size ? { mentions: [...ids] } : {}), ...(all ? { mentionAll: true } : {}) };
}
/**
 * @ 목록 후보: 사람 먼저(나·사용 중지 빼고, 이름에 query 가 든 사람 6명까지), 이어서 부를 수 있는 봇 4개까지(Mac 과 같은 aiMentionCandidates),
 * 이 채널에 둔 서비스 봇 가운데 내가 부를 수 있는 것 4개까지(Mac 과 같은 svcMentionCandidates).
 * 봇 줄은 aiMention·mentionName(넣을 표기)이, 서비스 봇 줄은 svcBot 이 붙어요.
 */
export function mentionChoices(members = [], meId = 0, query = '', svcBots = []) {
  const people = members.filter((m) => m.userId !== meId && m.name && !m.disabled && m.name.toLowerCase().includes(query.toLowerCase())).slice(0, 6);
  return [...people, ...aiMentionCandidates(members, query).slice(0, 4), ...svcMentionCandidates(svcBots, query).slice(0, 4)];
}

/**
 * @ 목록에서 하나를 고른 뒤의 입력칸: 쓰던 "@조각"을 "@이름 "으로 바꾸고, 봇이면 그 자리를 고른 봇 자리(addAiPicks)로 돌려줘요.
 * caret: 지금 커서, query: "@" 뒤에 쓴 조각.
 */
export function pickMentionEdit(text, caret, query, m) {
  const before = text.slice(0, caret - query.length - 1);
  const name = m.aiMention ? m.mentionName : m.name;
  return {
    text: `${before}@${name} ${text.slice(caret)}`,
    caret: before.length + name.length + 2,
    addAiPicks: m.aiMention ? [{ userId: m.userId, name, start: before.length, end: before.length + name.length + 1 }] : [],
  };
}

/** 보낼 글에서 부른 봇(Mac 과 같은 resolveAiMentions): { ids, question, error }. 고른 자리(aiPicks)는 입력칸 글(rawText) 기준이에요. */
export const botsIn = ({ text, rawText, aiPicks }, members, options) => resolveAiMentions(rawText ?? text, members || [], aiPicks || [], options);

/** 보낼 글에서 부른 서비스 봇(Mac 과 같은 svcMentionsOf): { ids, error }. Mac 처럼 채널·다이렉트 메시지 본문의 일반 글에서만 불러요(스레드 답글·질문에서는 부르지 않아요) */
export const svcIn = ({ text, rawText, askTo }, members, placed, threadId = null) => (askTo || threadId ? { ids: [], error: '' } : svcMentionsOf(rawText ?? text, placed, members || []));

/**
 * 입력칸 맨 앞에서 "/" 를 치는 중이면 이 채널의 채널 봇 매크로 후보(Mac Composer 의 / 목록과 같은 lib/roomMacros.js roomMacroCandidates).
 * 채널 본문의 일반 글에서만: 다이렉트 메시지·스레드·질문에는 없어요. 에이전트 매크로는 내 봇이 맡을 수 없으면 canUse 가 거짓(흐리게 + 까닭).
 */
export function macroChoices(text, caret, roomBot, myBot, { dm = false, thread = false, asking = false } = {}) {
  if (dm || thread || asking || !roomBot) return [];
  const s = slashAt(text, caret);
  return s ? roomMacroCandidates(roomBot, s.query, myBot) : [];
}
/** 매크로를 선택한 뒤의 초안 바꾸기: 맨 앞 낱말을 "/이름 " 으로 바꾸고 선택을 기억해요(draft.edit 에 넘겨요, caret 은 입력칸 자리). */
export function pickMacroEdit(text, c) {
  const next = roomMacroInsert(text, c.name);
  return { text: next.text, caret: next.caret, macroPick: roomMacroPick(c) };
}

/**
 * 서버로 보낼 글 본문(일반 글·질문 공용). 부른 사람(멘션)은 번호로, 부른 봇은 meta.aiMentions 로 따로 보내요(본문은 잠겨 서버가 읽지 못함).
 * 봇 호출 표기("@○○님의 봇")는 사람 멘션으로 세지 않아요. ctx: { members, meId, dm, threadId, basis(질문 스레드의 직접 답 근거), roomBot(채널 봇 상태), placed(이 채널에 둔 서비스 봇) }
 * 선택했거나 이름을 다 친 채널 봇 매크로(macroPick·roomBot)는 글이 그 "/이름" 으로 시작하고 매크로가 그대로 있을 때만 meta.roomMacro 로 붙여요(에이전트 매크로는 내 봇도 부름).
 */
export function messageRequest({ text, rawText, aiPicks, files = [], clientId, replyTo, askTo, macroPick = null }, { members = [], meId, dm = false, threadId = null, basis = null, roomBot = null, placed = [] }) {
  const ask = askTo && !threadId;
  const bots = ask ? { ids: [], question: rawText ?? text } : botsIn({ text, rawText, aiPicks }, members);
  const { mentions, mentionAll } = mentionsOf(bots.question, members, meId, { dm: !!dm, body: rawText ?? text, placed });
  const svc = svcIn({ text, rawText, askTo }, members, placed, threadId).ids;
  const macro = !ask && !threadId && !dm ? roomMacroOf(rawText ?? text, macroPick, roomBot) : null;
  const said = saidNames(rawText ?? text, members); // 글을 쓴 지금의 이름(줄을 섰다가 나중에 가도 누구인지 알게, Mac Composer 와 같음)
  const meta = withRoomMacro({
    ...(ask ? { needsDecision: false } : {}),
    ...(replyTo && !threadId && !ask ? { replyTo: replyTo.id } : {}),
    ...(mentionAll ? { mentionAll: true } : {}),
    ...(bots.ids.length ? { aiMentions: bots.ids } : {}),
    ...(svc.length ? { svcMentions: svc } : {}),
  }, macro, meId);
  return {
    kind: ask ? 'question' : 'chat', body: text, clientId,
    ...(ask ? { targetUserId: askTo.userId } : {}),
    ...(files.length ? { files: files.map((f) => f.id) } : {}),
    ...(threadId ? { threadId } : {}),
    ...(mentions || bots.ids.length || svc.length ? { mentions: mentions || [] } : {}), // 봇만 불렀으면 빈 목록: 없으면 글을 잠글 때 "@○○님의 봇"에서 그 사람까지 찾아 불러요(core/content.mjs findMentions)
    ...(Object.keys(said).length ? { names: said } : {}),
    ...(Object.keys(meta).length ? { meta } : {}),
    ...(basis || {}),
  };
}

/**
 * [봇에게 묻기](Mac 과 같은 core/botName.mjs askBotInsert): 입력칸 앞에 (스레드면 인용 블록) + "@내 봇 "을 넣은 초안 바꾸기.
 * 방 본문이면 그 메시지에 인용 답장을 걸어요(replyable 일 때). 돌려주는 값은 draft.edit 에 그대로 넘겨요.
 */
/**
 * 답장할 때 답한 사람·봇을 입력칸 앞에 @로 넣는 초안 바꾸기(Mac Composer 와 같은 replyMentionOf·replyMentionInsert, 2026-12-13).
 * 다이렉트 메시지에서는 사람은 넣지 않고 봇만 넣어요. 넣을 것이 없으면 {}(draft.edit 에 그대로 넘겨도 됨).
 */
export function replyMentionPatch({ text, aiPicks, autoMention = null }, m, members, meId, { dm = false } = {}) {
  const target = replyMentionOf(m, members, meId);
  if (!target || (dm && !target.bot)) return {};
  const ins = replyMentionInsert(text, aiPicks, target, autoMention);
  return ins ? { text: ins.text, aiPicks: ins.picks, autoMention: target } : {};
}

/** 답장 취소: 자동으로 넣은 @표기를 손대지 않았으면 같이 지워요(Mac Composer dropAutoMention 과 같음). */
export function replyCancelPatch({ text, autoMention = null }) {
  return { replyTo: null, autoMention: null, ...(replyMentionUntouched(text, autoMention) ? { text: '', aiPicks: [] } : {}) };
}

export function askBotPatch({ text, aiPicks }, meRow, m, { quote = '', reply = false } = {}) {
  const ins = askBotInsert(text, aiPicks, { quote, token: botMentionToken(meRow), userId: meRow.userId, name: meRow.name });
  return { text: ins.text, aiPicks: ins.picks, ...(reply ? { replyTo: m, askTo: null } : {}) };
}

const sessions = new WeakMap();
/** 기다리는 사이(멘션 명단·봇 부르기 확인) 이 글이 바뀌었는지: 이 글의 값만 봐요. 앞서 보낸 글의 outbox·보냄 표시가 바뀐 것은 이 글이 바뀐 것이 아니에요. */
// 답장 대상(replyTo)은 보낼 때 쓰는 값(id)으로 견줘요: 같은 글의 새 객체가 들어와도 바뀐 것이 아니에요(Mac Composer 와 같음).
export const sameDraft = (a, b) => (a?.replyTo?.id ?? null) === (b?.replyTo?.id ?? null) &&
  ['text', 'files', 'askTo', 'aiPicks', 'macroPick'].every((k) => a?.[k] === b?.[k]);

/** 다시 쓸 일이 없는 파일들: 줄이기를 그만두고 원본을 놓아요 */
const quit = (files) => { stopFit(files.map((f) => f.key)); for (const f of files) letGo(f.blob); };

export function forgetRoomDrafts(room) {
  stopFits(); // 줄이던 파일과 고르기 창에서 받아 둔 원본은 다음 계정으로 이어지지 않아요
  clearHeld();
  sessions.delete(room);
  publishUnsent([]);
}

/** 대화 목록과 스레드 줄의 '보내지 못함' 표시(@app/lib/unsentMarks.js). 지금 로그인의 입력칸만 봐요. */
const mark = (room, session) => { if (sessions.get(room) === session) publishUnsent([...session.drafts.values()].flatMap((d) => d.snapshot().outbox)); };

/** 지금 서버에 보낼 수 있는지(접속 수가 많아 실시간 알림만 못 받는 때도 보내기는 돼요) */
export const up = (room) => room.connected !== false || !!room.conn?.readable;
/** 사람이 누른 글을 바로 보내 볼지: 앱으로 막 돌아와 다시 잇는 중이면 기다리지 않고 보내 봐요. 닿지 못하면 줄을 서요(Mac 의 connected 와 같음) */
const near = (room) => up(room) || (room.conn?.state?.status === 'connecting' && room.conn.state.reason !== 'manual');

export function roomDraft(room, userId, roomId, threadId) {
  let session = sessions.get(room);
  // store: 로그인하는 도중(기기 보관이 아직 열리기 전)에 그려졌으면 열린 뒤 새로 이어요
  if (!session || session.epoch !== room.epoch || session.userId !== userId || session.store !== room.drafts) {
    session = { epoch: room.epoch, userId, store: room.drafts, drafts: new Map(), still: sameLogin(room) };
    sessions.set(room, session);
    queueMicrotask(() => mark(room, session)); // 앞 로그인의 표시를 지움(그리는 중에 불릴 수 있어, 다른 화면은 그린 뒤에 고쳐요)
  }
  const key = `${roomId}/${threadId || 0}`;
  if (!session.drafts.has(key)) {
    const draft = new Draft();
    draft.still = session.still;
    draft.asks = () => asksOf(room, roomId, draft);
    draft.up = () => up(room);
    draft.near = () => near(room);
    draft.away = async (item, still) => {
      if (callsBot(item.body?.meta)) await mayCall(room, { userId, roomId, meta: item.body.meta }, true);
      await sendRow({ room, roomId, draft, item, still, onCopyFail: () => draft.onCopyFail() });
    };
    const mine = session;
    draft.askSent = () => settleRows(room, mine);
    draft.onCopyFail = () => mine.onCopyFail?.();
    draft.onOutbox = () => mark(room, mine);
    session.drafts.set(key, draft);
    draft.keepIn(room.drafts, key);
    if (draft.snapshot().outbox.length) queueMicrotask(draft.onOutbox);
  }
  return session.drafts.get(key);
}

/** 스레드 답글의 "채널에도 보내기" 사본을 채널에 한 번(Mac 의 sendThreadCopy 와 같음) */
export async function sendCopy(room, roomId, body) {
  try { await room.api('POST', `/api/rooms/${roomId}/messages`, body); } catch (e) { if (e?.code !== 'post_unavailable') throw e; } // 이미 갔고 그 뒤 지워짐
}

// 허용했는지 확인하지 못한 까닭이 연결이나 서버 사정인지(허용하지 않은 것·부를 수 없는 것과 구별)
const cantCheck = (e) => ['offline', 'server_busy', 'not_room_server', 'too_fast'].includes(e?.code) || e?.status >= 500 || e?.status === 408;
/**
 * 봇을 부르는 줄을 보내기 전에 허용한 봇인지 봐요. auto: 줄에서 저절로 가는 것. 묻는 창을 띄우지 않고, 그 대화를 열지 않았을 수 있어 구성원은 새로 받아요.
 * 확인하지 못했으면(consent_unchecked) 줄에서 더 기다리고, 허용하지 않은 것이면 ↻ 로 남아요(#waitsFor)
 * → 보낼 meta: 사람이 눌러 보낼 때 허용하지 않은 봇은 빠져요
 */
export async function mayCall(room, about, auto = false) {
  if (!auto) return room.authorizeBotCalls({ ...about, quiet: false, how: 'send' });
  if (!up(room)) throw Object.assign(new Error(''), { code: 'offline' });
  try {
    const { members } = await room.api('GET', `/api/rooms/${about.roomId}?limit=1`);
    return await room.authorizeBotCalls({ ...about, members, quiet: true });
  } catch (e) { throw cantCheck(e) && e.code !== 'offline' ? Object.assign(new Error(''), { code: 'consent_unchecked' }) : e; }
}

/**
 * 줄 하나를 서버로: 파일을 다 올린 뒤에 글을 보내요. got(답): 진짜 글을 목록에 넣는 손.
 * 스레드 답글을 채널에도 올릴 것(item.also)이면 답글이 닿은 뒤에만 사본을 한 번 보내요. 실패해도 답글은 그대로예요(onCopyFail). 끊겨서 가지 못했으면 이어진 뒤 사본만 마저 보내요(copy_waits, #go).
 */
export async function sendRow({ room, roomId, draft, item, still, got = null, onCopyFail }) {
  const post = (body) => { if (item.uploads) draft.posting(item.cid); return room.api('POST', `/api/rooms/${roomId}/messages`, body); };
  const out = await sendWithFiles(item, { room, still, post, onUp: (files) => draft.shown(item.cid, files) });
  await got?.(out);
  if (!item.also) return;
  still(); // 그사이 계정을 바꿨으면 줄로 남아, 돌아왔을 때 이어서 보내요
  const [reply] = out?.messages || [];
  const wait = () => Object.assign(new Error(''), { code: 'copy_waits' });
  if (copyBehind(draft.snapshot().outbox, item.cid)) throw wait();
  try { await sendCopy(room, roomId, copyBody(item.also, item.cid, false, replyRef(reply?.id, reply?.meta?.files))); } catch (e) { still(); if (copyWaits(e, up(room))) throw wait(); onCopyFail(); }
}

/**
 * 답을 받지 못한 채 남은 글이 서버에 이미 갔는지 처음 보낸 번호로 묻는 일(sent)과, 이미 간 답글의 채널 사본을 마저 보내는 일(copy). 한 줄마다 차례로 불러요.
 * sent(번호) → true · 'gone'(갔지만 그 뒤 지워졌거나 지금은 볼 수 없는 글) · false · null(모름). copy(줄) → false: 끊겨서 가지 못함(줄을 두고 다음에 다시)
 */
function asksOf(room, roomId, draft) {
  const epoch = room.epoch;
  let reply = null; // 이미 간 답글(사본이 그 파일을 가리켜요)
  return {
    sent: async (cid) => {
      if (epoch !== room.epoch) return null; // 묻는 사이 계정을 바꿈
      try {
        [reply] = (await room.api('GET', `/api/rooms/${roomId}/messages/sent/${cid}`)).messages;
        return epoch === room.epoch ? !!reply : null;
      } catch (e) {
        return e?.code === 'post_unavailable' ? 'gone' : null;
      }
    },
    copy: ({ cid, also }) => sendCopy(room, roomId, copyBody(also, cid, true, replyRef(reply?.id, reply?.meta?.files))).catch((e) => { if (copyWaits(e, up(room))) return false; if (epoch === room.epoch) draft.onCopyFail(); return true; }),
  };
}

/** 워크스페이스와 함께 사라진 방들: 쓰던 글과 보내지 못한 글은 두고 저절로 보내기와 동영상 줄이기를 멈춰요. 돌아오면 줄은 ↻ 로, 입력칸의 것은 보낼 때 다시 줄여요 */
export function pauseRooms(room, roomIds) {
  for (const [key, draft] of sessions.get(room)?.drafts || []) if (roomIds.includes(Number(key.split('/')[0]))) draft.pause();
}

/**
 * 다시 이어졌을 때(앱을 껐다 켠 뒤에도): 줄을 선 글을 대화마다 쓴 차례대로 보내요. 화면을 열지 않은 대화의 것도요.
 * '보내지 못했어요'로 남은 글은 저절로 보내지 않고, 답만 받지 못한 것일 수 있으면 처음 보낸 번호로 물어 이미 간 글을 조용히 지워요.
 * 없거나 알 수 없으면 4초 뒤 한 번 더 묻고(@app/lib/outbox.js noAnswer), 끊겨서 묻지 못하면 다음 연결 때 다시 물어요.
 * 이미 간 답글이 채널에도 보낼 것이었으면 사본을 마저 보내요(가지 못하면 onCopyFail).
 */
export async function settleUnsent(room, userId, onCopyFail = () => {}) {
  backUnsent(room, userId);
  const session = sessions.get(room);
  if (!session) return;
  session.onCopyFail = onCopyFail;
  for (const draft of session.drafts.values()) { draft.flush(); draft.askUnsure(); }
  await settleRows(room, session);
}
/** 기기에 남아 있던 줄 선 글과 보내지 못한 글을 줄로 되살려요(그 대화를 열지 않아도, 끊겨 있어도 목록이 알리게). */
export function backUnsent(room, userId) {
  for (const scope of room.drafts?.kept((s, v) => s.startsWith('unsent:') || (s.startsWith('chat:') && !!v.cid)) || []) roomDraft(room, userId, ...scope.slice(scope.indexOf(':') + 1).split('/').map(Number));
}
/** 끊겨 있는 동안: 갔는지 묻던 줄도 다른 글처럼 ↻ 로 보여요(@app/lib/outbox.js restAsks). 연결 띠가 뜬 때 불러요(MobileApp.jsx) */
export function restUnsent(room) {
  for (const draft of sessions.get(room)?.drafts.values() || []) draft.restAsks();
}
/** 물을 줄(back)이 있는 입력칸마다 물어요. 그사이 로그아웃하거나 계정을 바꿨으면 그만둬요(다른 계정으로 사본이 가지 않게). */
async function settleRows(room, session) {
  const live = () => sessions.get(room) === session && session.epoch === room.epoch;
  for (const draft of [...session.drafts.values()]) {
    if (!live()) return;
    await draft.settle({ live, online: () => up(room), again: () => {
      clearTimeout(session.timer);
      session.timer = setTimeout(() => { if (live() && up(room)) void settleRows(room, session); }, ASK_AGAIN_MS + 50);
      session.timer.unref?.();
    } });
  }
}

// 보내지 못한 글 한 줄에서 기기에 남길 것(파일은 kept, 내용은 bridge/fileKeep.js)과, 껐다 켠 뒤의 줄(back: 서버에 이미 갔는지 아직 묻지 않음)
// wrote: 파일이 있는 줄은 쓴 그대로(글·답장·고른 봇)도 적어요. 남긴 파일이 그 뒤에 사라질 수도 있어서, 다음에 켤 때 남은 파일과 함께 입력칸에 돌려놓을 수 있게
// gone: 기기에 남기지 못한 파일의 이름
// maybe: 이미 갔을 수 있음, sent: 이벤트로 이미 왔지만 끝내지 못함(@app/lib/outbox.js backState)
// wait: 줄을 섰거나 보내는 중이던 글. 다시 켜면 줄로 돌아와 이어지는 대로 가요(이미 갔을 수 있어도 같은 번호라 한 번만). 이 표시가 없으면 거절된 글이거나 옛 판의 줄이라 저절로 보내지 않아요
const waits = (x) => x.state === 'queued' || x.state === 'sending';
const keepRow = (x) => {
  const { cid, roomId, threadId, createdAt, askedAt, tries, text, authorId, authorName, body, also, uploads, lost, gone, wrote } = x;
  return {
    cid, roomId, threadId, createdAt, tries, text, authorId, authorName, body: { ...body, files: undefined }, ...(also ? { also } : {}), ...(uploads ? { kept: keptList(uploads) } : {}), ...(lost ? { lost } : {}), ...(wrote ? { wrote: { ...wrote, ...shortReply(wrote.replyTo) } } : {}), ...goneOf([...(gone || []), ...(uploads || []).filter((f) => !f.kept && !f.onMac).map((f) => f.name)]),
    ...(maybeDelivered(x) ? { maybe: 1 } : {}), ...(x.state === 'sent' ? { sent: 1 } : {}), ...(waits(x) ? { wait: 1, ...(askedAt ? { askedAt } : {}) } : {}),
  };
};
const goneOf = (gone) => (gone.length ? { gone } : {});
const shortReply = (replyTo) => (replyTo ? { replyTo: { ...replyTo, body: String(replyTo.body ?? '').slice(0, QUOTE_MAX) } } : {});
// lost: 파일이 다 있지 않은 줄(파일을 남기지 않던 옛 판의 줄, 남기지 못했거나 남기기 전에 꺼짐). 가지 않은 글이면 글과 남은 파일을 입력칸에 돌려놓아요(settle)
const backRow = ({ kept, maybe, sent, wait, ...x }, store) => {
  const have = keptFiles(store, kept);
  const uploads = uploadsOf(have);
  const gone = [...(x.gone || []), ...(kept || []).filter((f) => !have.some((h) => h.key === f.key)).map((f) => f.name)];
  const lost = x.lost || gone.length || (kept && !uploads.length) ? 1 : 0;
  const back = backState({ sent, tries: x.tries }, maybe);
  return { ...x, code: '', error: '', files: uploads.map((f) => f.shown), ...(uploads.length ? { uploads, ...(maybe ? { posting: true } : {}) } : {}), ...(wait && !lost ? { tries: back.tries, state: 'queued' } : back), ...goneOf(gone), lost };
};

const empty = () => ({ text: '', replyTo: null, askTo: null, aiPicks: [], macroPick: null, files: [], busy: false, error: '', autoMention: null, also: false, names: null });
const KEPT = ['replyTo', 'askTo', 'aiPicks', 'macroPick', 'autoMention', 'also', 'names']; // also: 스레드 답글을 "채널에도 보내기". 글과 함께 기기에 남기는 것(없으면 답장·질문·봇 부르기가 보통 글로 가요)
const FILES_MAX = 5; // 한 메시지에 붙이는 파일(Composer.jsx attach)
const QUOTE_MAX = 2000; // 답장 대상은 어떤 글인지 보일 만큼만
const NO_OUTBOX = Object.freeze([]);

class Draft {
  state = { ...empty(), outbox: NO_OUTBOX };
  listeners = new Set();
  clientId = null; // 질문을 보내는 번호(다시 보내도 서버가 한 번만 만듦)
  asked = null; // 답을 받지 못한 질문 { cid, back, asked }: 서버에 이미 갔는지 물을 것(@app/lib/outbox.js toAsk·noAnswer 와 같은 모양)
  position = null;
  onCopyFail = () => {}; // 이미 간 답글의 채널 사본이 가지 못함(roomDraft 가 이음)
  asking = new Set(); // 지금 갔는지 묻는 중인 번호
  onOutbox = () => {}; // 보낼 줄이 바뀜(roomDraft 가 이음)
  askSent = () => {}; // 물을 줄이 생겨 지금 물음(roomDraft 가 이음)
  still = () => {}; // 이 글을 쓴 로그인인지(roomDraft 가 넣음). 아니면 'cancelled' 로 멈춰요
  up = () => true; // 지금 보낼 수 있는지(roomDraft 가 넣음)
  near = () => true; // 사람이 누른 글을 바로 보내 볼지(roomDraft 가 넣음)
  hand = null; // 이 대화를 연 화면이 줄 하나를 보내는 손(RoomScreen.jsx). 없으면 away
  away = async () => {}; // 화면 없이 줄 하나를 보내는 손(roomDraft 가 넣음)
  runs = new Map(); // 보내는 중인 줄의 번호 → { done: 끝나면 풀림, holds: 뒤에 쓴 글이 기다려야 하는지 }
  keeping = new Map(); // 붙인 파일을 기기에 남기는 중인 줄의 번호 → 그 일

  snapshot = () => this.state;
  subscribe = (listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  update(patch) {
    this.state = { ...this.state, ...patch };
    if ('outbox' in patch) this.touchUnsent?.(); // 보낼 줄을 먼저 적고 쓰던 글을 지워요(그 사이에 꺼져도 글이 남게)
    if (['text', 'files', ...KEPT].some((k) => k in patch)) this.touch?.(!this.state.text && !this.state.files.some((f) => f.kept), 'files' in patch);
    if ('outbox' in patch) this.onOutbox();
    for (const listener of this.listeners) listener();
  }

  /** 앱을 껐다 켜도 남게 기기 보관(bridge/draftStore.js)에 이어요. 남아 있던 글이 있으면 되살려요. key: '<방>/<스레드 또는 0>' */
  keepIn(store, key) {
    if (!store) return;
    const kept = store.attach(`chat:${key}`, {
      files: () => this.state.files.map((f) => f.key),
      read: () => {
        const { text, files, replyTo } = this.state;
        const kept = keptList(files);
        if (!text && !kept.length) return null;
        return { text, ...Object.fromEntries(KEPT.map((k) => [k, this.state[k]])), ...shortReply(replyTo), ...(kept.length ? { kept } : {}), ...(this.clientId ? { cid: this.clientId } : {}) };
      },
      clear: () => { quit(this.state.files); this.update(empty()); }, // 나간 채널: 줄이던 동영상도 그만둬요
    });
    this.clientId = kept?.cid || null;
    this.#askLater(this.clientId);
    if (kept) this.state = { ...this.state, text: String(kept.text || ''), ...Object.fromEntries(KEPT.filter((k) => kept[k] != null).map((k) => [k, kept[k]])), files: keptFiles(store, kept.kept) };
    this.store = store;
    this.touch = (none, now) => store.touch(`chat:${key}`, none, now);
    const ids = () => this.state.outbox.map((x) => [`${x.cid}${x.state === 'sent' ? '!' : maybeDelivered(x) ? '?' : ''}${waits(x) ? '~' : ''}`, ...(x.uploads || []).map((f) => (f.kept ? f.up?.id || 0 : ''))].join('/')).join(); // 파일을 남기거나 올릴 때마다 번호까지 다시 적어요
    const rows = store.attach(`unsent:${key}`, { read: () => { const list = this.state.outbox.map(keepRow); return list.length ? list : null; }, clear: () => { quit(this.state.outbox.flatMap((x) => x.uploads || [])); this.setOutbox([]); } });
    if (rows?.length) this.state = { ...this.state, outbox: rows.map((x) => backRow(x, store)).filter((x) => x.uploads || x.body?.body || x.gone || x.state === 'sent') };
    this.#watchLate();
    let saved = ids();
    this.touchUnsent = () => {
      const now = ids();
      if (now !== saved) store.touch(`unsent:${key}`, !now, true); // 다시 켰을 때의 모습이 같으면(보내는 중 → 끊겨 줄을 섬) 다시 쓰지 않아요
      saved = now;
    };
  }

  /** 화면에 한 번 알려요. 기다리는 사이 로그아웃하거나 계정을 바꿨으면 앞 사람의 글·파일 일을 새 사람의 화면에 알리지 않아요 */
  say(message) {
    try { this.still(); } catch (e) { if (leftLogin(e)) return; throw e; }
    this.tell?.(message);
  }

  /** 워크스페이스와 함께 사라진 방: 저절로 보내기와 줄이기를 그만둬요. 바로 뒤에 입력칸이 내려가며 맡기는 것(carry)도 받지 않아요 */
  pause() {
    this.stopCarry?.();
    this.awayAt = 0;
    this.paused = true;
    clearTimeout(this.again);
    if (this.state.outbox.some(waits)) this.setOutbox(parkRoom(this.state.outbox, this.state.outbox[0].roomId)); // 줄은 ↻ 로(Mac 과 같음). 이미 떠난 요청의 답이 오면 그 답을 따라요
    stopFit([...this.state.files, ...this.state.outbox.flatMap((x) => x.uploads || [])].map((f) => f.key));
  }

  /** 껐다 켠 뒤 돌아온 파일의 내용을 읽어 그림을 보여요(이 대화를 열 때). 하나씩 읽어 화면이 멈추지 않아요. 입력칸의 것 가운데 읽을 수 없는 것은 빼고 까닭을 알려요(tell). */
  async load(tell = this.tell) {
    this.tell = tell;
    if (this.state.also && !this.state.text && !this.state.files.length) this.update({ also: false }); // 켜기만 하고 나간 "채널에도 보내기"는 다음 답글에 이어지지 않아요
    for (const x of this.state.outbox.filter((one) => one.gone && !one.back && !one.inFlight)) this.takeBack(x);
    if (!this.store?.files) return;
    if (this.loading) { this.more = true; return; } // 읽는 사이에 돌아온 파일은 이어서
    this.loading = true;
    try {
      for (const f of this.state.files.filter((x) => !x.blob)) {
        const next = { ...f };
        const ok = await readFile(this.store, next);
        if (!ok && stillKept(this.store, f)) continue;
        this.update({ files: this.state.files.flatMap((x) => (x.key !== f.key ? [x] : ok ? [next] : [])) });
        if (!ok) this.say(unreadable(f.name).message);
      }
      for (const { cid, uploads = [] } of this.state.outbox) {
        for (const x of uploads.filter((f) => !f.blob)) {
          if (!(await readFile(this.store, x))) continue;
          x.shown = { ...x.shown, id: shownId(x) };
          const item = this.state.outbox.find((one) => one.cid === cid);
          if (!item) break;
          holdUploads({ uploads: [x] }, true);
          this.shown(cid, item.uploads.map((one) => one.shown));
        }
      }
    } finally { this.loading = false; }
    if (this.more) { this.more = false; await this.load(); }
  }

  /** 보내기가 끝났거나 입력칸에서 뺀 파일은 바로 지워요(고르기 창에서 받아 둔 큰 동영상의 원본도). 되돌릴 수 있는 것에는 부르지 않아요. */
  forgetFiles(files) { for (const f of files || []) letGo(f.blob); this.store?.files?.drop((files || []).filter((f) => f.kept).map((f) => f.key)); }

  /** 이 줄을 지금 입력칸에 돌려놓을 수 없는 까닭(문구 열쇠). 답장이나 질문을 쓰는 중이거나 "채널에도 보내기"를 달리 고른 글을 쓰는 중이면 다른 곳에 갈 글에 섞이니 줄로 둬요. 없으면 '' */
  noRoom({ uploads = [], also = false }) {
    const { files, replyTo, askTo, text } = this.state;
    if (replyTo || askTo || ((text.trim() || files.length) && !!this.state.also !== !!also)) return 'composer.backBusy';
    return uploads.length && files.length + uploads.length > FILES_MAX ? 'mobile.composer.tooManyFiles' : '';
  }

  /** 파일이 다 있지 않은 줄(lost): 쓴 글·답장과 남은 파일을 입력칸에 돌려놓고(쓰던 글이 있으면 그 뒤에) 줄을 없애요. 빠진 파일은 이름을 한 번 알려요. 돌려놓을 수 없으면(noRoom) 줄을 그대로 두고 false */
  takeBack(item) {
    if ((item.uploads || []).some((f) => this.state.files.some((x) => x.key === f.key))) { this.discard(item.cid); return true; } // 이미 돌려놓았는데 줄을 지우기 전에 꺼졌던 것
    if (this.noRoom(item)) return false;
    const files = (item.uploads || []).map(({ shown: _s, up, ...f }) => ({ ...f, ...(up?.id ? { id: up.id } : {}) }));
    const { text: mine, files: now } = this.state;
    const id = item.body?.meta?.replyTo;
    const { text, replyTo, aiPicks, macroPick } = item.wrote || { text: String(item.body?.body || ''), replyTo: id ? { id } : null }; // 쓴 그대로를 적지 않던 옛 줄은 보내려던 것에서
    const patch = { ...(replyTo ? { replyTo } : {}), ...(!mine.trim() && !now.length ? { also: !!item.also && !!(text || files.length) } : {}), ...(files.length ? { files: [...now, ...files] } : {}) };
    if (!mine.trim()) Object.assign(patch, { text, aiPicks: aiPicks || [], macroPick: macroPick || null });
    else if (text && mine.trim() !== text.trim() && !mine.endsWith(`\n\n${text}`)) { // 이미 돌려놓은 글이면 거듭 붙이지 않아요
      patch.text = `${mine.trimEnd()}\n\n${text}`;
      const to = patch.text.length - text.length;
      patch.addAiPicks = (aiPicks || []).map((x) => ({ ...x, start: x.start + to, end: x.end + to }));
    }
    if (Object.keys(patch).length) this.edit(patch);
    this.touch?.(!this.state.text && !this.state.files.some((f) => f.kept), true); // 줄을 지우기 전에 입력칸을 먼저 적어요(그 사이에 꺼져도 어느 한쪽에는 남게)
    this.discard(item.cid);
    if (item.gone) this.say(unreadable(item.gone.join(', ')).message);
    if (files.length) void this.load();
    return true;
  }

  row(cid) { return this.state.outbox.find((x) => x.cid === cid); }
  patchRow(cid, patch) { this.setOutbox(this.state.outbox.map((x) => (x.cid === cid ? { ...x, ...patch } : x))); }

  /** 이미 서버에 간 줄: 채널에도 올릴 것이었으면 사본을 마저 보내고 줄과 파일을 지워요. yes: asksOf 의 답. 사본을 다 보낼 때까지 줄을 숨긴 채 남겨, 그사이 앱이 꺼지거나 계정을 바꿔도 다음에 이어서 보내요 */
  async went(item, yes, copy) {
    if (yes === true && item.also) {
      this.patchRow(item.cid, { state: 'sent', back: false, checking: false });
      const late = copyLate(item); // 하루가 지난 사본도 저절로 올리지 않아요
      const ok = !late && !copyBehind(this.state.outbox, item.cid) && await copy(item);
      try { this.still(); } catch { return; }
      if (late) this.onCopyFail();
      else if (ok === false) { this.#copyLater(item.cid); return; }
    }
    this.discard(item.cid);
    this.forgetFiles(item.uploads);
  }

  /** 답글은 갔지만 채널 사본이 가지 못함(끊김, 빠르기 한도, 앞선 사본을 기다림): 줄을 숨긴 채 남겨 다시 이어질 때(settle) 사본만 마저 보내요. 연결이 붙어 있으면 잠시 뒤 스스로 */
  #copyLater(cid) {
    const tries = (this.row(cid)?.tries || 0) + 1;
    this.patchRow(cid, { state: 'sent', inFlight: false, back: true, checking: false, asked: 0, tries });
    if (!this.up()) return;
    clearTimeout(this.copyAgain);
    this.copyAgain = setTimeout(() => { if (this.up()) void this.askSent(); }, Math.max(ASK_AGAIN_MS, retryDelay(tries)) + 50);
    this.copyAgain.unref?.();
  }

  /** 목록으로 받은 글이 답을 받지 못한 채 줄로 돌아온 내 글과 같은 말: 번호로 물어요. 그동안 줄을 그리지 않아 같은 글이 둘로 보이지 않아요(@app/lib/outbox.js seeListed) */
  see(msg, meId, since) {
    const next = seeListed(this.state.outbox, msg, meId, since);
    if (next === this.state.outbox) return;
    this.setOutbox(next);
    void this.askSent();
  }

  /** 다시 연결됐을 때: 답을 받지 못한 채 실패로 남은 글도 물을 줄로 */
  askUnsure() {
    const next = askUnsure(this.state.outbox);
    if (next !== this.state.outbox) this.setOutbox(next);
  }

  /**
   * 답을 받지 못한 글이 서버에 갔는지 묻고, 간 것은 지워요. 질문부터 봐요: 줄을 입력칸에 돌려놓으면 입력칸의 질문 번호가 없어져요.
   * live(): 아직 같은 로그인인지, online(): 연결돼 있는지, again(): 잠시 뒤 한 번 더 묻게 함
   */
  async settle({ live = () => true, online = () => false, again = () => {} } = {}) {
    const { sent, copy } = this.asks();
    const once = async (cid, then) => { // 겹쳐 불러도 한 번에 하나만
      if (this.asking.has(cid)) return;
      this.asking.add(cid);
      try {
        const yes = await sent(cid);
        if (live()) await then(yes);
      } finally { this.asking.delete(cid); }
    };
    // 질문은 줄이 아니라 입력칸에 남아 있어요: 이미 갔으면 입력칸을 비우고, 가지 않았으면 그대로 둬요
    const q = this.asked;
    if (q && toAsk(q)) await once(q.cid, (yes) => {
      if (this.asked !== q) return; // 그사이 고치거나 다시 보냄
      if (yes) {
        const { files } = this.state;
        this.clientId = this.asked = null;
        this.update(empty());
        this.forgetFiles(files);
      } else if (yes === false || online()) {
        const [next] = noAnswer([q], q.cid, yes === false);
        this.asked = next.back ? next : null;
        if (next.asked) again();
      }
    });
    for (const { cid } of this.state.outbox.filter((x) => toAsk(x))) {
      if (!live()) return;
      const row = () => this.state.outbox.find((x) => x.cid === cid && x.back && !x.inFlight); // 그사이 [다시 보내기]를 눌렀으면 그 답을 따라요(같은 번호라 두 번 가지 않음)
      if (!row() || !toAsk(row())) continue;
      await once(cid, async (yes) => {
        if (!row()) return;
        if (yes) { await this.went(row(), yes, copy); return; }
        if (yes === null && !online()) return;
        this.setOutbox(noAnswer(this.state.outbox, cid, yes === false));
        if (this.row(cid).seen && (yes === false || !this.row(cid).asked)) this.patchRow(cid, { seen: 0, looked: this.row(cid).tries }); // 같은 말인 다른 글이었거나 끝내 모름: 줄을 다시 보여요
        const now = this.row(cid);
        if (now.asked) again();
        else if (!now.back && now.lost && !(now.gone && !this.tell)) this.takeBack(now); // 돌려놓을 수 없으면 줄로 남아요
      });
    }
  }
  #askLater(cid) { this.asked = cid ? { cid, state: 'failed', back: true } : null; }

  /** addAiPicks: 이번에 고른 봇 자리(글을 바꾼 뒤의 자리). 글이 바뀌면 이전에 고른 자리는 옮겨요. aiPicks 를 직접 주면 그 값을 써요(askBotPatch). */
  /** 쓰던 글의 @이름이 누구인지 글과 함께 남기고, 그사이 바뀐 이름을 따라가요(Mac Composer 와 같음) */
  follow(members) {
    const { text, names, busy } = this.state;
    if (busy || (!names && !text.includes('@'))) return;
    const next = followNames(text, names, members);
    const now = Object.keys(next.names).length ? next.names : null;
    if (next.text !== text) this.edit({ text: next.text, names: now });
    else if (JSON.stringify(now) !== JSON.stringify(names)) this.update({ names: now });
  }

  edit({ addAiPicks = null, ...patch }) {
    this.clientId = this.asked = null;
    if ('text' in patch && !('aiPicks' in patch) && patch.text !== this.state.text) patch.aiPicks = moveAiPicks(this.state.text, patch.text, this.state.aiPicks);
    if (addAiPicks?.length) patch.aiPicks = [...(patch.aiPicks ?? this.state.aiPicks), ...addAiPicks];
    if ('text' in patch && !('macroPick' in patch)) patch.macroPick = keepMacroPick(patch.text, this.state.macroPick);
    this.update({ ...patch, error: '' });
  }

  /**
   * 기다리던 보내기를 화면을 떠난 뒤에도 이어 가기(Mac 은 @app/lib/heldAway.js): 붙인 파일이 다 오르면 run() 을 한 번 불러요.
   * 그사이 글·답장·질문·봇이나 파일 수(올리지 못해 빠짐)가 바뀌면 그만두고, 글은 입력칸에 그대로 둬요.
   * run 이 false 로 답하면(처음 부르는 봇이라 물어야 함) 보내지 않은 것이라, 5분 안에 돌아온 입력칸이 이어받아요(takeCarry).
   * at·bot: 처음 누른 시각과 AI 가 일을 시작하는 글인지. 그런 글은 누른 지 30분이 지나면 그만두고, 끊겨 있으면 5분까지만 이어지기를 기다려요(flush 가 다시 봐요). whole: 큰 동영상도 다 줄인 뒤에(질문은 보낼 줄이 이어서 줄이지 않아요)
   */
  carry(run, { at = Date.now(), bot = false, whole = false } = {}) {
    this.stopCarry?.();
    if (this.paused) return;
    this.heldAt = at;
    this.offAt = 0;
    const was = this.state;
    const same = () => sameDraft({ ...was, files: 0 }, { ...this.state, files: 0 }) && this.state.files.length === was.files.length;
    const look = async () => {
      const ok = same();
      if (ok && this.state.files.some((f) => f.pending || (whole && needsFit(f.blob)))) return;
      if (ok && bot && !whole && !this.up()) { this.offAt ||= Date.now(); return; }
      this.stopCarry();
      if (ok && !(bot && (botHeldTooLong(at) || botWaitOver(this.offAt))) && await run() === false && same()) this.awayAt = Date.now();
    };
    const off = this.subscribe(look);
    this.stopCarry = () => { this.stopCarry = this.seeCarry = null; off(); };
    this.seeCarry = look;
    look();
  }

  /** 돌아온 입력칸이 이어받음: 아직 보내지 않고 기다리는 중이었으면 { at: 처음 누른 시각, since: 끊긴 것을 안 시각(있으면) } */
  takeCarry() {
    const waiting = !!this.stopCarry || (!!this.awayAt && !botWaitOver(this.awayAt));
    this.stopCarry?.();
    this.awayAt = 0;
    this.paused = false;
    return waiting ? { at: this.heldAt, ...(this.offAt ? { since: this.offAt } : {}) } : null;
  }

  async send(onSend) {
    const { text, files, replyTo, askTo, aiPicks, macroPick, busy } = this.state;
    if (busy || (!text.trim() && !files.length) || files.some((f) => f.pending)) return;
    const clientId = this.clientId ??= crypto.randomUUID();
    this.asked = null;
    this.touch?.(!text, true); // 번호를 함께 적어, 답을 받기 전에 앱이 꺼져도 같은 질문이 두 번 가지 않게 해요
    this.update({ busy: true, error: '' });
    try {
      await onSend({ text: toWire(text).trim(), rawText: text, aiPicks, macroPick, files, replyTo, askTo, clientId }, this.still); // 글머리표 "• " 는 마크다운 "- " 로
      if (this.clientId === clientId) {
        this.clientId = null;
        this.update(empty()); // 보낼 줄(outbox)은 그대로 둬요
        this.forgetFiles(files);
      } else {
        // 전송 중에 이어 쓴 문장과 새 인용·첨부만 남깁니다.
        this.update({
          busy: false,
          text: this.state.text === text ? '' : this.state.text,
          aiPicks: this.state.text === text ? [] : this.state.aiPicks,
          macroPick: this.state.text === text ? null : this.state.macroPick,
          replyTo: this.state.replyTo === replyTo ? null : this.state.replyTo,
          askTo: this.state.askTo === askTo ? null : this.state.askTo,
          files: this.state.files.filter((f) => !files.some((x) => x === f || (f.key && x.key === f.key))),
        });
        this.forgetFiles(files);
      }
    } catch (err) {
      if (this.clientId === clientId && ['offline', 'server_busy'].includes(err?.code)) this.#askLater(clientId); // 갔는데 답만 받지 못했을 수 있음: 다시 연결되면 물음
      this.update({ busy: false, error: err?.message || tNow('mobile.draft.sendFailed') });
    }
  }

  // ---------- 낙관적 보내기(일반 글): 보내기를 누르면 입력칸을 바로 비우고, 글은 '보내는 중' 줄로 목록 끝에 바로 보여요.

  /**
   * 지금 쓴 글을 보낼 줄에 넣고 보냅니다. 첨부를 올리는 중이거나 보낼 것이 없으면 아무것도 하지 않아요(null).
   * makeItem({ text, files, replyTo, askTo }, cid) → 보낼 줄 한 칸(@app/lib/outbox.js 의 outItem). cid 는 서버의 clientId 로도 가서
   * 응답을 잃고 다시 보내도 서버가 글을 한 번만 만들어요. deliver(item, still) → 보내고 진짜 글을 목록에 넣는 Promise(still: 서버로 보낼 때마다 앞에서 부름, sameLogin.js).
   * 돌려주는 값: 보내기가 끝나면(성공·실패 모두) 풀리는 Promise.
   */
  post(makeItem, deliver) {
    const { text, files, replyTo, askTo, aiPicks, macroPick } = this.state;
    if ((!text.trim() && !files.length) || files.some((f) => f.pending)) return null;
    const uploads = uploadsOf(files);
    const made = makeItem({ text: toWire(text).trim(), rawText: text, aiPicks, macroPick, files: uploads.map((x) => x.shown), replyTo, askTo }, crypto.randomUUID()); // 글머리표 "• " 는 마크다운 "- " 로
    const item = uploads.length ? { ...made, uploads, wrote: { text, replyTo, aiPicks, macroPick } } : made;
    holdUploads(item, true);
    this.clientId = null;
    this.update({ text: '', replyTo: null, askTo: null, aiPicks: [], macroPick: null, files: [], error: '', autoMention: null, also: false, outbox: [...this.state.outbox, item] });
    return this.deliver(item.cid, deliver);
  }

  /** 입력칸을 거치지 않고 바로 보내는 글(photoItem, photoPost.js). 쓰던 글과 붙여 둔 파일은 그대로예요. */
  push(item, deliver) {
    this.setOutbox([...this.state.outbox, item]);
    return this.deliver(item.cid, deliver);
  }

  /**
   * 실패한 글을 같은 clientId 로 다시 보냅니다(답장할 원문이 없어져 거절된 글은 원문 없이). 끊겨 있으면 줄을 서요.
   * 껐다 켠 뒤 서버에 갔는지 아직 모르는 줄(back)은 먼저 물어요(그동안 도는 표시). 간 것이면 정리하고, 입력칸에 돌려놓을 줄(lost)은 가지 않은 것을 안 뒤에만 돌려놓아요(번호가 바뀌어 두 번 갈 수 있어서).
   * 묻지 못하면 lost 는 다시 누를 수 있게 두고, 나머지는 같은 번호로 보내요.
   */
  retry(cid, deliver) { return this.#retry(cid, deliver).finally(() => this.#next(cid)); }
  async #retry(cid, deliver) {
    if (!this.row(cid) || this.row(cid).inFlight) return undefined;
    if (this.row(cid).back && (this.near() || this.row(cid).lost)) {
      const { sent, copy } = this.asks();
      this.patchRow(cid, { state: 'sending', error: '', inFlight: true, checking: false, asked: 0 });
      const yes = await sent(cid);
      const now = this.row(cid);
      if (!now) return undefined;
      if (yes) return this.went(now, yes, copy);
      this.patchRow(cid, { state: 'failed', inFlight: false, ...(yes === false ? { back: false } : {}) });
      if (yes === null && now.lost) { this.say(tNow('core.conn.unreachable')); return undefined; }
    }
    const lost = this.row(cid).lost ? this.row(cid) : null;
    if (lost) { const no = this.noRoom(lost); if (no) this.say(tNow(no)); else this.takeBack(lost); return undefined; }
    this.setOutbox(this.state.outbox.map((x) => (x.cid === cid && !x.inFlight ? { ...withoutLostReply(x), askedAt: Date.now() } : x)));
    return this.deliver(cid, deliver);
  }

  /**
   * 보내지 못한 글이나 줄 선 글을 지웁니다(동영상을 줄이는 중이면 그것도 그만둠). 돌려주는 함수를 부르면 있던 자리에 다시 둬요(기기에도 다시 적음).
   * 줄 선 글은 되돌리면 이어서 가고, 보내던 중에 그만둔 글은 ↻ 로 다시 보내요.
   */
  discard(cid) {
    const at = this.state.outbox.findIndex((x) => x.cid === cid);
    let item = this.state.outbox[at];
    const before = new Set(this.state.outbox.slice(0, Math.max(0, at)).map((x) => x.cid)); // 되돌리면 이 글들 바로 뒤에(기기 시계가 바뀌었어도 있던 자리로)
    this.setOutbox(this.state.outbox.filter((x) => x.cid !== cid));
    if (item && waits(item)) stopFit((item.uploads || []).map((f) => f.key));
    if (item?.inFlight && item.state === 'sending') item = { ...item, state: 'failed', inFlight: false };
    this.#next(cid); // 이 글을 기다리던 뒤의 글
    return item && (() => {
      if (this.state.outbox.some((x) => x.cid === cid)) return;
      const list = this.state.outbox;
      const to = list.findLastIndex((x) => before.has(x.cid)) + 1;
      this.setOutbox([...list.slice(0, to), item, ...list.slice(to)]);
      if (item.state === 'queued') void this.deliver(cid, this.hand || this.away, true).catch((e) => this.say(e?.message));
      else if (item.back) void this.askSent();
    });
  }

  /** 실시간 이벤트로 진짜 글이 먼저 왔어요: 줄을 숨기고(sent), 보내기 응답이 오면 뺍니다(@app/lib/outbox.js 의 markSent). */
  markSent(cid, realId) { this.arrive(realId, cid); this.patchRow(cid, { state: 'sent', realId }); }

  arrived = new Map(); // 서버에 닿은 내 글 번호 → 보낸 줄의 번호(cid). 짝을 잘못 맞춘 글이었으면(다른 기기에서 보낸 같은 말) ''
  /** 보낸 줄의 진짜 글을 앎(이벤트·목록의 짝 맞춤이나 보내기 응답). 같은 말을 이어 보내도 한 글이 두 줄과 맞지 않게 적어 둬요 */
  arrive(id, cid) {
    this.#unmatch(cid);
    this.arrived.set(id, cid);
  }
  #unmatch(cid) { for (const [id, x] of this.arrived) if (x === cid) this.arrived.set(id, ''); }

  /** 짝이 없는 내 글이 이벤트로 옴: 같은 말인 실패 줄이 사실은 이 글일 수 있어 번호로 물어요. 갔으면 빼고(채널에도 올릴 것이 있으면 마저 보냄), 아니면 그대로 둬요. */
  askSame(msg, meId) {
    const next = askSame(this.state.outbox, msg, meId);
    if (next === this.state.outbox) return;
    this.setOutbox(next);
    void this.askSent();
  }

  setOutbox(outbox) {
    const old = this.state.outbox;
    if (outbox.length !== old.length) { // 사진 판에서 보낸 줄이 사라지거나(보냄·지움) 되돌아오면 그 그림을 놓거나 다시 붙들어요
      const cids = (list) => new Set(list.map((x) => x.cid));
      const [was, now] = [cids(old), cids(outbox)];
      for (const x of outbox) if (x.uploads && !was.has(x.cid)) holdUploads(x, true);
      for (const x of old) if (x.uploads && !now.has(x.cid)) holdUploads(x, false);
    }
    if (this.arrived.size) for (const x of outbox) if (x.state === 'failed') this.#unmatch(x.cid); // 간 줄 알았지만 가지 않은 글
    this.update({ outbox: outbox.length ? outbox : NO_OUTBOX });
    this.#watchLate();
  }

  /** 줄 선 글은 봇을 부른 것이면 5분, 그 밖은 하루까지만 기다려요(실제 시각으로 세서 잠든 동안도 지난 것으로 봄). 넘으면 ↻ 로 두고, 한 번이라도 보냈던 글이면 이미 갔는지 물어요(@app/lib/outbox.js stopLate) */
  #watchLate() {
    clearTimeout(this.late);
    const left = nextLate(this.state.outbox);
    if (left === null) return;
    this.late = setTimeout(() => { this.stopLate(); this.#next(); }, left + 50);
    this.late.unref?.();
  }
  stopLate() {
    const next = stopLate(this.state.outbox);
    if (next === this.state.outbox) return;
    this.setOutbox(this.near() ? next : restAsks(next)); // 끊긴 채 늦은 글은 물을 수 없으니 바로 ↻ 로(막 다시 잇는 중이면 곧 물음)
    if (this.up()) void this.askSent();
  }
  restAsks() {
    if (this.up()) return;
    const next = restAsks(this.state.outbox);
    if (next !== this.state.outbox) this.setOutbox(next);
  }

  /** 한 장 올릴 때마다: 그 줄의 첨부를 서버가 준 번호로(도중에 끊기거나 다시 들어와도 그림을 그 번호로 찾음) */
  shown(cid, files) { this.setOutbox(this.state.outbox.map((x) => (x.cid === cid ? { ...x, files } : x))); }

  /** 줄인 파일이면 줄에 보이는 이름·크기·가로세로도 줄인 것으로 */
  resized(cid, item, x) {
    if (x.shown.size === x.size) return;
    x.shown = { ...x.shown, name: x.name, size: x.size, w: x.w, h: x.h };
    this.shown(cid, item.uploads.map((one) => one.shown));
  }

  /** 다 올려 이제 글을 보내요. 이 표시가 있어야 실시간 이벤트의 글과 짝을 맞춰요(@app/lib/outbox.js matchPending). */
  posting(cid) { this.setOutbox(this.state.outbox.map((x) => (x.cid === cid ? { ...x, posting: true } : x))); }

  /** 줄을 선 글을 모두 쓴 차례대로 보내요: 다시 이어졌을 때(settleUnsent), 연결된 채 닿지 못한 글을 잠시 뒤 다시 볼 때, 기다리게 하던 글이 끝났을 때(#next). 끊겨 있거나 로그인이 바뀌었으면 그대로 둬요 */
  flush() {
    clearTimeout(this.again);
    try { this.still(); } catch { return; }
    this.stopLate();
    if (!this.up()) return;
    this.seeCarry?.();
    for (const { cid } of this.state.outbox.filter((x) => x.state === 'queued')) void this.deliver(cid, this.hand || this.away, true).catch((e) => this.say(e?.message));
  }

  /**
   * 글 하나가 끝나(갔거나 ↻ 가 되거나 지워짐) 줄에서 빠졌으니, 그 글을 기다리던 글이 남아 있으면 이어서 보내요. 연결된 채로는 다시 보낼 계기가 따로 없어요.
   * 그 글이 아직 줄에 있으면(닿지 못해 더 기다림) 하지 않아요: 이어질 때나 정해 둔 때(again)에 함께 가고, 끝없이 되풀이하지 않아요.
   */
  #next(cid) { if (this.row(cid)?.state !== 'queued' && this.up() && this.state.outbox.some((x) => x.state === 'queued')) this.flush(); }

  /**
   * 줄 하나를 보내요. by(줄, still, auto) → 보내고 진짜 글을 목록에 넣는 Promise. auto: 사람이 누른 것이 아니라 줄에서 저절로(flush)
   * 끊겨 있으면 줄을 서요(queued). 같은 대화에서는 쓴 차례대로 하나씩 가요: 앞의 글이 가는 중이면 끝나기를 기다리고, 줄을 서 있으면 함께 서요.
   * 막 보낸 사진·파일은 올리는 동안 뒤에 쓴 글을 막지 않아요(줄을 섰던 것은 막음). 줄이는 중인 큰 파일은 아무도 막지 않아요(Mac 과 같음).
   */
  deliver(cid, by, auto = false) {
    const item = this.row(cid);
    if (!item || item.inFlight) return Promise.resolve(); // 보내는 중에 [다시 보내기]를 또 눌러도 한 번만
    const run = { holds: auto || !item.uploads?.length };
    this.runs.set(cid, run);
    run.done = this.#go(cid, by, auto).finally(() => { if (this.runs.get(cid) !== run) return; this.runs.delete(cid); this.#next(cid); });
    return run.done;
  }

  /** 이 줄보다 먼저 가야 하는 글 하나(목록에 보이는 차례. 쓴 시각은 기기 시계가 바뀌면 뒤집혀 보지 않아요). all: 막 보낸 사진이 다 오르기도 기다림(줄을 섰던 글) */
  #ahead(cid, all) {
    const list = this.state.outbox;
    return list.slice(0, list.findIndex((x) => x.cid === cid)).find((x) => !(x.uploads || []).some((f) => needsFit(f.blob)) && (x.inFlight ? all || this.runs.get(x.cid)?.holds : x.state === 'queued'));
  }

  /**
   * 사람이 새로 보낸 글이 앞의 줄 선 글에 막혔으면, 정해 둔 때(again)를 기다리지 않고 앞 글부터 바로 한 번 더 보내 봐요. 이 글은 그 뒤에 이어서 가고, 이번에도 닿지 못하면 함께 기다려요.
   * 서버가 잠시 막은 글(too_fast)과 봇을 허용했는지 서버가 답하지 못한 글(consent_unchecked)은 정해 둔 간격을 지켜요.
   */
  #hurry(cid) {
    const first = this.#ahead(cid, false);
    if (first && !first.inFlight && !['too_fast', 'consent_unchecked'].includes(first.code)) this.flush();
  }

  /** 붙인 파일을 올리기 전에 기기에 먼저 남겨요(도중에 꺼져도 남게). 끊겨 줄을 서는 동안에도 바로 해 둬요. 위치가 남아 보내지 않겠다고 한 것은 빼고, 남는 것이 없으면 오류(place) */
  #keep(item) {
    const { cid } = item;
    if (!item.uploads?.length) return null;
    if (!this.keeping.has(cid)) this.keeping.set(cid, (async () => {
      const no = await askTogether([...item.uploads], async (x) => { await keepFile(this.store, x, { room: true }); this.resized(cid, item, x); this.touchUnsent?.(); }, (ids) => this.store.askPlaces(ids));
      for (const x of no) {
        if (!leaveOut(item, x)) throw Object.assign(new Error(''), { code: 'cancelled', place: true });
        this.shown(cid, item.uploads.map((one) => one.shown));
      }
    })().finally(() => this.keeping.delete(cid)));
    return this.keeping.get(cid);
  }

  async #go(cid, by, auto) {
    const here = () => (auto ? this.up() : this.near());
    const line = () => this.patchRow(cid, { state: 'queued', inFlight: false }); // 앞의 글이 가거나 다시 이어질 때 함께(flush)
    const going = here();
    this.patchRow(cid, { state: !going ? 'queued' : this.row(cid).state === 'sent' ? 'sent' : 'sending', error: '', code: '', inFlight: going, back: false, checking: false, asked: 0 });
    const { uploads } = this.row(cid);
    let kept = !uploads?.length;
    try {
      if (!kept) await this.#keep(this.row(cid));
      kept = true;
      if (!going) return;
      this.still();
      if (!auto) this.#hurry(cid);
      for (let first = this.#ahead(cid, auto); first; first = this.#ahead(cid, auto)) {
        const run = first.inFlight && this.runs.get(first.cid);
        if (!run) { line(); return; }
        await run.done.catch(() => {});
        this.still();
        if (!this.row(cid)) return;
      }
      if (!here()) { line(); return; }
      if (auto && tooLate(this.row(cid))) { line(); this.stopLate(); return; } // 잠들었다 깨어나 이제야 차례가 온, 너무 오래 기다린 글
      if (!auto && uploads?.length) this.setOutbox(this.state.outbox.map((x) => (x.cid === cid ? readyToPost(x) : x)));
      const item = this.row(cid);
      if (!item) return;
      await by({ ...item }, this.still, auto);
      this.setOutbox(this.state.outbox.filter((x) => x.cid !== cid));
      this.forgetFiles(uploads);
    } catch (err) {
      if (!going && this.row(cid)?.inFlight) return; // 파일을 남기는 사이에 이어져 이미 보내는 중: 그쪽이 같은 오류를 다뤄요
      if (err?.place) { this.discard(cid); this.forgetFiles(uploads); return; } // 보낼 것이 그 파일뿐이었어요
      if (err?.code === 'keep_full' || err?.code === 'keep_failed') { this.discard(cid); this.forgetFiles(uploads); throw err; } // 남길 자리가 없음: 보내지 않고 바로 알려요
      const x = this.row(cid);
      if (!x) return;
      if (err?.code === 'copy_waits') { this.#copyLater(cid); return; }
      if (err?.code === 'post_unavailable' && x.tries > 0) { this.setOutbox(this.state.outbox.filter((one) => one !== x)); this.forgetFiles(uploads); return; } // 답만 받지 못하고 갔던 글이 그 뒤 지워짐
      // 이벤트로 진짜 글이 이미 왔으면(sent) 실패를 보이지 않고, 번호로 확인한 뒤 줄을 빼요(서버가 바빠 실패로 돌아왔지만 실제로는 만들어진 글). 글을 보내기 전(올리다 실패)이면 언제나 줄로 남겨요.
      const came = x.state === 'sent' && (!x.uploads || x.posting);
      const wait = x.state !== 'failed' && this.#waitsFor(err, kept, auto); // failed: 보내는 사이 멈춰 둠(pause)
      this.patchRow(cid, { inFlight: false, tries: (x.tries || 0) + 1, ...(wait || came ? {} : { seen: 0 }), ...(came ? { back: true } : { state: wait ? 'queued' : 'failed', code: err?.code || '', error: wait ? '' : err?.message || tNow('mobile.message.tryLater') }) });
      if (came) void this.askSent();
      else if (wait && this.up()) { // 연결은 붙어 있는데 요청만 닿지 못함: 다시 보낼 계기가 없으니 잠시 뒤 스스로
        clearTimeout(this.again);
        this.again = setTimeout(() => this.flush(), retryDelay(this.row(cid).tries));
        this.again.unref?.();
      }
    }
  }

  /** 이 실패는 줄에서 기다리면 되는 것인지(아니면 ↻): 닿지 못함, 로그인이 끝나거나 바뀜(돌아오면 이어서 감), 봇을 허용했는지 확인하지 못함, 한꺼번에 저절로 보내다 걸린 빠르기 한도. kept: 파일을 기기에 다 남긴 뒤인지(그 전의 실패는 파일의 문제라 기다려도 같음) */
  #waitsFor(err, kept, auto) {
    if (['unauthorized', 'locked', 'session_changed', 'consent_changed'].includes(err?.code) || leftLogin(err)) return true;
    if (!kept || err?.code === 'consent_declined') return false;
    return failState(err, this.up()) === 'queued' || (auto && ['too_fast', 'consent_unchecked'].includes(err?.code));
  }
}
