// 채널 안 안내 줄(kind 'system', 서버가 남기는 평문)의 글을 Mac·폰이 같은 규칙으로 정합니다.
// - meta.event 를 아는 줄은 지금 서버가 쓰는 문구로 다시 만들어요(옛 방에 저장된 옛 문구가 그대로 보이지 않게).
// - 모르는 줄은 저장된 본문을 쓰되, 서버가 예전에 내던 문구와 글자 하나까지 같을 때만 새 문구로 바꿔요(본문 일부를 치환하지 않음).
// who: true 면 그 줄에는 사람이 있어요(본문에 이름이 이미 든 줄과 서버 관리자가 남긴 줄은 false).
// 화면에 보이는 글은 systemRef/systemLine 이 사전(system.*)에서 보는 사람의 언어로 찾아요. 이 파일의 한국어 문구는 옛 본문을 알아보는 열쇠(데이터)일 뿐이에요.
import { josa } from './roomTerms.mjs';
import { createI18n } from './i18n/index.mjs';

// hangul-ok-start: 저장된 옛 본문을 알아보는 열쇠(데이터)
// 안내 줄은 채널에만 남아요(들어옴·나감은 서버 memberNote 가 다이렉트 메시지를 건너뛰고, 나머지는 채널 설정 PATCH 에서만 남김). 그래서 문구가 방 종류로 갈리지 않아요.
const JOIN = '채널에 들어왔어요.';
const LEAVE = '채널에서 나갔어요.';
const GUIDE = { first: '이 채널의 봇 지침을 올렸어요.', changed: '이 채널의 봇 지침을 바꿨어요.', cleared: '이 채널의 봇 지침을 삭제했어요.' };
const LINK = { put: '이 채널의 링크를 넣었어요.', changed: '이 채널의 링크를 바꿨어요.', cleared: '이 채널의 링크를 삭제했어요.' };
const CONTEXT_ON = '질문 조사 때 최근 메시지 참고를 켰어요.';
const CONTEXT_OFF = '질문 조사 때 최근 메시지 참고를 껐어요.';
const CONTEXT_ADMIN = '서버 관리자가 막아 최근 메시지 참고가 꺼졌어요.';
const HISTORY_ON = '새 구성원에게 이전 메시지 보이기를 켰어요.';
const HISTORY_OFF = '새 구성원에게 이전 메시지 보이기를 껐어요.';
const FLOW = { on: '작업 흐름을 켰어요.', off: '작업 흐름을 껐어요.' };
const CHAIN = { on: '봇끼리 서로 부르기를 켰어요.', off: '봇끼리 서로 부르기를 껐어요.' };
// hangul-ok-end

/** 서버가 예전(방·채널·대화·채팅 시절)에 저장하던 문구 → 지금 문구. git log -S 로 server/src/server.js 의 지난 문구를 모았어요.
 *  지금 문구와 글자가 같은 옛 본문(예전 "채널" 시절의 들어옴·나감·링크)은 열쇠로 두지 않아요(표에 없으면 본문 그대로 = 지금 문구). */
// hangul-ok-start: 서버가 저장한 옛 본문(매칭 데이터)
export const LEGACY_SYSTEM_TEXT = new Map([
  ['방에 들어왔어요.', JOIN], ['대화에 들어왔어요.', JOIN], ['채팅에 들어왔어요.', JOIN],
  ['방에서 나갔어요.', LEAVE], ['대화에서 나갔어요.', LEAVE], ['채팅에서 나갔어요.', LEAVE],
  ['AI 지침을 올렸어요.', GUIDE.first], ['AI 지침을 바꿨어요.', GUIDE.changed], ['AI 지침을 바꿨어요', GUIDE.changed], ['봇 지침을 바꿨어요.', GUIDE.changed],
  ['AI 지침을 지웠어요.', GUIDE.cleared], ['AI 지침을 지웠어요', GUIDE.cleared], ['AI 지침을 삭제했어요.', GUIDE.cleared], ['봇 지침을 삭제했어요.', GUIDE.cleared],
  ['이 방의 링크를 넣었어요.', LINK.put], ['이 채팅의 링크를 넣었어요.', LINK.put],
  ['이 방의 링크를 바꿨어요.', LINK.changed], ['이 채팅의 링크를 바꿨어요.', LINK.changed],
  ['이 방의 링크를 지웠어요.', LINK.cleared], ['이 채널의 링크를 지웠어요.', LINK.cleared], ['이 채팅의 링크를 삭제했어요.', LINK.cleared],
  ['질문 조사 때 최근 대화 참고를 켰어요.', CONTEXT_ON], ['질문 조사 때 최근 채팅 참고를 켰어요.', CONTEXT_ON],
  ['질문 조사 때 방의 최근 대화 참고를 켰어요. 이제 질문받은 사람의 AI가 질문 전 30분 안의 글과 그 질문의 댓글을 참고해요(AI 서비스로 전달돼요).', CONTEXT_ON],
  ['질문 조사 때 채널의 최근 대화 참고를 켰어요. 이제 질문받은 사람의 AI가 질문 전 30분 안의 글과 그 질문의 댓글을 참고해요(AI 서비스로 전달돼요).', CONTEXT_ON],
  ['질문 조사 때 채널의 최근 대화 참고를 켰어요. 이제 질문받은 사람의 AI가 질문 전 30분 안의 메시지와 그 질문의 답글을 참고해요(AI 서비스로 전달돼요).', CONTEXT_ON],
  ['질문 조사 때 방의 최근 대화 참고를 껐어요.', CONTEXT_OFF], ['질문 조사 때 채널의 최근 대화 참고를 껐어요.', CONTEXT_OFF], ['질문 조사 때 최근 대화 참고를 껐어요.', CONTEXT_OFF], ['질문 조사 때 최근 채팅 참고를 껐어요.', CONTEXT_OFF],
  ['서버 관리자가 막아 최근 대화 참고가 꺼졌어요.', CONTEXT_ADMIN], ['서버 관리자가 막아 최근 채팅 참고가 꺼졌어요.', CONTEXT_ADMIN],
  ['서버 관리자가 이 기능을 막아, 질문 조사 때 방의 최근 대화 참고가 꺼졌어요. 다시 허용되면 방 설정에서 다시 켤 수 있어요.', CONTEXT_ADMIN],
  ['서버 관리자가 이 기능을 막아, 질문 조사 때 채널의 최근 대화 참고가 꺼졌어요. 다시 허용되면 채널 설정에서 다시 켤 수 있어요.', CONTEXT_ADMIN],
  ['새 구성원에게 이전 대화 보이기를 켰어요.', HISTORY_ON], ['새 구성원에게 이전 대화 보이기를 켰어요. 이제 초대받는 사람은 이전 대화도 봐요.', HISTORY_ON], ['새 구성원에게 이전 채팅 보이기를 켰어요.', HISTORY_ON],
  ['새 구성원에게 이전 대화 보이기를 껐어요.', HISTORY_OFF], ['새 구성원에게 이전 대화 보이기를 껐어요. 이제 초대받는 사람은 들어온 뒤의 대화부터 봐요.', HISTORY_OFF], ['새 구성원에게 이전 채팅 보이기를 껐어요.', HISTORY_OFF],
  // "채팅" 시절(운영 1.0.41)의 봇 지침 문구는 서버가 저장한 적이 없고 화면 상수에만 있었어요. 그 시절 문구를 빠짐없이 알아보려고 함께 둬요.
  ['이 채팅의 봇 지침을 올렸어요.', GUIDE.first], ['이 채팅의 봇 지침을 바꿨어요.', GUIDE.changed], ['이 채팅의 봇 지침을 삭제했어요.', GUIDE.cleared],
]);
// hangul-ok-end

const ADMIN_LINES = new Set([CONTEXT_ADMIN]);

// 지금 문구 → 사전 키(system.*). 이벤트 없이 저장된 줄도 지금 문구(또는 LEGACY_SYSTEM_TEXT 로 바꾼 문구)와 같으면 이 키로 그려요.
const KEY_BY_TEXT = new Map([
  [JOIN, 'system.memberJoin'], [LEAVE, 'system.memberLeave'],
  [GUIDE.first, 'system.aiGuide.first'], [GUIDE.changed, 'system.aiGuide.changed'], [GUIDE.cleared, 'system.aiGuide.cleared'],
  [LINK.put, 'system.link.put'], [LINK.changed, 'system.link.changed'], [LINK.cleared, 'system.link.cleared'],
  [FLOW.on, 'system.flowOn'], [FLOW.off, 'system.flowOff'], [CHAIN.on, 'system.botChainOn'], [CHAIN.off, 'system.botChainOff'],
  [HISTORY_ON, 'system.historyOn'], [HISTORY_OFF, 'system.historyOff'],
  [CONTEXT_ON, 'system.questionContextOn'], [CONTEXT_OFF, 'system.questionContextOff'], [CONTEXT_ADMIN, 'system.questionContextAdmin'],
]);

// "(으)로": 받침이 없거나 ㄹ 받침이면 '로', 그 밖의 받침이면 '으로'. 한글로 끝나지 않으면 '(으)로'(roomTerms.mjs 의 josa).
// 서버가 저장하는 글(stageRoles.mjs stageMovedText)과 글자 하나까지 같아야 해서, 영문 끝 글자는 읽는 소리로 짐작하지 않고 '(으)로'로 둬요.
const toward = (word) => (/[가-힣]$/.test(String(word || '').trim()) ? josa(word, '으로/로') : '(으)로'); // hangul-ok: 글자 범위 판정
/** 진행 단계가 바뀌었다는 안내 한 줄. Mac·폰 화면이 이 함수로 같은 문구를 그려요. 방 서버가 남기는 본문은 electron/stageRoles.mjs(서버 사본)의 같은 함수(시험이 같은 글인지 확인). */
export const stageMovedText = (label) => `진행 단계를 ‘${label}’${toward(label)} 넘겼어요.`; // hangul-ok: systemText(옛 API)의 ko 글, 서버 stageRoles 사본과 같아야 함

/**
 * 안내 줄 하나의 글.
 * @param {{ body?: string, meta?: object }} m 메시지(kind 'system')
 * 오늘 한국어 글을 돌려주는 옛 API(시험·옛 부름용): systemRef 로 정한 키를 한국어 사전에서 찾은 글이에요.
 * @param {{ stageMoved?: (label: string) => string }} [opts] 주면 단계 이동 줄만 이 함수의 글로(기본: 사전)
 * @returns {{ text: string, who: boolean }}
 */
export function systemText(m, { stageMoved } = {}) {
  const meta = m?.meta && typeof m.meta === 'object' ? m.meta : {};
  const ref = systemRef(m); // 이름 없는 문장 = 오늘 글. 결정표는 systemRef 하나만 둬요.
  if (stageMoved && meta.event === 'stage' && meta.to?.label) return { text: stageMoved(meta.to.label), who: true };
  koT ||= createI18n('ko').t;
  return { text: ref.key ? koT(ref.key, ref.params) : ref.text, who: ref.who };
}
let koT; // 처음 쓸 때 한 번 만들어요(모듈을 읽을 때 t 를 부르지 않음)

/**
 * 안내 줄 하나를 사전 키로: 보는 사람의 언어로 통째 문장을 만들 수 있게 { key, params, needsName } 을 돌려줘요.
 * - hasName: 화면이 사람 이름을 자리에 넣을 수 있는지(Mac 은 늘 true, 목록 미리보기는 글쓴이 이름이 있을 때). 이름 없이 그리는 줄은 "○○ 님이" 없는 문장.
 * - needsName: key 의 {name} 자리를 화면이 채워야 하는지(Mac 은 이 자리에 <Who> 를 끼워요). 봇끼리 멈춤 줄처럼 params.name 이 이미 있으면 false.
 * - 어떤 줄인지 모르는 본문(서버 새 버전)은 key 가 null 이고 저장된 본문 text 를 그대로 써요.
 * 사전을 안 거치는 쪽은 systemLine 을 쓰면 돼요. 영어 줄에는 이 파일의 한국어 문구가 쓰이지 않아요.
 * @param {{ body?: string, meta?: object, authorName?: string }} m 메시지(kind 'system')
 * @param {{ hasName?: boolean, stageLabel?: (label: string) => string, channel?: string, names?: (list: string[]) => string }} [opts] stageLabel: 단계 이름을 보여 줄 글로 바꾸는 자리(지금은 그대로)
 *   channel·names: 채널 봇 글의 {channel}(채널 이름)·{name}(사람 이름들을 이은 글) 자리를 채울 값(roomBotParts)
 * - who: 이 줄에 사람이 있는지(이름 없는 오늘 글 systemText 의 who 와 같아요).
 * @returns {{ key: string | null, params: object, needsName: boolean, who: boolean, text?: string }}
 */
export function systemRef(m, { hasName = false, stageLabel = (label) => label, channel = '', names = joinNames } = {}) {
  const meta = m?.meta && typeof m.meta === 'object' ? m.meta : {};
  const body = typeof m?.body === 'string' ? m.body : '';
  const saved = LEGACY_SYSTEM_TEXT.get(body.trim()) || body;
  const person = (base, params = {}) => ({ key: `${base}.${hasName ? 'named' : 'plain'}`, params, needsName: hasName, who: true });
  const raw = (who) => (who && hasName ? { key: 'system.unknown.named', params: { text: saved }, needsName: true, who } : { key: null, params: {}, needsName: false, text: saved, who });
  const known = (base) => (base === 'system.questionContextAdmin' ? { key: base, params: {}, needsName: false, who: false } : person(base));
  switch (meta.event) {
    case 'member_join': return person('system.memberJoin');
    case 'member_leave': return person('system.memberLeave');
    // 채널 관리자가 내보냄: 줄의 글쓴이는 빠진 사람, 내보낸 사람은 meta.by(서버 memberNote). 이름을 모르면 by 없이
    case 'member_removed': return person('system.memberRemoved', { by: String(meta.by?.name ?? '').trim() });
    case 'ai_guide': return person(`system.aiGuide.${meta.cleared ? 'cleared' : meta.first ? 'first' : 'changed'}`);
    case 'link': return person(`system.link.${meta.cleared ? 'cleared' : saved === LINK.put ? 'put' : 'changed'}`);
    case 'flow': return person(meta.on ? 'system.flowOn' : 'system.flowOff');
    // 방향 합의 줄: 제안·고침은 올린 사람이 있고, 합의됨은 사람 없이 채널 전체의 일이에요.
    case 'direction': return meta.state === 'agreed' ? { key: 'system.direction.agreed', params: {}, needsName: false, who: false } : person(meta.state === 'changed' ? 'system.direction.changed' : 'system.direction.proposed');
    case 'bot_chain': return person(meta.on ? 'system.botChainOn' : 'system.botChainOff');
    case 'history_visible': return person(meta.on ? 'system.historyOn' : 'system.historyOff');
    case 'visibility': return person(meta.public ? 'system.visibilityPublic' : 'system.visibilityPrivate');
    case 'question_context': return meta.by === 'admin' ? known('system.questionContextAdmin') : person(meta.on ? 'system.questionContextOn' : 'system.questionContextOff');
    // 떠난 단계의 담당자(meta.from.owner)가 넘긴 사람과 다르면 그 이름도 적어요(담당이 끝난 것을 그 사람이 알고, 누가 맡았는지 기록으로 남게).
    case 'stage': {
      if (!meta.to?.label) return raw(true);
      const owner = meta.from?.owner?.id !== meta.by ? String(meta.from?.owner?.name ?? '').trim() : '';
      return person('system.stage', { label: stageLabel(meta.to.label), ...(owner && meta.from?.label ? { owner, from: stageLabel(meta.from.label) } : {}) });
    }
    // 담당자 지정을 거절함(서버 stageDeclined)·맡음(서버 stageAccepted): 줄의 글쓴이가 거절하거나 맡은 사람이에요. 모르는 action(서버 새 버전)은 저장된 본문 그대로.
    // 맡은 줄에는 고른 시작 방식(mode)과, 앞 담당자가 따로 있었으면 그 이름(previous)을 함께 적어요.
    case 'stage_assign': {
      if (!meta.stage?.label) return raw(true);
      const label = stageLabel(meta.stage.label);
      if (meta.action === 'declined') return person('system.stageAssign.declined', { label });
      if (meta.action !== 'accepted') return raw(true);
      const previous = String(meta.previous?.name ?? '').trim();
      return person('system.stageAssign.accepted', { label, ...(['fresh', 'handoff'].includes(meta.mode) ? { mode: meta.mode } : {}), ...(previous ? { previous } : {}) });
    }
    // 멈춘 사람은 이 줄의 글쓴이예요(본문에도 그 이름이 들어 있음). 글쓴이 이름을 모르면 저장된 본문 그대로.
    case 'bot_chain_stop': return m?.authorName ? { key: `system.botChainStop.${meta.reason === 'repeat' ? 'repeat' : 'stop'}`, params: { name: m.authorName }, needsName: false, who: false } : raw(false);
    // 서비스 봇을 두기·바꾸기·빼기(서버 svcBots.js 가 roomTerms serviceBotNote 로 본문을 저장). 봇·주인 이름은 meta 에서, 글은 사전에서. left 도 오늘은 앞에 이름을 붙여요(who).
    case 'service_bot': {
      const name = (v) => String(v?.name || '').trim();
      const action = ['place', 'replace', 'left'].includes(meta.action) ? meta.action : meta.byOwner || !name(meta.owner) ? 'removeOwn' : 'removeOf';
      return person(`system.serviceBot.${action}`, { bot: name(meta.bot), prev: name(meta.prev), owner: name(meta.owner) });
    }
    // 채널 봇 글(server/src/roomBot.js): 봇 이름과 관리자가 쓴 문구(이름·채널을 채운 글). 문구를 열 수 없으면 사전의 기본 문구(event 로 정함).
    case 'room_bot': {
      const { bot, event, name, text } = roomBotParts(m, { channel, names });
      return { key: 'system.roomBot.said', params: { bot, event, name, text }, needsName: false, who: false };
    }
    default: {
      const base = KEY_BY_TEXT.get(saved);
      return base ? known(base) : raw(!ADMIN_LINES.has(saved));
    }
  }
}

/**
 * 안내 줄 한 줄을 보는 사람의 언어 문장 하나로(Mac 의 <Who> 자리가 아닌 곳: 목록 미리보기·폰 말풍선).
 * @param {{ body?: string, meta?: object, authorName?: string }} m 메시지(kind 'system')
 * @param {(key: string, params?: object) => string} t 번역기
 * @param {{ name?: string, stageLabel?: (label: string) => string, channel?: string }} [opts] name: 사람 이름(없으면 이름 없는 문장), channel: 채널 이름(채널 봇 글의 {channel})
 */
export function systemLine(m, t, { name, stageLabel, channel } = {}) {
  const ref = systemRef(m, { hasName: !!name, stageLabel, ...roomBotFill(t, channel) });
  return ref.key ? t(ref.key, { name, ...ref.params }) : ref.text;
}

// ---------- 채널 봇 글(kind 'system', meta.event 'room_bot', server/src/roomBot.js)
// meta.roomBot 은 내용 계층(core/content.mjs #openRoomBotPost)이 푼 값이에요: { event, item, people: [{ id, name }], botName, replyTo?, text, name?, desc?, locked? }
// 문구 속 {name}(들어온·나간·부른 사람 이름들)·{channel}(채널 이름)을 채워요. 관리자가 한국어로 쓴 {이름}·{채널}도 같은 자리로 받아요.

const ROOM_BOT_EVENTS = ['join', 'leave', 'macro'];
const joinNames = (list) => list.filter(Boolean).join(', ');
const ROOM_BOT_SLOT = /\{(name|channel|이름|채널)\}/g; // hangul-ok: 관리자가 쓰는 한국어 자리표시자 이름(데이터)
const ROOM_BOT_NAME_SLOTS = new Set(['name', '이름']); // hangul-ok: 같은 자리표시자 이름(데이터)
/** 채널 봇 문구의 자리표시자 채우기: {name}·{이름} → 사람 이름들, {channel}·{채널} → 채널 이름 */
export const fillRoomBotText = (text, { name = '', channel = '' } = {}) => String(text ?? '').replace(ROOM_BOT_SLOT, (_, slot) => (ROOM_BOT_NAME_SLOTS.has(slot) ? name : channel));

/** 보는 사람의 번역기로 채널 봇 글의 이름·채널 자리를 채울 값(systemLine·roomBotPost 가 같이 씀) */
function roomBotFill(t, channel) {
  return {
    channel: String(channel ?? '').trim() || t('system.roomBot.thisChannel'),
    names: (list) => t('system.roomBot.names', { names: list.map((x) => x || t('common.deletedAccount')) }),
  };
}

/**
 * 채널 봇 글의 재료: { event, bot(관리자가 정한 이름, 비면 ''), name(사람 이름들을 이은 글), text(채운 문구, 열 수 없으면 ''), macro(매크로 이름), replyTo, people }
 * @param {{ meta?: object }} m 메시지(kind 'system', meta.event 'room_bot')
 * @param {{ channel?: string, names?: (list: string[]) => string }} [opts]
 */
export function roomBotParts(m, { channel = '', names = joinNames } = {}) {
  const rb = m?.meta?.roomBot && typeof m.meta.roomBot === 'object' ? m.meta.roomBot : {};
  const event = ROOM_BOT_EVENTS.includes(rb.event) ? rb.event : 'macro';
  const people = (Array.isArray(rb.people) ? rb.people : []).map((p) => String(p?.name ?? '').trim());
  const name = people.length ? names(people) : '';
  const text = !rb.locked && typeof rb.text === 'string' && rb.text.trim() ? fillRoomBotText(rb.text.trim(), { name, channel }) : '';
  return { event, bot: String(rb.botName ?? '').trim(), name, text, macro: typeof rb.name === 'string' ? rb.name : '', replyTo: Number.isSafeInteger(rb.replyTo) ? rb.replyTo : null, people: Array.isArray(rb.people) ? rb.people : [] };
}

/**
 * 채널 안에 그릴 채널 봇 글(Mac·폰 같음): { botName, named(관리자가 이름을 정함), text, event, macro, replyTo, caller }
 * text 는 관리자가 쓴 문구를 채운 글이고, 열 수 없으면 사전의 기본 문구(입장 인사·나감 문구·매크로)예요.
 * @param {{ meta?: object }} m 메시지
 * @param {(key: string, params?: object) => string} t 보는 사람의 번역기
 * @param {{ channel?: string }} [opts] channel: 채널 이름(문구의 {channel})
 */
export function roomBotPost(m, t, { channel } = {}) {
  const parts = roomBotParts(m, roomBotFill(t, channel));
  return {
    botName: parts.bot || t('system.roomBot.name'), named: !!parts.bot, text: t('system.roomBot.text', { event: parts.event, name: parts.name, text: parts.text }),
    event: parts.event, macro: parts.macro, replyTo: parts.replyTo, caller: parts.event === 'macro' ? (String(parts.people[0]?.name ?? '').trim() || t('common.deletedAccount')) : '',
  };
}
